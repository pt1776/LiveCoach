import { isAffirmative, isNegative } from '../core/affirm';
import { INITIAL, transition, type Effect, type ListenEvent, type MachineState, type Mode } from '../core/listeningMachine';
import { ReplyStreamParser, type Reply } from '../core/replyParser';
import type { Settings } from '../core/settings';
import { buildSystemPrompt } from '../core/systemPrompt';
import { SentenceChunker, stripMarkdown } from '../core/text';
import type { Transcript } from '../core/transcript';
import { formatContextForModel, type PageContext } from '../page/context';
import { shouldSendScreenshot } from '../page/screenshotPolicy';
import type { TabBridge } from '../page/tabBridge';
import { classifyReplyError, type ReplyErrorKind } from '../voice/replyErrors';
import type { PlaySound, Recognizer, ReplyProvider, Speaker, Vad, WakeWord } from '../voice/types';

/** UI tasks auto-advance at most this many steps in a row without the user asking. */
export const MAX_AUTO_STEPS = 8;
/** What the coach is told after the user completes a pointed step. Not shown in the chat. */
export const AUTO_STEP_PROMPT = "I did that. What's next?";

/** Wait this long after Chrome's last final segment before answering, so short pauses don't cut the user off. */
export const FINAL_DEBOUNCE_MS = 800;
/** Ignore barge-in this long after the coach starts talking (its first syllables hitting the mic). */
export const BARGE_IN_GRACE_MS = 250;
/** Never wait longer than this for the auto-pause beep. */
export const BEEP_TIMEOUT_MS = 1000;

export interface CoachDeps {
  getSettings: () => Settings;
  transcript: Transcript;
  reply: ReplyProvider;
  recognizer: Recognizer;
  speaker: Speaker;
  vad: Vad;
  wake: WakeWord;
  beep: PlaySound;
  tick: PlaySound;
  micPermission: () => Promise<boolean>;
  /** v0.2: the active tab (context, screenshot, pointer, fill, step watching). */
  bridge: TabBridge;
  /** For the paste shortcut wording (⌘V vs Ctrl+V). */
  isMac?: boolean;
  /** Copies from the side panel (it has focus when the page can't copy). */
  copyToClipboard?: (text: string) => Promise<boolean>;
}

interface PendingFill {
  text: string;
  mode: 'insert' | 'replace';
  fieldId: string;
  replace: boolean;
}

export type CoachError = ReplyErrorKind | 'micDenied' | 'recognitionFailed' | 'wakeWordUnavailable' | 'voiceEngineFailed' | 'voiceFallback' | null;

export interface CoachView {
  mode: Mode;
  currentCoachLine: string;
  /** What the user is saying, before it is sent to the coach. */
  interimUser: string;
  error: CoachError;
  /** Technical detail for errors the user can't act on directly. */
  errorDetail?: string;
  /** v0.2: text waiting for "Want me to put that in?". */
  pendingFill: { text: string; replace: boolean } | null;
  canUndoFill: boolean;
  /** 'none' on pages the extension can't read (chrome:// pages, the Web Store). */
  pageAccess: 'ok' | 'none';
}

/** Errors that a new turn clears. Mic, engine and wake-word problems stay until fixed. */
const TRANSIENT_ERRORS: CoachError[] = ['missingApiKey', 'invalidApiKey', 'quota', 'modelNotFound', 'replyFailed', 'recognitionFailed'];

interface Turn {
  abort: AbortController;
  streamDone: boolean;
  /** false when a typed message was sent while idle: don't open the mic afterwards. */
  listenAfter: boolean;
}

/** Runs the listening state machine's effects against the voice adapters. */
export class CoachController {
  private state: MachineState = INITIAL;
  private view: CoachView = {
    mode: INITIAL.mode,
    currentCoachLine: '',
    interimUser: '',
    error: null,
    pendingFill: null,
    canUndoFill: false,
    pageAccess: 'ok',
  };
  private fillConsent = false; // one "yes" per panel session
  private pendingFill: PendingFill | null = null;
  private autoSteps = 0;
  private deferredStep = false;
  private turnSeq = 0; // bumps whenever the coach starts a new turn
  private listeners = new Set<(v: CoachView) => void>();
  private followUpTimer: ReturnType<typeof setTimeout> | null = null;
  private finalTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingFinal = '';
  private turn: Turn | null = null;
  private speakerBusy = false;
  private coachSpeakSince = 0;
  private disposed = false;

