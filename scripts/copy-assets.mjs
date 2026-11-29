// Copies VAD/ONNX runtime assets from node_modules into public/vad so the extension bundles them
// (MV3 forbids loading code from remote URLs). Runs automatically before dev/build.
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const out = join('public', 'vad');
mkdirSync(out, { recursive: true });
const files = [
  ['node_modules/@ricky0123/vad-web/dist', 'vad.worklet.bundle.min.js'],
  ['node_modules/@ricky0123/vad-web/dist', 'silero_vad_v5.onnx'],
  ['node_modules/onnxruntime-web/dist', 'ort-wasm-simd-threaded.wasm'],
  ['node_modules/onnxruntime-web/dist', 'ort-wasm-simd-threaded.mjs'],
];
for (const [dir, name] of files) copyFileSync(join(dir, name), join(out, name));
console.log(`copied ${files.length} VAD assets to ${out}`);
