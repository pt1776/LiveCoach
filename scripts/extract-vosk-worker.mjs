// Writes vosk-browser's worker to public/vosk/vosk-worker.js (loaded from 'self', not blob:) with
// embind's runtime code generation replaced, so it runs under the MV3 extension CSP.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { decodeVoskWorker, patchVoskWorker } from './vosk-worker-patch.mjs';

const body = patchVoskWorker(decodeVoskWorker(readFileSync('node_modules/vosk-browser/dist/vosk.js', 'utf8')));
mkdirSync('public/vosk', { recursive: true });
writeFileSync('public/vosk/vosk-worker.js', body);
console.log(`wrote public/vosk/vosk-worker.js (${body.length} bytes, no runtime code generation)`);
