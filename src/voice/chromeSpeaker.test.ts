import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSpeaker, utteranceTimeoutMs } from './chromeSpeaker';

class FakeUtterance {
  voice: unknown = null; lang = ''; rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public text: string) {}
}
const synth = { getVoices: () => [], speak: vi.fn(), cancel: vi.fn() };

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as any).SpeechSynthesisUtterance = FakeUtterance;
  (globalThis as any).speechSynthesis = synth;
  synth.speak.mockClear();
});
afterEach(() => { vi.useRealTimers(); });

describe('createSpeaker', () => {
  it('reports idle once every queued sentence ended', () => {
    const s = createSpeaker(() => '', () => 'en-US');
    const idle = vi.fn();
    s.onIdle(idle);
    s.speak('One.');
    s.speak('Two.');
    const [u1, u2] = synth.speak.mock.calls.map((c) => c[0] as FakeUtterance);
    u1!.onend?.();
    expect(idle).not.toHaveBeenCalled();
    u2!.onend?.();
    expect(idle).toHaveBeenCalledTimes(1);
  });

  it('a sentence whose end event never fires is treated as done after a timeout', () => {
    const s = createSpeaker(() => '', () => 'en-US');
    const idle = vi.fn();
    s.onIdle(idle);
    s.speak('Click Marketplace in the left menu.');
    vi.advanceTimersByTime(utteranceTimeoutMs('Click Marketplace in the left menu.'));
    expect(idle).toHaveBeenCalledTimes(1);
  });

  it('timeout scales with sentence length, between 4 s and 24 s', () => {
    expect(utteranceTimeoutMs('Hi.')).toBeGreaterThanOrEqual(4000);
    expect(utteranceTimeoutMs('x'.repeat(200))).toBe(24000);
  });

  it('stop cancels, reports idle once, and ignores late end events', () => {
    const s = createSpeaker(() => '', () => 'en-US');
    const idle = vi.fn();
    s.onIdle(idle);
    s.speak('One.');
    const u1 = synth.speak.mock.calls[0]![0] as FakeUtterance;
    s.stop();
    expect(synth.cancel).toHaveBeenCalled();
    expect(idle).toHaveBeenCalledTimes(1);
    u1.onend?.();
    vi.advanceTimersByTime(60000);
    expect(idle).toHaveBeenCalledTimes(1);
  });
});
