// Checks what the user's Gemini API key (free tier) can do for LiveCoach.
// Usage: GEMINI_API_KEY=... node scripts/check-gemini.mjs [liveModelOverride]
// Never commit or write the key anywhere.
import { GoogleGenAI, Modality } from '@google/genai';

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error('Set GEMINI_API_KEY in the environment.');
  process.exit(1);
}
const ai = new GoogleGenAI({ apiKey });

async function listModels() {
  const live = [];
  const text = [];
  const pager = await ai.models.list({ config: { pageSize: 100 } });
  for await (const m of pager) {
    const actions = m.supportedActions ?? [];
    if (actions.includes('bidiGenerateContent')) live.push(m.name);
    if (actions.includes('generateContent') && /flash/i.test(m.name) && !/tts|image|live|audio/i.test(m.name)) text.push(m.name);
  }
  return { live, text };
}

function pickLive(live) {
  const native = live.filter((n) => /native-audio/i.test(n));
  return (native.length ? native : live).sort().reverse()[0];
}

async function tryLive(model, modality) {
  const t0 = Date.now();
  let firstAudioMs = null;
  let audioBytes = 0;
  let textOut = '';
  let transcript = '';
  let error = null;
  await new Promise((resolve) => {
    let session;
    const done = () => { try { session?.close(); } catch {} resolve(); };
    const timer = setTimeout(() => { error = error ?? 'timeout after 20s'; done(); }, 20000);
    ai.live
      .connect({
        model,
        config: {
          responseModalities: [modality],
          ...(modality === Modality.AUDIO ? { outputAudioTranscription: {}, inputAudioTranscription: {} } : {}),
          systemInstruction: 'You are a concise voice coach. Answer in one short sentence.',
        },
        callbacks: {
          onmessage: (msg) => {
            const parts = msg.serverContent?.modelTurn?.parts ?? [];
            for (const p of parts) {
              if (p.inlineData?.data) {
                if (firstAudioMs === null) firstAudioMs = Date.now() - t0;
                audioBytes += Buffer.from(p.inlineData.data, 'base64').length;
              }
              if (p.text) textOut += p.text;
            }
            if (msg.serverContent?.outputTranscription?.text) transcript += msg.serverContent.outputTranscription.text;
            if (msg.serverContent?.turnComplete) { clearTimeout(timer); done(); }
          },
          onerror: (e) => { error = e?.message ?? String(e); },
          onclose: (e) => { if (e?.reason && !error) error = `closed: ${e.code} ${e.reason}`; clearTimeout(timer); resolve(); },
        },
      })
      .then((s) => {
        session = s;
        s.sendClientContent({ turns: [{ role: 'user', parts: [{ text: 'Say hello in one short sentence.' }] }], turnComplete: true });
      })
      .catch((e) => { error = e?.message ?? String(e); clearTimeout(timer); resolve(); });
  });
  return { model, modality, ok: !error && (audioBytes > 0 || textOut.length > 0), firstAudioMs, audioBytes, textOut, transcript, error };
}

async function tryText(model) {
  try {
    const t0 = Date.now();
    const r = await ai.models.generateContent({ model, contents: 'Say hi in three words.' });
    return { model, ok: true, ms: Date.now() - t0, text: r.text };
  } catch (e) {
    return { model, ok: false, error: e?.message ?? String(e) };
  }
}

const { live, text } = await listModels();
console.log('Live (bidiGenerateContent) models:', live);
console.log('Flash text models:', text);
const liveModel = process.argv[2] ?? pickLive(live);
if (!liveModel) {
  console.log('RESULT: no Live models available for this key.');
  process.exit(2);
}
const audio = await tryLive(liveModel, Modality.AUDIO);
console.log('Live AUDIO:', JSON.stringify(audio, null, 2));
const textOnly = await tryLive(liveModel, Modality.TEXT);
console.log('Live TEXT-only:', JSON.stringify(textOnly, null, 2));
const textModel = text.sort().reverse().find((n) => !/preview|exp/i.test(n)) ?? text[0];
if (textModel) console.log('Text model:', JSON.stringify(await tryText(textModel), null, 2));