  private readonly vadCallbacks = {
    onSpeechStart: () => {
      if (this.state.mode === 'coachSpeaking' && Date.now() - this.coachSpeakSince < BARGE_IN_GRACE_MS) return;
      this.deferredStep = false; // the user is talking: don't auto-advance over them
      this.dispatch({ type: 'SPEECH_START' });
    },
    onSpeechEnd: () => this.dispatch({ type: 'SPEECH_END' }),
  };

  constructor(private deps: CoachDeps) {
    deps.recognizer.onPartial((text) => this.onUserPartial(text));
    deps.recognizer.onFinal((text) => this.onUserFinal(text));
    deps.recognizer.onError((code) => this.onRecognizerError(code));
    deps.speaker.onStart(() => {
      this.speakerBusy = true;
      if (this.turn) this.dispatch({ type: 'COACH_SPEAK_START' });
    });
    deps.speaker.onIdle(() => {
      this.speakerBusy = false;
      this.maybeTurnDone();
    });
    deps.speaker.onError?.((err) => {
      console.warn('[voice] natural voice failed; using Chrome voice', err);
      if (!this.view.error) this.setView({ error: 'voiceFallback', errorDetail: err.message });
    });
  }

  async start(): Promise<void> {
    const granted = await this.deps.micPermission();
    console.info('[coach] mic permission', granted ? 'granted' : 'NOT granted');
    if (!granted) {
      this.setView({ error: 'micDenied' });
      return;
    }
    await this.micOn();
  }

  dispatch(e: ListenEvent): void {
    if (this.disposed) return;
    const { state, effects } = transition(this.state, e);
    const changed = state.mode !== this.state.mode || state.userSpeaking !== this.state.userSpeaking;
    this.state = state;
    if ((e.type === 'WAKE' || e.type === 'TALK_NOW') && changed) this.clearTransientError();
    this.setView({ mode: state.mode });
    for (const effect of effects) this.run(effect, e);
  }

  talkNow(): void {
    this.dispatch({ type: 'TALK_NOW' });
  }

  pause(): void {
    this.deferredStep = false;
    void this.deps.bridge.stopWatch();
    void this.deps.bridge.hidePointer();
    this.dispatch({ type: 'PAUSE' });
  }

  toggleMute(): void {
    this.dispatch({ type: this.state.mode === 'muted' ? 'UNMUTE' : 'MUTE' });
  }

  async sendTyped(text: string): Promise<void> {
    const clean = text.trim();
    if (!clean) return;
    this.clearTransientError();
    this.deps.transcript.addFinal('user', 'text', clean);
    if (this.answerPendingFill(clean)) return;
    const idle = this.state.mode === 'waitingWake' || this.state.mode === 'autoPaused';
    await this.askCoach(clean, this.deps.getSettings().speakTypedReplies, !idle);
  }

  /** "Yes" to "Want me to put that in?" (button or voice). Also grants auto-fill for the session. */
  acceptFill(): void {
    const p = this.pendingFill;
    if (!p) return;
    this.pendingFill = null;
    this.fillConsent = true;
    this.setView({ pendingFill: null });
    const seq = this.turnSeq;
    // Drop the spoken confirmation if the user has moved on to something new meanwhile.
    void this.doFill(p, (m) => {
      if (this.turnSeq === seq) this.sayOnly(m);
    });
  }

  declineFill(): void {
    if (!this.pendingFill) return;
    this.pendingFill = null;
    this.setView({ pendingFill: null });
    this.sayOnly('Okay.');
  }

  undoFill(): void {
    void this.deps.bridge.undoFill();
    this.setView({ canUndoFill: false });
  }

  subscribe(fn: (v: CoachView) => void): () => void {
    this.listeners.add(fn);
    fn(this.view);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    void this.deps.bridge.hidePointer();
    void this.deps.bridge.stopWatch();
    this.stopCoach();
    this.clearFollowUpTimer();
    this.clearPendingFinal();
    this.deps.recognizer.stop();
    this.deps.vad.dispose();
    this.deps.wake.dispose();
    this.disposed = true;
    this.listeners.clear();
  }

  // ---------- effects ----------

