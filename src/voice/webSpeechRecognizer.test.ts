import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRecognizer } from './webSpeechRecognizer';

class FakeRec {
  static instances: FakeRec[] = [];
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn(); // like Chrome, onend arrives later (async)
  constructor() { FakeRec.instances.push(this); }
  emitFinal(t: string) { this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: t } }] }); }
}

beforeEach(() => { FakeRec.instances = []; (globalThis as any).webkitSpeechRecognition = FakeRec; });
afterEach(() => { delete (globalThis as any).webkitSpeechRecognition; });

describe('createRecognizer', () => {
  it('a stale instance ending after a quick stop/start does not orphan or duplicate sessions', () => {
    const r = createRecognizer(() => 'en-US');
    const finals: string[] = [];
    r.onFinal((t) => finals.push(t));
    r.start();
    const first = FakeRec.instances[0]!;
    r.stop();
    r.start();
    const second = FakeRec.instances[1]!;
    first.onend?.(); // late onend from the aborted first instance
    expect(FakeRec.instances).toHaveLength(2);
    first.emitFinal('ghost');
    second.emitFinal('real');
    expect(finals).toEqual(['real']);
    r.stop();
    expect(second.abort).toHaveBeenCalled();
  });

  it('restarts when Chrome ends a session on its own while still wanted', () => {
    const r = createRecognizer(() => 'en-US');
    r.start();
    FakeRec.instances[0]!.onend?.();
    expect(FakeRec.instances).toHaveLength(2);
    expect(FakeRec.instances[1]!.start).toHaveBeenCalled();
  });

  it('does not restart after stop', () => {
    const r = createRecognizer(() => 'en-US');
    r.start();
    const first = FakeRec.instances[0]!;
    r.stop();
    first.onend?.();
    expect(FakeRec.instances).toHaveLength(1);
  });
});
