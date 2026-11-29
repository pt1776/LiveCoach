import { INITIAL, transition, type Effect, type ListenEvent, type MachineState, type Mode } from '../core/listeningMachine';
import type { Settings } from '../core/settings';
import { buildSystemPrompt } from '../core/systemPrompt';
import { SentenceChunker, stripMarkdown } from '../core/text';
import type { Transcript } from '../core/transcript';
import type { PlaySound, Recognizer, ReplyProvider, Speaker, Vad, WakeWord } from '../voice/types';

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

export type CoachError = 'missingApiKey' | 'micDenied' | 'replyFailed' | 'recognitionFailed' | 'wakeWordUnavailable' | null;

export interface CoachView {
  mode: Mode;
  currentCoachLine: string;
  /** What the recognizer currently hears, before it is final. */
  interimUser: string;
  error: CoachError;
}

/** Errors that a new turn clears. Mic and wake-word problems stay until fixed. */
const TRANSIENT_ERRORS: CoachError[] = ['missingApiKey', 'replyFailed', 'recognitionFailed'];

interface Turn {
  abort: AbortController;
  streamDone: boolean;
}

/** Runs the listening state machine's effects against the voice adapters. */
export class CoachController {
  private state: MachineState = INITIAL;
  private view: CoachView = { mode: INITIAL.mode, currentCoachLine: '', interimUser: '', error: null };
  private listeners = new Set<(v: CoachView) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private turn: Turn | null = null;
  private speakerBusy = false;
  private disposed = false;

  private readonly vadCallbacks = {
    onSpeechStart: () => this.dispatch({ type: 'SPEECH_START' }),
    onSpeechEnd: () => this.dispatch({ type: 'SPEECH_END' }),
  };

  constructor(private deps: CoachDeps) {
    deps.recognizer.onPartial((text) => this.setView({ interimUser: text }));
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
  }

  async start(): Promise<void> {
    if (!(await this.deps.micPermission())) {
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
    await this.askCoach(clean, this.deps.getSettings().speakTypedReplies);
  }

  subscribe(fn: (v: CoachView) => void): () => void {
    this.listeners.add(fn);
    fn(this.view);
    return () => this.listeners.delete(fn);
  }

  dispose(): void {
    this.stopCoach();
    this.clearTimer();
    this.deps.recognizer.stop();
    this.deps.vad.stop();
    this.deps.wake.stop();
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
        this.setView({ interimUser: '' });
        return;
      case 'startFollowUpTimer':
        this.clearTimer();
        this.timer = setTimeout(() => {
          this.timer = null;
          this.dispatch({ type: 'FOLLOWUP_TIMEOUT' });
        }, d.getSettings().followUpWindowMs);
        return;
      case 'clearFollowUpTimer':
        this.clearTimer();
        return;
      case 'askCoach':
        if (e.type === 'USER_FINAL') void this.askCoach(e.text, true);
        return;
      case 'stopCoach':
        this.stopCoach();
        return;
      case 'playBeep':
        d.beep()
          .catch(() => {})
          .then(() => this.dispatch({ type: 'BEEP_DONE' }));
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
        d.vad.setSensitivity('bargeIn');
        return;
    }
  }

  private async micOn(): Promise<void> {
    try {
      await this.deps.vad.start(this.vadCallbacks);
    } catch (err) {
      console.error('VAD failed to start', err);
      this.setView({ error: 'micDenied' });
      return;
    }
    try {
      await this.deps.wake.start(() => this.dispatch({ type: 'WAKE' }));
    } catch (err) {
      console.warn('Wake word unavailable', err);
      this.setView({ error: 'wakeWordUnavailable' });
    }
  }

  // ---------- coach turns ----------

  private async askCoach(userText: string, speak: boolean): Promise<void> {
    this.stopCoach();
    const turn: Turn = { abort: new AbortController(), streamDone: false };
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
    } catch (err) {
      if (turn.abort.signal.aborted) return;
      emit(chunker.flush());
      const message = err instanceof Error ? err.message : String(err);
      if (message !== 'missingApiKey') console.error('Coach reply failed', err);
      this.setView({ error: message === 'missingApiKey' ? 'missingApiKey' : 'replyFailed' });
    }
    transcript.finalize('coach');
    turn.streamDone = true;
    this.maybeTurnDone();
  }

  private maybeTurnDone(): void {
    const turn = this.turn;
    if (!turn || !turn.streamDone || this.speakerBusy) return;
    this.turn = null;
    this.dispatch({ type: 'COACH_TURN_DONE' });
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

  private onUserFinal(text: string): void {
    const clean = text.trim();
    this.setView({ interimUser: '' });
    if (!clean || this.state.mode !== 'listening') return;
    this.deps.transcript.addFinal('user', 'voice', clean);
    this.dispatch({ type: 'USER_FINAL', text: clean });
  }

  private onRecognizerError(code: string): void {
    if (code === 'no-speech' || code === 'aborted') return;
    console.warn('Speech recognition error', code);
    this.setView({ error: code === 'not-allowed' || code === 'service-not-allowed' ? 'micDenied' : 'recognitionFailed' });
    this.dispatch({ type: 'PAUSE' });
  }

  // ---------- helpers ----------

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private clearTransientError(): void {
    if (TRANSIENT_ERRORS.includes(this.view.error)) this.setView({ error: null });
  }

  private setView(patch: Partial<CoachView>): void {
    this.view = { ...this.view, ...patch };
    for (const fn of this.listeners) fn(this.view);
  }
}
