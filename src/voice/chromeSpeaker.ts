import { pickVoice } from './pickVoice';
import type { Speaker } from './types';

/** Chrome text-to-speech with a sentence queue. */
export function createSpeaker(getVoiceName: () => string, getLang: () => string): Speaker {
  const synth = globalThis.speechSynthesis;
  let startCb = () => {};
  let idleCb = () => {};
  let pending = 0;
  let generation = 0;

  return {
    speak(sentence: string) {
      const u = new SpeechSynthesisUtterance(sentence);
      const voice = pickVoice(synth.getVoices(), getVoiceName(), getLang());
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? getLang();
      u.rate = 1.05;
      const gen = generation;
      const wasIdle = pending === 0;
      pending++;
      const done = () => {
        if (gen !== generation) return; // cancelled by stop()
        pending = Math.max(0, pending - 1);
        if (pending === 0) idleCb();
      };
      u.onend = done;
      u.onerror = done;
      synth.speak(u);
      if (wasIdle) startCb();
    },
    stop() {
      generation++;
      const wasBusy = pending > 0;
      pending = 0;
      synth.cancel();
      if (wasBusy) idleCb();
    },
    onStart: (cb) => (startCb = cb),
    onIdle: (cb) => (idleCb = cb),
  };
}
