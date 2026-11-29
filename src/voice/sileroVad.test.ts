import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  opts: null as any,
  instance: null as any,
}));
vi.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: vi.fn(async (opts: any) => {
      fake.opts = opts;
      fake.instance = { start: vi.fn(async () => {}), pause: vi.fn(async () => {}), destroy: vi.fn(async () => {}), setOptions: vi.fn() };
      return fake.instance;
    }),
  },
}));
(globalThis as any).browser = { runtime: { getURL: (p: string) => `chrome-extension://x${p}` } };

import { createVad, VAD_SENSITIVITY } from './sileroVad';

const cb = () => ({ onSpeechStart: vi.fn(), onSpeechEnd: vi.fn() });

describe('createVad', () => {
  beforeEach(() => { fake.opts = null; fake.instance = null; });

  it('normal mode reports speech start on the first speech frame', async () => {
    const v = createVad();
    const c = cb();
    await v.start(c);
    fake.opts.onSpeechStart();
    expect(c.onSpeechStart).toHaveBeenCalledTimes(1);
    fake.opts.onSpeechRealStart();
    expect(c.onSpeechStart).toHaveBeenCalledTimes(1);
    fake.opts.onSpeechEnd();
    expect(c.onSpeechEnd).toHaveBeenCalledTimes(1);
  });

  it('barge-in mode reports speech only after the minimum speech length (real start)', async () => {
    const v = createVad();
    const c = cb();
    await v.start(c);
    v.setSensitivity('bargeIn');
    expect(fake.instance.setOptions).toHaveBeenCalledWith(VAD_SENSITIVITY.bargeIn);
    fake.opts.onSpeechStart();
    expect(c.onSpeechStart).not.toHaveBeenCalled();
    fake.opts.onVADMisfire();
    expect(c.onSpeechEnd).not.toHaveBeenCalled(); // never reported a start, so no end
    fake.opts.onSpeechStart();
    fake.opts.onSpeechRealStart();
    expect(c.onSpeechStart).toHaveBeenCalledTimes(1);
  });

  it('switching to barge-in while still in a speech segment resets the detector', async () => {
    const v = createVad();
    await v.start(cb());
    fake.opts.onSpeechStart();
    v.setSensitivity('bargeIn');
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.instance.pause).toHaveBeenCalled();
    expect(fake.instance.start).toHaveBeenCalledTimes(2);
  });

  it('a stop that arrives while starting wins', async () => {
    const v = createVad();
    const p = v.start(cb());
    v.stop();
    await p;
    expect(fake.instance.pause).toHaveBeenCalled();
  });

  it('dispose destroys the detector', async () => {
    const v = createVad();
    await v.start(cb());
    v.dispose();
    expect(fake.instance.destroy).toHaveBeenCalled();
  });
});
