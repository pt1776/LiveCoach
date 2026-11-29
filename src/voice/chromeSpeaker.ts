import { pickVoice } from './pickVoice';
import type { Speaker } from './types';

/** How long to wait for a sentence's end event before assuming Chrome dropped it. */
export function utteranceTimeoutMs(text: string): number {
  return Math.min(24000, Math.max(4000, 120 * text.length));
}

/**
 * Chrome text-to-speech with a sentence queue.
 * Queued utterances are kept referenced (Chrome can drop events for garbage-collected ones), and a
 * watchdog on the sentence at the head of the queue covers end events that never arrive.
 */
export function createSpeaker(getVoiceName: () => string, getLang: () => string): Speaker {
  const synth = globalThis.speechSynthesis;
  let startCb = () => {};
  let idleCb = () => {};
  let queue: SpeechSynthesisUtterance[] = [];
  let watchdog: ReturnType<typeof setTimeout> | null = null;

  const clearWatchdog = () => {
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = null;
  };
  const armWatchdog = () => {
    clearWatchdog();
    const head = queue[0];
    if (head) watchdog = setTimeout(() => finish(head), utteranceTimeoutMs(head.text));
  };
  const finish = (u: SpeechSynthesisUtterance) => {
    const i = queue.indexOf(u);
    if (i === -1) return; // already finished or cancelled
    queue.splice(i, 1);
    if (queue.length === 0) {
      clearWatchdog();
      idleCb();
    } else if (i === 0) {
      armWatchdog();
    }
  };

  return {
    speak(sentence: string) {
      const u = new SpeechSynthesisUtterance(sentence);
      const voice = pickVoice(synth.getVoices(), getVoiceName(), getLang());
      if (voice) u.voice = voice;
      u.lang = voice?.lang ?? getLang();
      u.rate = 1.05;
      u.onend = () => finish(u);
      u.onerror = () => finish(u);
      const wasIdle = queue.length === 0;
      queue.push(u);
      synth.speak(u);
      if (wasIdle) {
        armWatchdog();
        startCb();
      }
    },
    stop() {
      const wasBusy = queue.length > 0;
      queue = [];
      clearWatchdog();
      synth.cancel();
      if (wasBusy) idleCb();
    },
    onStart: (cb) => (startCb = cb),
    onIdle: (cb) => (idleCb = cb),
  };
}