  private run(effect: Effect, e: ListenEvent): void {
    const d = this.deps;
    switch (effect) {
      case 'playTick':
        d.tick().catch(() => {});
        return;
      case 'startRecognition':
        d.recognizer.start();
        return;
      case 'stopRecognition':
        d.recognizer.stop();
        this.clearPendingFinal();
        this.setView({ interimUser: '' });
        return;
      case 'startFollowUpTimer':
        this.clearFollowUpTimer();
        this.followUpTimer = setTimeout(() => {
          this.followUpTimer = null;
          this.dispatch({ type: 'FOLLOWUP_TIMEOUT' });
        }, d.getSettings().followUpWindowMs);
        return;
      case 'clearFollowUpTimer':
        this.clearFollowUpTimer();
        return;
      case 'askCoach':
        if (e.type === 'USER_FINAL') void this.askCoach(e.text, true, true);
        return;
      case 'stopCoach':
        this.stopCoach();
        return;
      case 'playBeep':
        Promise.race([d.beep().catch(() => {}), new Promise<void>((r) => setTimeout(r, BEEP_TIMEOUT_MS))]).then(() =>
          this.dispatch({ type: 'BEEP_DONE' }),
        );
        return;
      case 'micOn':
        void this.micOn();
        return;
      case 'micOff':
        d.vad.stop();
        d.wake.stop();
        return;
      case 'vadNormal':
        d.vad.setSensitivity('normal');
        return;
      case 'vadBargeIn':
        this.coachSpeakSince = Date.now();
        d.vad.setSensitivity('bargeIn');
        return;
    }
  }

  /** Starts VAD then the wake word; a mute or dispose that arrives meanwhile wins. */
  private async micOn(): Promise<void> {
    const cancelled = () => this.disposed || this.state.mode === 'muted';
    try {
      await this.deps.vad.start(this.vadCallbacks);
      console.info('[coach] speech detection (VAD) running');
      if (cancelled()) {
        this.deps.vad.stop();
        return;
      }
    } catch (err) {
      console.error('VAD failed to start', err);
      this.setView({ error: 'voiceEngineFailed', errorDetail: err instanceof Error ? err.message : String(err) });
      if (cancelled()) return;
    }
    try {
      console.info('[coach] starting wake word…');
      await this.deps.wake.start(() => {
        console.info('[coach] WAKE');
        this.dispatch({ type: 'WAKE' });
      });
      console.info('[coach] wake word running');
      if (cancelled()) this.deps.wake.stop();
    } catch (err) {
      console.warn('Wake word unavailable', err);
      if (!this.view.error) this.setView({ error: 'wakeWordUnavailable' });
    }
  }

  // ---------- coach turns ----------

  private async askCoach(userText: string, speak: boolean, listenAfter: boolean, auto = false): Promise<void> {
    this.stopCoach();
    this.turnSeq++;
    if (this.pendingFill) {
      this.pendingFill = null; // a new reply replaces any old offer
      this.setView({ pendingFill: null });
    }
    const turn: Turn = { abort: new AbortController(), streamDone: false, listenAfter };
    this.turn = turn;
    const { transcript, speaker, reply, bridge } = this.deps;
    const source = speak ? 'voice' : 'text';

    if (!auto) {
      // A new question from the user ends any pointed step in progress.
      this.autoSteps = 0;
      this.deferredStep = false;
      void bridge.hidePointer();
      void bridge.stopWatch();
    }

    const history = transcript.toHistory();
    const last = history[history.length - 1];
    if (last && last.role === 'user' && last.text === userText) history.pop();

    // What's on screen: page details always (cheap), a screenshot only when the question needs eyes.
    const ctx = await bridge.context();
    if (turn.abort.signal.aborted) return;
    this.setView({ pageAccess: ctx ? 'ok' : 'none' });
    const shot = shouldSendScreenshot(userText, ctx) ? await bridge.screenshot() : null;
    if (turn.abort.signal.aborted) return;
    const userContext =
      ctx || shot ? { text: ctx ? formatContextForModel(ctx) : '(Page details are not available on this page.)', ...(shot ? { imageJpegBase64: shot } : {}) } : undefined;

    const parser = new ReplyStreamParser();
    const chunker = new SentenceChunker();
    let said = 0;
    const emit = (sentences: string[]) => {
      for (const raw of sentences) {
        const sentence = stripMarkdown(raw).trim();
        if (!sentence) continue;
        transcript.appendPartial('coach', source, (said > 0 ? ' ' : '') + sentence);
        said++;
        this.setView({ currentCoachLine: sentence });
        if (speak) speaker.speak(sentence);
      }
    };
    const sayInTurn = (text: string) => emit([text]);

    try {
      for await (const chunk of reply.stream({ systemPrompt: buildSystemPrompt(), history, userText, signal: turn.abort.signal, userContext })) {
        if (turn.abort.signal.aborted) return;
        emit(chunker.push(parser.push(chunk)));
      }
      if (turn.abort.signal.aborted) return;
      emit(chunker.flush());
      const parsed = parser.end();
      if (said === 0 && parsed.say) {
        emit(chunker.push(parsed.say + ' '));
        emit(chunker.flush());
      }
      // Field text always lands in the chat too, so "it's in the chat" is true.
      if (parsed.show) transcript.setMarkdown('coach', parsed.show);
      else if (parsed.fill) transcript.setMarkdown('coach', parsed.fill.text);
      if (said === 0 && !parsed.show && !parsed.fill && !parsed.target) this.setView({ error: 'replyFailed' });
      await this.handleReply(parsed, ctx, sayInTurn, turn.abort.signal);
      if (turn.abort.signal.aborted) return;
    } catch (err) {
      if (turn.abort.signal.aborted) return;
      emit(chunker.flush());
      const kind = classifyReplyError(err);
      if (kind !== 'missingApiKey') console.error('Coach reply failed', err);
      this.setView({ error: kind });
    }
    transcript.finalize('coach');
    turn.streamDone = true;
    this.maybeTurnDone();
  }

