// The swappable voice layer. Gemini Live can later replace Recognizer + ReplyProvider + Speaker
// without changing the controller's listening behaviour or the UI.
import type { HistoryTurn } from '../core/transcript';

/** Speech to text. */
export interface Recognizer {
  start(): void;
  stop(): void;
  onPartial(cb: (text: string) => void): void;
  onFinal(cb: (text: string) => void): void;
  onError(cb: (code: string) => void): void;
}

/** The coach's reply, streamed as text chunks. */
export interface ReplyProvider {
  stream(o: {
    systemPrompt: string;
    history: HistoryTurn[];
    userText: string;
    signal: AbortSignal;
    /** v0.2: page context text and an optional screenshot for this turn. */
    userContext?: { text: string; imageJpegBase64?: string };
  }): AsyncIterable<string>;
}

/** Text to speech, one sentence at a time. */
export interface Speaker {
  speak(sentence: string): void;
  stop(): void;
  /** Fires when speech starts after being idle. */
  onStart(cb: () => void): void;
  /** Fires when the queue has drained (or after stop()). */
  onIdle(cb: () => void): void;
  /** Optional: fires if the natural voice fails and speech falls back to another voice. */
  onError?(cb: (err: Error) => void): void;
}

/** Local voice activity detection. */
export interface Vad {
  start(cb: { onSpeechStart(): void; onSpeechEnd(): void }): Promise<void>;
  setSensitivity(mode: 'normal' | 'bargeIn'): void;
  /** Pauses listening (mic off); start() resumes. */
  stop(): void;
  /** Releases the mic and the model for good. */
  dispose(): void;
}

/** Local wake word detection. */
export interface WakeWord {
  start(onWake: () => void): Promise<void>;
  /** Mic off; start() resumes. */
  stop(): void;
  /** Releases the mic and the engine for good. */
  dispose(): void;
}

export type PlaySound = () => Promise<void>;
