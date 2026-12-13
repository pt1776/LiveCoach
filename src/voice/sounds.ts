import type { PlaySound } from './types';

let ctx: AudioContext | null = null;

function tone(freq: number, ms: number, volume: number): Promise<void> {
  ctx ??= new AudioContext();
  const c = ctx;
  return c.resume().then(
    () =>
      new Promise<void>((resolve) => {
        const osc = c.createOscillator();
        const gain = c.createGain();
        const t = c.currentTime;
        const end = t + ms / 1000;
        osc.type = 'sine';
        osc.frequency.value = freq;
        // Gentle attack and release so it doesn't click.
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(volume, t + 0.01);
        gain.gain.setValueAtTime(volume, end - 0.03);
        gain.gain.linearRampToValueAtTime(0, end);
        osc.connect(gain).connect(c.destination);
        osc.onended = () => resolve();
        osc.start(t);
        osc.stop(end);
      }),
  );
}

/** Beep when listening stops after silence. */
export const playBeep: PlaySound = () => tone(880, 150, 0.25);
/** Short "I'm listening" tick when the mic button is pressed. */
export const playTick: PlaySound = () => tone(1320, 60, 0.12);
