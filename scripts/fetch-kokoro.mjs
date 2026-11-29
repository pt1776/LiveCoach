// Downloads the Kokoro-82M voice model (Apache-2.0, ONNX q8 ~92 MB) and a few voices once, verified by
// SHA-256, and copies the matching ONNX Runtime WASM into public/kokoro so the extension is self-contained.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const BASE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/';
const OUT = 'public/kokoro/Kokoro-82M-v1.0-ONNX';
const FILES = {
  'config.json': 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
  'tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  'tokenizer_config.json': 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
  'onnx/model_quantized.onnx': 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
  'voices/af_heart.bin': 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b',
  'voices/af_bella.bin': 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b',
  'voices/am_michael.bin': '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1',
  'voices/bf_emma.bin': '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73',
  'voices/bm_george.bin': 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc',
};

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
for (const [file, hash] of Object.entries(FILES)) {
  const out = join(OUT, file);
  if (existsSync(out) && sha(readFileSync(out)) === hash) continue;
  mkdirSync(dirname(out), { recursive: true });
  console.log(`downloading kokoro ${file}…`);
  const res = await fetch(BASE + file);
  if (!res.ok) throw new Error(`download failed for ${file}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha(buf) !== hash) throw new Error(`checksum mismatch for ${file}`);
  writeFileSync(out + '.part', buf);
  renameSync(out + '.part', out);
}

// ONNX Runtime WASM matching the version transformers.js (used by kokoro-js) was built against.
const ortDir = existsSync('node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist')
  ? 'node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist'
  : 'node_modules/onnxruntime-web/dist';
mkdirSync('public/kokoro/ort', { recursive: true });
// transformers.js loads the JSEP build (WebGPU-capable, also runs on plain WASM).
for (const f of ['ort-wasm-simd-threaded.jsep.wasm', 'ort-wasm-simd-threaded.jsep.mjs']) copyFileSync(join(ortDir, f), join('public/kokoro/ort', f));
console.log('kokoro model, voices and runtime ready');
