import { createModel, type Model } from 'vosk-browser';
import { FrameAssembler } from './frameAssembler';
import type { WakeWord } from './types';
import { heardWakePhrase, WAKE_GRAMMAR } from './wakePhrase';

const SAMPLE_RATE = 16000;
const BLOCK = 4096; // ~256 ms per chunk sent to the recognizer
const COOLDOWN_MS = 1500;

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
  globalThis.Worker = class extends OriginalWorker {
    constructor(_blobUrl: string | URL, options?: WorkerOptions) {
      super(workerUrl, options);
    }
  } as typeof Worker;
  try {
    modelPromise = createModel(browser.runtime.getURL('/vosk/vosk-model-small-en-us-0.15.tar.gz'));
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
        r.on('partialresult', (m) => check((m as { result: { partial: string } }).result.partial));
        r.on('result', (m) => check((m as { result: { text: string } }).result.text));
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
