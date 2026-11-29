import type { Synthesize } from './queuedSpeaker';

/** The slice of a Worker the client uses (a real Worker in the extension, a fake in tests). */
export interface KokoroPort {
  postMessage(message: unknown): void;
  onmessage: ((e: MessageEvent | { data: unknown }) => void) | null;
}

export type KokoroRequest = { type: 'load' } | { type: 'speak'; id: number; text: string; voice: string } | { type: 'cancel'; id: number };
export type KokoroReply =
  | { type: 'loaded'; ms: number }
  | { type: 'loadError'; message: string }
  | { type: 'audio'; id: number; blob: Blob; ms: number }
  | { type: 'error'; id: number; message: string };

/** Main-thread side of the Kokoro worker: one sentence in, one WAV clip out. Starts loading the model at once. */
export function createKokoroClient(port: KokoroPort, getVoice: () => string): Synthesize {
  let nextId = 1;
  let loadError: Error | null = null;
  const waiting = new Map<number, { resolve: (b: Blob) => void; reject: (e: Error) => void }>();

  port.onmessage = (e) => {
    const msg = e.data as KokoroReply;
    if (msg.type === 'loadError') {
      loadError = new Error(msg.message);
      for (const w of waiting.values()) w.reject(loadError);
      waiting.clear();
      return;
    }
    if (msg.type === 'loaded') {
      console.info(`[voice] Kokoro model loaded in ${msg.ms} ms`);
      return;
    }
    const w = waiting.get(msg.id);
    if (!w) return; // cancelled or unknown
    waiting.delete(msg.id);
    if (msg.type === 'audio') {
      console.info(`[voice] sentence synthesized in ${msg.ms} ms`);
      w.resolve(msg.blob);
    }
    else w.reject(new Error(msg.message));
  };
  port.postMessage({ type: 'load' } satisfies KokoroRequest);

  return (text, signal) => {
    if (loadError) return Promise.reject(loadError);
    const id = nextId++;
    return new Promise<Blob>((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      signal.addEventListener(
        'abort',
        () => {
          if (!waiting.delete(id)) return;
          port.postMessage({ type: 'cancel', id } satisfies KokoroRequest);
          reject(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
      port.postMessage({ type: 'speak', id, text, voice: getVoice() } satisfies KokoroRequest);
    });
  };
}
