// v0.2 gate: can the free Gemini key read a screenshot, point at the right spot, and reply fast?
// Usage: node --env-file=.env.local scripts/check-gemini-vision.mjs [model]
import { readFileSync } from 'node:fs';
import { GoogleGenAI } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error('Set GEMINI_API_KEY in .env.local');
const model = process.argv[2] ?? 'gemini-3.5-flash-lite';
const ai = new GoogleGenAI({ apiKey });
const image = readFileSync('scripts/fixtures/screen.png').toString('base64');
// The real button centre in the 1280x720 fixture, normalized to 0-1000.
const truth = { x: Math.round((146 / 1280) * 1000), y: Math.round((246 / 720) * 1000) };

const prompt =
  'The user asks: "how do I sell something here?" Look at the screenshot. ' +
  'Reply ONLY in this format: <say>one short spoken sentence</say><target>point:X,Y|Click here</target> ' +
  'where X,Y is the centre of the button to click, normalized 0-1000 (x across, y down).';

const runs = [];
for (let i = 0; i < 3; i++) {
  const t0 = Date.now();
  let text = '';
  let sayAt = null;
  try {
    const stream = await ai.models.generateContentStream({
      model,
      contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: 'image/png', data: image } }] }],
    });
    for await (const chunk of stream) {
      text += chunk.text ?? '';
      if (sayAt === null && text.includes('</say>')) sayAt = Date.now() - t0;
    }
    const m = text.match(/point:(\d+),(\d+)/);
    const off = m ? Math.hypot(+m[1] - truth.x, +m[2] - truth.y) : null;
    runs.push({ sayMs: sayAt, totalMs: Date.now() - t0, pointOffBy: off === null ? null : Math.round(off), reply: text.trim() });
  } catch (err) {
    runs.push({ error: err?.message?.slice(0, 300) ?? String(err) });
  }
}
console.log(JSON.stringify({ model, truth, runs }, null, 2));
const ok = runs.filter((r) => !r.error);
if (!ok.length) {
  console.log('RESULT: image request FAILED on this key/model');
  process.exit(2);
}
const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(`RESULT: median time to </say> ${median(ok.map((r) => r.sayMs ?? r.totalMs))} ms; median point error ${median(ok.map((r) => r.pointOffBy ?? 9999))} (0-1000 scale)`);
