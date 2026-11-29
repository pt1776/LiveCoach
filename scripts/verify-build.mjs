// Fails the build if a bundled script asks for an ONNX Runtime file that isn't packaged at the path
// the code loads it from. (A missing file only shows up at runtime in the browser.)
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OUT = '.output/chrome-mv3';
const RUNTIME_DIRS = { 'assets/kokoro.worker': 'kokoro/ort', 'chunks/voskWake': 'vad', 'chunks/sidepanel': 'vad', 'chunks/audiotest': 'vad' };

const files = (dir) => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? files(join(dir, f)) : [join(dir, f)]));
let problems = 0;
for (const file of files(OUT).filter((f) => f.endsWith('.js'))) {
  const rel = file.slice(OUT.length + 1).split('\\').join('/');
  const prefix = Object.keys(RUNTIME_DIRS).find((p) => rel.startsWith(p));
  if (!prefix) continue;
  // ONNX Runtime picks one build at run time from the names it contains: at least one must be packaged.
  const wanted = [...new Set(readFileSync(file, 'utf8').match(/ort-wasm-simd-threaded(?:\.[a-z]+)?\.mjs/g) ?? [])];
  if (wanted.length && !wanted.some((name) => existsSync(join(OUT, RUNTIME_DIRS[prefix], name)))) {
    console.error(`verify-build: ${rel} loads ${wanted.join(' or ')}, but none is packaged in ${RUNTIME_DIRS[prefix]}/`);
    problems++;
  }
}
if (problems) process.exit(1);
console.log('verify-build: all ONNX Runtime files referenced by bundles are packaged');
