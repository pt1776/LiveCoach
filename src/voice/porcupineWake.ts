import { BuiltInKeyword, Porcupine, type PorcupineKeyword } from '@picovoice/porcupine-web';
import { FrameAssembler } from './frameAssembler';
import type { WakeWord } from './types';

const PHRASE = 'Hey Coach';

/** Which keyword ended up active, so the UI can tell the user what to say. */
export let activeWakePhrase = PHRASE;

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
  // 2. Train "Hey Coach" from the phrase (Porcupine 4).
  try {
    const trained = await Porcupine.trainWakeWordFromPhrase(accessKey, 'livecoach-hey-coach', 'en', PHRASE);
    activeWakePhrase = PHRASE;
    return { ...trained, label: PHRASE, sensitivity: 0.6 } as PorcupineKeyword;
  } catch (err) {
    console.warn(`Could not create the "${PHRASE}" wake word; using "Computer" instead.`, err);
  }
  // 3. Built-in stand-in.
  activeWakePhrase = 'Computer';
  return { builtin: BuiltInKeyword.Computer, sensitivity: 0.6 };
}

/** Local wake-word detection with Porcupine, fed from our own 16 kHz mic stream. */
export function createWakeWord(getAccessKey: () => string): WakeWord {
  let porcupine: Porcupine | null = null;
  let ctx: AudioContext | null = null;
  let stream: MediaStream | null = null;

  const stop = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    void ctx?.close();
    ctx = null;
  };

  return {
    async start(onWake) {
      const accessKey = getAccessKey();
      if (!accessKey) throw new Error('Picovoice access key missing');
      stop();
      if (!porcupine) {
        const keyword = await resolveKeyword(accessKey);
        porcupine = await Porcupine.create(
          accessKey,
          keyword,
          () => onWake(),
          { publicPath: browser.runtime.getURL('/porcupine/porcupine_params.pv'), forceWrite: true },
          { device: 'cpu:1' },
        );
      }
      const engine = porcupine;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      ctx = new AudioContext({ sampleRate: engine.sampleRate });
      await ctx.audioWorklet.addModule(browser.runtime.getURL('/worklets/pcm-forwarder.js'));
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'pcm-forwarder');
      const frames = new FrameAssembler(engine.frameLength);
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        for (const frame of frames.push(e.data)) void engine.process(frame);
      };
      source.connect(node);
    },
    stop,
  };
}
