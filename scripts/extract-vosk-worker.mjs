// vosk-browser embeds its Web Worker as base64 and starts it from a blob: URL, and the worker builds
// functions with `new Function`. MV3 extension pages allow neither. This writes the worker to
// public/vosk/vosk-worker.js (loaded from 'self') with the one eval-based helper replaced.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync('node_modules/vosk-browser/dist/vosk.js', 'utf8');
const m = src.match(/createBase64WorkerFactory\('([A-Za-z0-9+/=]+)'/);
if (!m) throw new Error('vosk worker payload not found; vosk-browser layout changed');
const decoded = Buffer.from(m[1], 'base64').toString('utf8');
let body = decoded.substring(decoded.indexOf('\n', 10) + 1); // same slicing as vosk's createURL()

// Emscripten embind's createNamedFunction only uses eval to give wrappers a readable name.
// A plain wrapper behaves the same apart from Function.name.
const evalHelper = /function createNamedFunction\(name,body\)\{name=makeLegalFunctionName\(name\);return new Function\([^;]*;'\+"    return body\.apply\(this, arguments\);\\n"\+"\};\\n"\)\(body\)\}/g;
const matches = body.match(evalHelper) ?? [];
if (matches.length !== 1) throw new Error(`expected 1 eval helper in vosk worker, found ${matches.length}`);
body = body.replace(
  evalHelper,
  'function createNamedFunction(name,body){return function(){"use strict";return body.apply(this,arguments)}}',
);
if (/new Function\(|\beval\(/.test(body)) throw new Error('vosk worker still contains eval');

mkdirSync('public/vosk', { recursive: true });
writeFileSync('public/vosk/vosk-worker.js', body);
console.log(`wrote public/vosk/vosk-worker.js (${body.length} bytes, eval-free)`);