  private maybeTurnDone(): void {
    const turn = this.turn;
    if (!turn || !turn.streamDone || this.speakerBusy) return;
    this.turn = null;
    this.dispatch({ type: 'COACH_TURN_DONE', listen: turn.listenAfter });
    if (this.deferredStep && this.canAutoAdvanceNow()) this.runAutoStep();
  }

  // ---------- v0.2: acting on the reply ----------

  private async handleReply(reply: Reply, ctx: PageContext | null, sayInTurn: (text: string) => void, signal: AbortSignal): Promise<void> {
    const { bridge } = this.deps;
    if (reply.target) await bridge.point(reply.target);
    if (signal.aborted) return; // interrupted: do nothing more for this reply
    if (reply.done) {
      this.autoSteps = 0;
      void bridge.hidePointer();
      void bridge.stopWatch();
    } else if (reply.kind === 'ui' && reply.target) {
      // UI tasks advance on their own once the user does the step; content help waits to be asked.
      const index = reply.target.kind === 'element' ? reply.target.index : null;
      await bridge.watchStep(index, () => this.onStepDone());
      if (signal.aborted) return;
    }
    if (reply.fill) await this.offerFill(reply.fill, ctx, sayInTurn, signal);
  }

  /** Ask once per session; after a "yes", fill automatically, but always ask before replacing existing text. */
  private async offerFill(
    fill: { text: string; mode: 'insert' | 'replace' },
    ctx: PageContext | null,
    sayInTurn: (text: string) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const fieldId = ctx?.focused?.id;
    if (!fieldId) {
      sayInTurn("Click into the field and ask again, and I'll put it in.");
      return;
    }
    const now = await this.deps.bridge.context();
    if (signal.aborted) return;
    if (now?.focused?.id !== fieldId) return; // the user moved on: don't type into a different field
    const replace = fill.mode === 'replace' && now.focused.value.trim() !== '';
    const p: PendingFill = { text: fill.text, mode: fill.mode, fieldId, replace };
    if (this.fillConsent && !replace) {
      await this.doFill(p, sayInTurn, signal);
      return;
    }
    this.askToFill(p, sayInTurn);
  }

  private askToFill(p: PendingFill, say: (text: string) => void): void {
    this.pendingFill = p;
    this.setView({ pendingFill: { text: p.text, replace: p.replace } });
    say(p.replace ? "Want me to replace what's there?" : 'Want me to put that in?');
  }

  private async doFill(p: PendingFill, say: (text: string) => void, signal?: AbortSignal): Promise<void> {
    const { bridge } = this.deps;
    // Re-check right before typing: the user may have typed into the field since the offer.
    const now = await bridge.context();
    if (signal?.aborted) return;
    if (now?.focused && now.focused.id === p.fieldId && p.mode === 'replace' && !p.replace && now.focused.value.trim() !== '') {
      this.askToFill({ ...p, replace: true }, say);
      return;
    }
    const r = await bridge.fill(p.fieldId, p.text, p.mode);
    if (signal?.aborted) return;
    const paste = `I copied it. Press ${this.deps.isMac ? 'Command' : 'Control'} V to paste it in.`;
    if (r.ok) {
      this.setView({ canUndoFill: true });
      say("I've put it in.");
    } else if (r.method === 'clipboard') {
      say(paste);
    } else if (r.reason?.startsWith('clipboard') && this.deps.copyToClipboard && (await this.deps.copyToClipboard(p.text))) {
      say(paste); // the page couldn't copy (it wasn't focused), the panel could
    } else {
      say("I couldn't put it in. It's in the chat.");
    }
  }

