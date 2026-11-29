// Runs the Kokoro neural voice off the main thread so the panel, wake word and VAD stay responsive.
// Everything is bundled in the extension (public/kokoro): no network, no keys.
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import type { KokoroReply, KokoroRequest } from './kokoroClient';

const BASE = `${self.location.origin}/kokoro/`;
const MODEL_ID = 'Kokoro-82M-v1.0-ONNX';
const VOICES = ['af_heart', 'af_bella', 'am_michael', 'bf_emma', 'bm_george'];

env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = BASE;
const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = `${BASE}ort/`; // the default is a CDN, which extensions can't load code from
wasm.numThreads = 1; // multi-threading needs blob workers, which extensions block
wasm.proxy = false;

const post = (msg: KokoroReply) => (self as unknown as Worker).postMessage(msg);

/** kokoro-js fetches voices from Hugging Face but checks this cache first, so seed it from the bundle. */
async function seedVoiceCache(): Promise<void> {
  const cache = await caches.open('kokoro-voices');
  for (const voice of VOICES) {
    const remote = `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/voices/${voice}.bin`;
    if (await cache.match(remote)) continue;
    const local = await fetch(`${BASE}${MODEL_ID}/voices/${voice}.bin`);
    if (!local.ok) throw new Error(`voice ${voice} missing from bundle`);
    await cache.put(remote, new Response(await local.arrayBuffer()));
  }
}

let model: Promise<KokoroTTS> | null = null;
function load(): Promise<KokoroTTS> {
  if (!model) {
    const t0 = performance.now();
    model = seedVoiceCache()
      .then(() => KokoroTTS.from_pretrained(MODEL_ID, { dtype: 'q8', device: 'wasm' }))
      .then((tts) => {
        post({ type: 'loaded', ms: Math.round(performance.now() - t0) });
        return tts;
      });
    model.catch((err: unknown) => post({ type: 'loadError', message: err instanceof Error ? err.message : String(err) }));
  }
  return model;
}

const cancelled = new Set<number>();
let chain: Promise<void> = Promise.resolve(); // one sentence at a time, in order

self.onmessage = (e: MessageEvent<KokoroRequest>) => {
  const msg = e.data;
  if (msg.type === 'load') {
    void load();
  } else if (msg.type === 'cancel') {
    cancelled.add(msg.id);
  } else if (msg.type === 'speak') {
    chain = chain.then(async () => {
      if (cancelled.delete(msg.id)) return;
      try {
        const tts = await load();
        const t0 = performance.now();
        const audio = await tts.generate(msg.text, { voice: msg.voice as 'af_heart' });
        if (cancelled.delete(msg.id)) return;
        post({ type: 'audio', id: msg.id, blob: audio.toBlob(), ms: Math.round(performance.now() - t0) });
      } catch (err) {
        post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
      }
    });
  }
};
