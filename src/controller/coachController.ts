import { INITIAL, transition, type Effect, type ListenEvent, type MachineState, type Mode } from '../core/listeningMachine';
import type { Settings } from '../core/settings';
import { buildSystemPrompt } from '../core/systemPrompt';
import { SentenceChunker, stripMarkdown } from '../core/text';
import type { Transcript } from '../core/transcript';
import { classifyReplyError, type ReplyErrorKind } from '../voice/replyErrors';
import type { PlaySound, Recognizer, ReplyProvider, Speaker, Vad, WakeWord } from '../voice/types';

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
  private view: CoachView = { mode: INITIAL.mode, currentCoachLine: '', interimUser: '', error: null };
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
    const idle = this.state.mode === 'waitingWake' || this.state.mode === 'autoPaused';
    await this.askCoach(clean, this.deps.getSettings().speakTypedReplies, !idle);
  }

  subscribe(fn: (v: CoachView) => void): () => void {
    this.listeners.add(fn);
    fn(this.view);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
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

  private async askCoach(userText: string, speak: boolean, listenAfter: boolean): Promise<void> {
    this.stopCoach();
    const turn: Turn = { abort: new AbortController(), streamDone: false, listenAfter };
    this.turn = turn;
    const { transcript, speaker, reply } = this.deps;
    const source = speak ? 'voice' : 'text';

    const history = transcript.toHistory();
    const last = history[history.length - 1];
    if (last && last.role === 'user' && last.text === userText) history.pop();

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

    try {
      for await (const chunk of reply.stream({ systemPrompt: buildSystemPrompt(), history, userText, signal: turn.abort.signal })) {
        if (turn.abort.signal.aborted) return;
        emit(chunker.push(chunk));
      }
      if (turn.abort.signal.aborted) return;
      emit(chunker.flush());
      if (said === 0) this.setView({ error: 'replyFailed' });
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
      this.deps.transcript.addFinal('user', 'voice', text);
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
