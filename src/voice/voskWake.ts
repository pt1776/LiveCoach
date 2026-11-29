import { createModel, type Model } from 'vosk-browser';
import { FrameAssembler } from './frameAssembler';
import type { WakeWord } from './types';
import { heardWakePhrase, WAKE_GRAMMAR } from './wakePhrase';

const SAMPLE_RATE = 16000;
const BLOCK = 4096; // ~256 ms per chunk sent to the recognizer
const COOLDOWN_MS = 1500;
const LOAD_TIMEOUT_MS = 60000;

let modelPromise: Promise<Model> | null = null;

/**
 * vosk-browser starts its worker from a blob: URL, which extension pages block. The same worker,
 * extracted at build time (scripts/extract-vosk-worker.mjs), is loaded from the extension instead.
 * The Model constructor creates the worker synchronously, so the redirect covers only that call.
 */
function loadModel(): Promise<Model> {
  if (modelPromise) return modelPromise;
  const OriginalWorker = globalThis.Worker;
  const workerUrl = browser.runtime.getURL('/vosk/vosk-worker.js');
  // createModel never rejects if the worker crashes, so surface crashes and stalls ourselves.
  let failLoad: (err: Error) => void = () => {};
  const failed = new Promise<never>((_, reject) => (failLoad = reject));
  globalThis.Worker = class extends OriginalWorker {
    constructor(_blobUrl: string | URL, options?: WorkerOptions) {
      super(workerUrl, options);
      console.info('[wake] vosk worker created from', workerUrl);
      this.addEventListener('error', (e) => {
        console.error('[wake] vosk worker error', e.message, e);
        failLoad(new Error(`wake word engine crashed: ${e.message}`));
      });
      this.addEventListener('messageerror', (e) => console.error('[wake] vosk worker messageerror', e));
      this.addEventListener('message', (e) => console.debug('[wake] vosk worker message', e.data));
    }
  } as typeof Worker;
  try {
    console.info('[wake] loading vosk model…');
    const t0 = performance.now();
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('wake word model took too long to load')), LOAD_TIMEOUT_MS),
    );
    modelPromise = Promise.race([createModel(browser.runtime.getURL('/vosk/vosk-model-small-en-us-0.15.tar.gz')), failed, timeout]);
    modelPromise.then(
      () => console.info(`[wake] vosk model loaded in ${Math.round(performance.now() - t0)} ms`),
      (err) => console.error('[wake] vosk model failed to load', err),
    );
  } finally {
    globalThis.Worker = OriginalWorker;
  }
  modelPromise.catch(() => (modelPromise = null)); // allow a retry after a failed load
  return modelPromise;
}

/** Offline "Hey Coach" detection with Vosk: no account, no key, audio never leaves the machine. */
export function createWakeWord(): WakeWord {
  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let recognizer: InstanceType<Model['KaldiRecognizer']> | null = null;
  let wanted = false;
  let lastWake = 0;
  let onWakeCb = () => {};

  const micOff = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    void ctx?.close();
    ctx = null;
  };

  return {
    async start(onWake) {
      wanted = true;
      micOff();
      const model = await loadModel();
      if (!wanted) return; // stopped while loading
      onWakeCb = onWake;
      if (!recognizer) {
        const r = new model.KaldiRecognizer(SAMPLE_RATE, WAKE_GRAMMAR);
        const check = (text: string) => {
          if (!wanted || !heardWakePhrase(text) || Date.now() - lastWake < COOLDOWN_MS) return;
          lastWake = Date.now();
          r.retrieveFinalResult(); // reset so the same words don't trigger twice
          onWakeCb();
        };
        r.on('partialresult', (m) => {
          const partial = (m as { result: { partial: string } }).result.partial;
          if (partial) console.debug('[wake] partial:', partial);
          check(partial);
        });
        r.on('result', (m) => {
          const text = (m as { result: { text: string } }).result.text;
          if (text) console.info('[wake] heard:', text);
          check(text);
        });
        recognizer = r;
      }
      const rec = recognizer;

      const s = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (!wanted) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = s;
      const c = new AudioContext({ sampleRate: SAMPLE_RATE });
      ctx = c;
      await c.audioWorklet.addModule(browser.runtime.getURL('/worklets/pcm-forwarder.js'));
      if (ctx !== c) return; // stopped meanwhile
      const node = new AudioWorkletNode(c, 'pcm-forwarder');
      const blocks = new FrameAssembler(BLOCK);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        for (const frame of blocks.push(e.data)) {
          const f = new Float32Array(frame.length);
          for (let i = 0; i < frame.length; i++) f[i] = frame[i]! / 32768;
          rec.acceptWaveformFloat(f, SAMPLE_RATE);
        }
      };
      c.createMediaStreamSource(s).connect(node);
      console.info(`[wake] listening for "hey coach" (mic ${s.getAudioTracks()[0]?.label ?? '?'}, ${c.sampleRate} Hz)`);
    },
    stop() {
      wanted = false;
      micOff();
    },
    dispose() {
      wanted = false;
      micOff();
      recognizer?.remove();
      recognizer = null;
      // The model stays loaded for the panel's lifetime so a settings save doesn't reload 40 MB.
    },
  };
}
