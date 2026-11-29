import type { Recognizer } from './types';

// Minimal typings for Chrome's (prefixed) Web Speech API.
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

/** Chrome speech-to-text. Runs only between start() and stop(). */
export function createRecognizer(getLang: () => string): Recognizer {
  const Ctor = (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;
  let partialCb: (t: string) => void = () => {};
  let finalCb: (t: string) => void = () => {};
  let errorCb: (c: string) => void = () => {};
  let rec: SpeechRecognitionLike | null = null;
  let wanted = false;

  const create = (): SpeechRecognitionLike => {
    const r: SpeechRecognitionLike = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = getLang();
    // Every handler ignores events from an instance that is no longer current (e.g. a late
    // onend after abort()), so a quick stop/start can't orphan or duplicate sessions.
    r.onresult = (e) => {
      if (rec !== r) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finalCb(res[0].transcript);
        else interim += res[0].transcript;
      }
      if (interim) partialCb(interim);
    };
    r.onerror = (e) => {
      if (rec === r) errorCb(e.error);
    };
    // Chrome ends recognition on its own after silence; restart while we still want it.
    r.onend = () => {
      if (rec !== r) return;
      rec = null;
      if (wanted) startNow();
    };
    return r;
  };

  const startNow = () => {
    if (rec) return;
    rec = create();
    try {
      rec.start();
    } catch (err) {
      // InvalidStateError: already started; harmless.
      if (!(err instanceof DOMException && err.name === 'InvalidStateError')) throw err;
    }
  };

  return {
    start() {
      if (!Ctor) {
        errorCb('unsupported');
        return;
      }
      wanted = true;
      startNow();
    },
    stop() {
      wanted = false;
      rec?.abort();
      rec = null;
    },
    onPartial: (cb) => (partialCb = cb),
    onFinal: (cb) => (finalCb = cb),
    onError: (cb) => (errorCb = cb),
  };
}
