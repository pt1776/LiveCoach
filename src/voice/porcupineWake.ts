import { BuiltInKeyword, Porcupine, type PorcupineKeyword } from '@picovoice/porcupine-web';
import { FrameAssembler } from './frameAssembler';
import type { WakeWord } from './types';

const PHRASE = 'Hey Coach';
const TRAINED_PATH = 'livecoach-hey-coach';
const TRAINED_FLAG = 'wakeWordTrained';

/** Which keyword ended up active, so the UI can tell the user what to say. */
export let activeWakePhrase = PHRASE;

const trainedKeyword = (): PorcupineKeyword => ({ publicPath: TRAINED_PATH, customWritePath: TRAINED_PATH, label: PHRASE, sensitivity: 0.6, forceWrite: false });

async function resolveKeyword(accessKey: string): Promise<PorcupineKeyword> {
  // 1. A keyword file made on console.picovoice.ai, if the user dropped one in.
  const filePath = '/porcupine/hey-coach_wasm.ppn';
  try {
    const head = await fetch(browser.runtime.getURL(filePath), { method: 'HEAD' });
    if (head.ok) {
      activeWakePhrase = PHRASE;
      return { publicPath: browser.runtime.getURL(filePath), label: PHRASE, sensitivity: 0.6, forceWrite: true };
    }
  } catch {
    // not bundled
  }
  // 2. "Hey Coach" trained earlier and saved in IndexedDB by Porcupine.
  const flags = await browser.storage.local.get(TRAINED_FLAG);
  if (flags[TRAINED_FLAG]) {
    activeWakePhrase = PHRASE;
    return trainedKeyword();
  }
  // 3. Train it from the phrase once (Porcupine 4), then reuse.
  try {
    await Porcupine.trainWakeWordFromPhrase(accessKey, TRAINED_PATH, 'en', PHRASE);
    await browser.storage.local.set({ [TRAINED_FLAG]: true });
    activeWakePhrase = PHRASE;
    return trainedKeyword();
  } catch (err) {
    console.warn(`Could not create the "${PHRASE}" wake word; using "Computer" instead.`, err);
  }
  // 4. Built-in stand-in.
  activeWakePhrase = 'Computer';
  return { builtin: BuiltInKeyword.Computer, sensitivity: 0.6 };
}

async function createEngine(accessKey: string, onWake: () => void): Promise<Porcupine> {
  const keyword = await resolveKeyword(accessKey);
  const model = { publicPath: browser.runtime.getURL('/porcupine/porcupine_params.pv'), forceWrite: true };
  try {
    return await Porcupine.create(accessKey, keyword, onWake, model, { device: 'cpu:1' });
  } catch (err) {
    if (!('customWritePath' in keyword)) throw err;
    // The saved trained model may be gone; forget it and fall back to the stand-in.
    await browser.storage.local.remove(TRAINED_FLAG);
    console.warn('Saved wake word failed to load; using "Computer" for now.', err);
    activeWakePhrase = 'Computer';
    return Porcupine.create(accessKey, { builtin: BuiltInKeyword.Computer, sensitivity: 0.6 }, onWake, model, { device: 'cpu:1' });
  }
}

/** Local wake-word detection with Porcupine, fed from our own 16 kHz mic stream. */
export function createWakeWord(getAccessKey: () => string): WakeWord {
  let porcupine: Porcupine | null = null;
  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;
  let wanted = false;
  let disposed = false;
  let onWakeCb = () => {};

  const micOff = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    void ctx?.close();
    ctx = null;
  };

  return {
    async start(onWake) {
      const accessKey = getAccessKey();
      if (!accessKey) throw new Error('Picovoice access key missing');
      onWakeCb = onWake;
      wanted = true;
      micOff();
      if (!porcupine) {
        const created = await createEngine(accessKey, () => onWakeCb());
        if (disposed) {
          void created.release(); // panel closed while loading
          return;
        }
        porcupine = created;
      }
      const engine = porcupine;
      if (!wanted) return; // stopped while loading
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (!wanted || disposed) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = s;
      const c = new AudioContext({ sampleRate: engine.sampleRate });
      ctx = c;
      await c.audioWorklet.addModule(browser.runtime.getURL('/worklets/pcm-forwarder.js'));
      if (ctx !== c) return; // stopped meanwhile
      const node = new AudioWorkletNode(c, 'pcm-forwarder');
      const frames = new FrameAssembler(engine.frameLength);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        for (const frame of frames.push(e.data)) void engine.process(frame);
      };
      c.createMediaStreamSource(s).connect(node);
    },
    stop() {
      wanted = false;
      micOff();
    },
    dispose() {
      wanted = false;
      disposed = true;
      micOff();
      void porcupine?.release();
      porcupine = null;
    },
  };
}
