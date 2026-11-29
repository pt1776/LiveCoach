import { describe, expect, it, vi } from 'vitest';
import { createKokoroClient, type KokoroPort } from './kokoroClient';

function fakePort() {
  const sent: any[] = [];
  let onmessage: ((e: { data: any }) => void) | null = null;
  const port: KokoroPort = {
    postMessage: (m: any) => sent.push(m),
    set onmessage(fn: any) { onmessage = fn; },
    get onmessage() { return onmessage as any; },
  };
  const reply = (data: any) => onmessage?.({ data });
  return { port, sent, reply };
}

describe('createKokoroClient', () => {
  it('preloads the model as soon as it is created', () => {
    const f = fakePort();
    createKokoroClient(f.port, () => 'af_heart');
    expect(f.sent[0]).toEqual({ type: 'load' });
  });

  it('synthesizes a sentence with the chosen voice and resolves with the audio', async () => {
    const f = fakePort();
    const synth = createKokoroClient(f.port, () => 'bm_george');
    const p = synth('Click Marketplace.', new AbortController().signal);
    const req = f.sent.find((m) => m.type === 'speak');
    expect(req).toMatchObject({ text: 'Click Marketplace.', voice: 'bm_george' });
    const blob = new Blob(['wav']);
    f.reply({ type: 'audio', id: req.id, blob });
    await expect(p).resolves.toBe(blob);
  });

  it('rejects with the worker error', async () => {
    const f = fakePort();
    const synth = createKokoroClient(f.port, () => 'af_heart');
    const p = synth('Hi.', new AbortController().signal);
    const req = f.sent.find((m) => m.type === 'speak');
    f.reply({ type: 'error', id: req.id, message: 'model failed' });
    await expect(p).rejects.toThrow('model failed');
  });

  it('abort cancels the request in the worker and rejects', async () => {
    const f = fakePort();
    const synth = createKokoroClient(f.port, () => 'af_heart');
    const ctrl = new AbortController();
    const p = synth('Hi.', ctrl.signal);
    const req = f.sent.find((m) => m.type === 'speak');
    ctrl.abort();
    await expect(p).rejects.toThrow(/abort/i);
    expect(f.sent).toContainEqual({ type: 'cancel', id: req.id });
    // a late result is ignored
    expect(() => f.reply({ type: 'audio', id: req.id, blob: new Blob([]) })).not.toThrow();
  });

  it('a load failure rejects every later request', async () => {
    const f = fakePort();
    const synth = createKokoroClient(f.port, () => 'af_heart');
    f.reply({ type: 'loadError', message: 'wasm blocked' });
    await expect(synth('Hi.', new AbortController().signal)).rejects.toThrow('wasm blocked');
  });
});
