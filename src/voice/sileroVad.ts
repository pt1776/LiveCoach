import { MicVAD } from '@ricky0123/vad-web';
import type { Vad } from './types';

/** Speech probability thresholds: stricter while the coach is talking so its own voice doesn't trigger barge-in. */
export const VAD_SENSITIVITY = {
  normal: { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 100 },
  bargeIn: { positiveSpeechThreshold: 0.85, negativeSpeechThreshold: 0.6, minSpeechMs: 400 },
} as const;

/**
 * Silero VAD. vad-web fires onSpeechStart on the first speech frame and only enforces minSpeechMs
 * for onSpeechRealStart, so in barge-in mode we report speech from onSpeechRealStart instead.
 */
export function createVad(): Vad {
  let vad: MicVAD | null = null;
  let starting: Promise<MicVAD> | null = null;
  let wanted = false;
  let mode: 'normal' | 'bargeIn' = 'normal';
  let inSegment = false; // vad-web thinks someone is speaking
  let reported = false; // we told the controller speech started
  let cb: { onSpeechStart(): void; onSpeechEnd(): void } = { onSpeechStart() {}, onSpeechEnd() {} };

  const report = () => {
    if (reported) return;
    reported = true;
    cb.onSpeechStart();
  };
  const endSegment = () => {
    inSegment = false;
    if (reported) {
      reported = false;
      cb.onSpeechEnd();
    }
  };

  const create = () =>
    MicVAD.new({
      // Single-threaded: avoids blob-URL workers, which extension pages don't allow.
      ortConfig: (ort) => {
        ort.env.wasm.numThreads = 1;
      },
      model: 'v5',
      baseAssetPath: browser.runtime.getURL('/vad/'),
      onnxWASMBasePath: browser.runtime.getURL('/vad/'),
      getStream: () =>
        navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        }),
      ...VAD_SENSITIVITY[mode],
      onSpeechStart: () => {
        inSegment = true;
        if (mode === 'normal') report();
      },
      onSpeechRealStart: () => {
        if (mode === 'bargeIn') report();
      },
      onSpeechEnd: endSegment,
      onVADMisfire: endSegment,
    });

  return {
    async start(callbacks) {
      cb = callbacks;
      wanted = true;
      if (!vad) {
        starting ??= create();
        const created = await starting;
        starting = null;
        vad = created;
      }
      // A stop() or dispose() that arrived while the model was loading wins.
      if (!wanted) {
        await vad.pause();
        return;
      }
      await vad.start();
    },
    setSensitivity(next) {
      if (next === mode) return;
      mode = next;
      vad?.setOptions(VAD_SENSITIVITY[next]);
      if (next === 'bargeIn' && inSegment && vad) {
        // Still inside the user's last utterance: reset so the coach's voice can't keep the
        // segment open (which would block a real barge-in for the whole turn).
        const v = vad;
        inSegment = false;
        reported = false;
        void v.pause().then(() => (wanted ? v.start() : undefined));
      }
    },
    stop() {
      wanted = false;
      inSegment = false;
      reported = false;
      void vad?.pause();
    },
    dispose() {
      wanted = false;
      const v = vad;
      vad = null;
      if (v) void v.destroy();
      else void starting?.then((late) => late.destroy());
    },
  };
}
