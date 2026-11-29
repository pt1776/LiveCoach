// Downloads the small English Vosk model (Apache-2.0, ~40 MB) once, verified by SHA-256.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

const URL = 'https://ccoreilly.github.io/vosk-browser/models/vosk-model-small-en-us-0.15.tar.gz';
const SHA256 = 'f0b24bb92a48ca575b6a96500d6b543f0f079c573dfe85bbe16001fc0404e1d8';
const OUT = 'public/vosk/vosk-model-small-en-us-0.15.tar.gz';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
if (existsSync(OUT) && sha(readFileSync(OUT)) === SHA256) {
  console.log('vosk model present');
  process.exit(0);
}
mkdirSync('public/vosk', { recursive: true });
console.log('downloading vosk model (~40 MB)…');
const res = await fetch(URL);
if (!res.ok) throw new Error(`download failed: ${res.status}`);
const buf = Buffer.from(await res.arrayBuffer());
if (sha(buf) !== SHA256) throw new Error('vosk model checksum mismatch');
writeFileSync(OUT + '.part', buf);
renameSync(OUT + '.part', OUT);
console.log('vosk model saved');
