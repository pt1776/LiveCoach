import { describe, expect, it, vi } from 'vitest';
import { createQueuedSpeaker, type ClipPlayer, type Synthesize } from './queuedSpeaker';

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

/** A synth whose results the test resolves by hand, and a player whose clips the test ends by hand. */
function setup() {
  const pending: { text: string; resolve: (b: Blob) => void; reject: (e: Error) => void; signal: AbortSignal }[] = [];
  const synth: Synthesize = vi.fn((text: string, signal: AbortSignal) => new Promise<Blob>((resolve, reject) => pending.push({ text, resolve, reject, signal })));
  const played: string[] = [];
  let endCurrent: (() => void) | null = null;
  const player: ClipPlayer = {
    play: vi.fn(async (clip: Blob) => {
      played.push(await clip.text());
      await new Promise<void>((r) => (endCurrent = r));
    }),
    stop: vi.fn(() => { endCurrent?.(); endCurrent = null; }),
  };
  const fallback = { speak: vi.fn(), stop: vi.fn(), onStart: vi.fn(), onIdle: vi.fn() };
  const s = createQueuedSpeaker({ synth, player, fallback });
  const start = vi.fn();
  const idle = vi.fn();
  const error = vi.fn();
  s.onStart(start);
  s.onIdle(idle);
  s.onError(error);
  const end = async () => { const e = endCurrent; endCurrent = null; e?.(); await flush(); };
  return { s, pending, synth, played, player, fallback, start, idle, error, end };
}

describe('createQueuedSpeaker', () => {
  it('plays sentences in order while fetching the next one ahead', async () => {
    const t = setup();
    t.s.speak('One.');
    t.s.speak('Two.');
    t.s.speak('Three.');
    expect(t.start).toHaveBeenCalledTimes(1);
    expect(t.pending.map((p) => p.text)).toEqual(['One.', 'Two.']); // at most 2 in flight
    t.pending[1]!.resolve(new Blob(['Two.']));
    t.pending[0]!.resolve(new Blob(['One.']));
    await flush();
    expect(t.played).toEqual(['One.']);
    await t.end();
    expect(t.played).toEqual(['One.', 'Two.']);
    expect(t.pending.map((p) => p.text)).toEqual(['One.', 'Two.', 'Three.']);
    t.pending[2]!.resolve(new Blob(['Three.']));
    await flush();
    await t.end();
    expect(t.played).toEqual(['One.', 'Two.', 'Three.']);
    await t.end();
    expect(t.idle).toHaveBeenCalledTimes(1);
  });

  it('stop aborts fetches, stops playback, reports idle once, and ignores late results', async () => {
    const t = setup();
    t.s.speak('One.');
    t.s.speak('Two.');
    t.s.stop();
    expect(t.pending.every((p) => p.signal.aborted)).toBe(true);
    expect(t.player.stop).toHaveBeenCalled();
    expect(t.idle).toHaveBeenCalledTimes(1);
    t.pending[0]!.resolve(new Blob(['One.']));
    await flush();
    expect(t.played).toEqual([]);
    expect(t.idle).toHaveBeenCalledTimes(1);
  });

  it('on a synthesis error, reports it once and speaks the rest with the fallback voice', async () => {
    const t = setup();
    t.s.speak('One.');
    t.s.speak('Two.');
    t.pending[0]!.reject(new Error('quota_exceeded'));
    await flush();
    expect(t.error).toHaveBeenCalledWith(expect.objectContaining({ message: 'quota_exceeded' }));
    expect(t.fallback.speak).toHaveBeenCalledWith('One.');
    t.s.speak('Three.');
    expect(t.fallback.speak).toHaveBeenCalledWith('Three.');
    expect(t.error).toHaveBeenCalledTimes(1);
  });
});