  /** A short spoken reply outside a model turn (fill confirmations). */
  private sayOnly(text: string): void {
    this.stopCoach();
    this.turnSeq++;
    this.turn = { abort: new AbortController(), streamDone: true, listenAfter: this.state.mode !== 'waitingWake' && this.state.mode !== 'autoPaused' };
    this.deps.transcript.addFinal('coach', 'voice', text);
    this.setView({ currentCoachLine: text });
    this.deps.speaker.speak(text);
    this.maybeTurnDone();
  }

  /** Handles a reply to "Want me to put that in?". Returns true if the text was that answer. */
  private answerPendingFill(text: string): boolean {
    if (!this.pendingFill) return false;
    if (isAffirmative(text)) {
      this.acceptFill();
      return true;
    }
    if (isNegative(text)) {
      this.declineFill();
      return true;
    }
    this.pendingFill = null; // they asked something else instead
    this.setView({ pendingFill: null });
    return false;
  }

  private onStepDone(): void {
    if (this.autoSteps >= MAX_AUTO_STEPS) return;
    if (this.canAutoAdvanceNow()) this.runAutoStep();
    else this.deferredStep = true; // wait until the coach stops talking; dropped if the user speaks first
  }

  private canAutoAdvanceNow(): boolean {
    const { mode, userSpeaking } = this.state;
    return !this.turn && !this.speakerBusy && !userSpeaking && !this.pendingFinal && (mode === 'listening' || mode === 'waitingWake');
  }

  private runAutoStep(): void {
    this.deferredStep = false;
    this.autoSteps++;
    void this.askCoach(AUTO_STEP_PROMPT, true, true, true);
  }

  private stopCoach(): void {
    const turn = this.turn;
    this.turn = null;
    if (turn) {
      turn.abort.abort();
      this.deps.transcript.finalize('coach');
    }
    this.deps.speaker.stop();
  }

  // ---------- recognizer ----------

  private onUserPartial(text: string): void {
    this.setView({ interimUser: [this.pendingFinal, text].filter(Boolean).join(' ') });
    if (this.pendingFinal) this.armFinalTimer();
  }

  /** Chrome finalizes after short pauses; collect segments until the user has really stopped. */
  private onUserFinal(text: string): void {
    const clean = text.trim();
    if (!clean || this.state.mode !== 'listening') return;
    this.pendingFinal = [this.pendingFinal, clean].filter(Boolean).join(' ');
    this.setView({ interimUser: this.pendingFinal });
    this.armFinalTimer();
  }

  private armFinalTimer(): void {
    if (this.finalTimer !== null) clearTimeout(this.finalTimer);
    this.finalTimer = setTimeout(() => {
      this.finalTimer = null;
      const text = this.pendingFinal;
      this.pendingFinal = '';
      this.setView({ interimUser: '' });
      if (!text || this.state.mode !== 'listening') return;
      this.deferredStep = false;
      this.deps.transcript.addFinal('user', 'voice', text);
      if (this.answerPendingFill(text)) return;
      this.dispatch({ type: 'USER_FINAL', text });
    }, FINAL_DEBOUNCE_MS);
  }

  private clearPendingFinal(): void {
    if (this.finalTimer !== null) clearTimeout(this.finalTimer);
    this.finalTimer = null;
    this.pendingFinal = '';
  }

  private onRecognizerError(code: string): void {
    if (code === 'no-speech' || code === 'aborted') return;
    console.warn('Speech recognition error', code);
    this.setView({ error: code === 'not-allowed' || code === 'service-not-allowed' ? 'micDenied' : 'recognitionFailed' });
    this.dispatch({ type: 'PAUSE' });
  }

  // ---------- helpers ----------

  private clearFollowUpTimer(): void {
    if (this.followUpTimer !== null) clearTimeout(this.followUpTimer);
    this.followUpTimer = null;
  }

  private clearTransientError(): void {
    if (TRANSIENT_ERRORS.includes(this.view.error)) this.setView({ error: null, errorDetail: undefined });
  }

  private setView(patch: Partial<CoachView>): void {
    this.view = { ...this.view, ...patch };
    for (const fn of this.listeners) fn(this.view);
  }
}
