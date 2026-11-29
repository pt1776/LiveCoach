import { MicVAD } from '@ricky0123/vad-web';
import type { Vad } from './types';

/** Speech probability thresholds: stricter while the coach is talking so its own voice doesn't trigger barge-in. */
export const VAD_SENSITIVITY = {
  normal: { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 100 },
  bargeIn: { positiveSpeechThreshold: 0.85, negativeSpeechThreshold: 0.6, minSpeechMs: 400 },
} as const;

export function createVad(): Vad {
  let vad: MicVAD | null = null;
  let mode: 'normal' | 'bargeIn' = 'normal';

  return {
    async start(cb) {
      if (vad) {
        await vad.start();
        return;
      }
      const base = browser.runtime.getURL('/vad/');
      vad = await MicVAD.new({
        // Single-threaded: avoids blob-URL workers, which extension pages don't allow.
        ortConfig: (ort) => {
          ort.env.wasm.numThreads = 1;
        },
        model: 'v5',
        baseAssetPath: base,
        onnxWASMBasePath: base,
        getStream: () =>
          navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
          }),
        ...VAD_SENSITIVITY[mode],
        onSpeechStart: () => cb.onSpeechStart(),
        onSpeechEnd: () => cb.onSpeechEnd(),
        onVADMisfire: () => cb.onSpeechEnd(),
      });
      await vad.start();
    },
    setSensitivity(next) {
      mode = next;
      vad?.setOptions(VAD_SENSITIVITY[next]);
    },
    stop() {
      void vad?.pause();
    },
  };
}
