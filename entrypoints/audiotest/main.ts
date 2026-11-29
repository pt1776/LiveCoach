import { loadSettings } from '@/src/core/settings';
import { SentenceChunker } from '@/src/core/text';
import { createSpeaker } from '@/src/voice/chromeSpeaker';
import { createVad } from '@/src/voice/sileroVad';
import { playBeep, playTick } from '@/src/voice/sounds';
import { createRecognizer } from '@/src/voice/webSpeechRecognizer';
import { createWakeWord } from '@/src/voice/voskWake';
import { WAKE_PHRASE } from '@/src/voice/wakePhrase';

const logEl = document.getElementById('log')!;
const log = (msg: string) => {
  logEl.textContent += `${new Date().toLocaleTimeString()}  ${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
};
const on = (id: string, fn: () => unknown) =>
  document.getElementById(id)!.addEventListener('click', async () => {
    try {
      await fn();
    } catch (err) {
      log(`ERROR ${id}: ${(err as Error).message ?? err}`);
      console.error(err);
    }
  });

const settings = await loadSettings();
const vad = createVad();
const wake = createWakeWord();
const rec = createRecognizer(() => settings.speechLang);
const speaker = createSpeaker(() => settings.ttsVoiceName, () => settings.speechLang);
rec.onPartial((t) => log(`recognizer partial: ${t}`));
rec.onFinal((t) => log(`recognizer FINAL: ${t}`));
rec.onError((c) => log(`recognizer error: ${c}`));
speaker.onStart(() => log('speaker start'));
speaker.onIdle(() => log('speaker idle'));

const bargeIn = document.getElementById('bargeIn') as HTMLInputElement;
bargeIn.addEventListener('change', () => {
  vad.setSensitivity(bargeIn.checked ? 'bargeIn' : 'normal');
  log(`VAD sensitivity: ${bargeIn.checked ? 'bargeIn' : 'normal'}`);
});
on('vadStart', async () => {
  await vad.start({ onSpeechStart: () => log('VAD speech START'), onSpeechEnd: () => log('VAD speech end') });
  log('VAD running');
});
on('vadStop', () => { vad.stop(); log('VAD stopped'); });
on('wakeStart', async () => {
  log('loading offline wake word model (first time can take a few seconds)…');
  await wake.start(() => log(`WAKE WORD detected ("${WAKE_PHRASE}")`));
  log(`wake word running, say "${WAKE_PHRASE}"`);
});
on('wakeStop', () => { wake.stop(); log('wake word stopped'); });
on('recStart', () => { rec.start(); log('recognizer started'); });
on('recStop', () => { rec.stop(); log('recognizer stopped'); });
on('speak', () => {
  const c = new SentenceChunker();
  const text =
    'To sell your car, open Facebook and click Marketplace in the left menu. Then click Create new listing and choose Vehicle for sale. ' +
    'Add clear photos from several angles, then fill in the make, model, year and mileage. Set a fair price by checking similar cars nearby. ';
  for (const s of [...c.push(text), ...c.flush()]) speaker.speak(s);
});
on('hush', () => speaker.stop());
on('beep', () => playBeep());
on('tick', () => playTick());
log('ready');
