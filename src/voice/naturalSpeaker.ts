import { createSpeaker } from './chromeSpeaker';
import { createKokoroClient, type KokoroPort } from './kokoroClient';
import { audioElementPlayer, createQueuedSpeaker } from './queuedSpeaker';
import type { Speaker } from './types';

let kokoroWorker: Worker | null = null;

/** One worker per panel, so saving settings doesn't reload the 92 MB model. */
function getKokoroWorker(): Worker {
  kokoroWorker ??= new Worker(new URL('./kokoro.worker.ts', import.meta.url), { type: 'module' });
  return kokoroWorker;
}

/** Kokoro (natural, offline) when a Kokoro voice is chosen, with Chrome's voice as fallback; otherwise Chrome's voice. */
export function createVoice(get: () => { kokoroVoice: string; ttsVoiceName: string; speechLang: string }): Speaker {
  const chrome = createSpeaker(() => get().ttsVoiceName, () => get().speechLang);
  if (!get().kokoroVoice) return chrome;
  const worker = getKokoroWorker();
  worker.onerror = (e) => console.error('[voice] Kokoro worker error', e.message, e);
  return createQueuedSpeaker({
    synth: createKokoroClient(worker as unknown as KokoroPort, () => get().kokoroVoice),
    player: audioElementPlayer(),
    fallback: chrome,
  });
}
