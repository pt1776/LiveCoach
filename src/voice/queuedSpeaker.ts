import type { Speaker } from './types';

/** Turns one sentence into audio. */
export type Synthesize = (text: string, signal: AbortSignal) => Promise<Blob>;

/** Plays one clip; resolves when it ends (or is stopped). */
export interface ClipPlayer {
  play(clip: Blob): Promise<void>;
  stop(): void;
}

export interface FallibleSpeaker extends Speaker {
  /** Fires once if the natural voice fails; speech continues with the fallback (Chrome) voice. */
  onError(cb: (err: Error) => void): void;
}

interface Item {
  text: string;
  ctrl: AbortController;
  clip: Promise<Blob> | null;
}

/**
 * Speaks sentences through a neural voice: synthesizes up to `maxInFlight` sentences ahead, plays them in
 * order, and on any synthesis/playback failure switches to the fallback voice for the rest of the session.
 */
export function createQueuedSpeaker(o: { synth: Synthesize; player: ClipPlayer; fallback: Speaker; maxInFlight?: number }): FallibleSpeaker {
  const maxInFlight = o.maxInFlight ?? 2;
  let items: Item[] = [];
  let playing = false;
  let generation = 0;
  let failed = false;
  let startCb = () => {};
  let idleCb = () => {};
  let errorCb: (err: Error) => void = () => {};

  o.fallback.onStart(() => failed && startCb());
  o.fallback.onIdle(() => failed && idleCb());

  const abortAll = () => items.forEach((i) => i.ctrl.abort());

  const fail = (err: Error) => {
    failed = true;
    generation++;
    abortAll();
    o.player.stop();
    const rest = items.map((i) => i.text);
    items = [];
    playing = false;
    errorCb(err);
    for (const text of rest) o.fallback.speak(text);
  };

  const pump = () => {
    for (const item of items.slice(0, maxInFlight)) {
      if (!item.clip) {
        item.clip = o.synth(item.text, item.ctrl.signal);
        item.clip.catch(() => {}); // handled when the item reaches the head
      }
    }
    const head = items[0];
    if (playing || !head?.clip) return;
    playing = true;
    const g = generation;
    head.clip
      .then((clip) => (g === generation ? o.player.play(clip) : undefined))
      .then(() => {
        if (g !== generation) return;
        items.shift();
        playing = false;
        if (items.length === 0) idleCb();
        else pump();
      })
      .catch((err: unknown) => {
        if (g === generation) fail(err instanceof Error ? err : new Error(String(err)));
      });
  };

  return {
    speak(text) {
      if (failed) {
        o.fallback.speak(text);
        return;
      }
      const wasIdle = items.length === 0 && !playing;
      items.push({ text, ctrl: new AbortController(), clip: null });
      pump();
      if (wasIdle) startCb();
    },
    stop() {
      if (failed) {
        o.fallback.stop();
        return;
      }
      const wasBusy = items.length > 0 || playing;
      generation++;
      abortAll();
      items = [];
      playing = false;
      o.player.stop();
      if (wasBusy) idleCb();
    },
    onStart: (cb) => (startCb = cb),
    onIdle: (cb) => (idleCb = cb),
    onError: (cb) => (errorCb = cb),
  };
}

/** Plays clips through an <audio> element (Chrome's echo cancellation can hear these, unlike OS voices). */
export function audioElementPlayer(): ClipPlayer {
  const audio = new Audio();
  let finish: (() => void) | null = null;
  return {
    play(clip) {
      return new Promise<void>((resolve, reject) => {
        const url = URL.createObjectURL(clip);
        const done = (err?: Error) => {
          audio.onended = audio.onerror = null;
          finish = null;
          URL.revokeObjectURL(url);
          if (err) reject(err);
          else resolve();
        };
        finish = () => done();
        audio.onended = () => done();
        audio.onerror = () => done(new Error('audio playback failed'));
        audio.src = url;
        audio.play().catch((err: unknown) => done(err instanceof Error ? err : new Error(String(err))));
      });
    },
    stop() {
      audio.pause();
      finish?.();
    },
  };
}
