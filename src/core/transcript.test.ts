import { describe, expect, it, vi } from 'vitest';
import { Transcript } from './transcript';

describe('Transcript', () => {
  it('partials accumulate into one open entry', () => {
    const t = new Transcript();
    t.appendPartial('coach', 'voice', 'Click ');
    t.appendPartial('coach', 'voice', 'Marketplace.');
    expect(t.entries()).toHaveLength(1);
    expect(t.entries()[0]).toMatchObject({ role: 'coach', source: 'voice', text: 'Click Marketplace.', final: false });
  });

  it('finalize then partial opens a new entry', () => {
    const t = new Transcript();
    t.appendPartial('coach', 'voice', 'One.');
    t.finalize('coach');
    t.appendPartial('coach', 'voice', 'Two.');
    expect(t.entries()).toHaveLength(2);
    expect(t.entries()[0]?.final).toBe(true);
    expect(t.entries()[1]?.final).toBe(false);
  });

  it('interleaved roles keep separate open entries', () => {
    const t = new Transcript();
    t.appendPartial('user', 'voice', 'how do ');
    t.appendPartial('coach', 'voice', 'Sure');
    t.appendPartial('user', 'voice', 'I sell');
    expect(t.entries().map((e) => e.text)).toEqual(['how do I sell', 'Sure']);
  });

  it('toHistory maps roles, skips non-final and empty, and limits to newest', () => {
    const t = new Transcript();
    for (let i = 0; i < 25; i++) t.addFinal(i % 2 ? 'coach' : 'user', 'text', `m${i}`);
    t.addFinal('user', 'text', '   ');
    t.appendPartial('coach', 'voice', 'open');
    const h = t.toHistory();
    expect(h).toHaveLength(20);
    expect(h[19]).toEqual({ role: 'user', text: 'm24' });
    expect(h[18]).toEqual({ role: 'model', text: 'm23' });
    expect(t.toHistory(3)).toHaveLength(3);
  });

  it('subscribe notifies on change and unsubscribe stops', () => {
    const t = new Transcript();
    const fn = vi.fn();
    const off = t.subscribe(fn);
    t.addFinal('user', 'text', 'hi');
    expect(fn).toHaveBeenCalledTimes(1);
    off();
    t.addFinal('user', 'text', 'again');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('Transcript markdown', () => {
  it('setMarkdown attaches chat detail to the open coach entry, creating one if needed', () => {
    const t = new Transcript();
    t.appendPartial('coach', 'voice', "Here's how I'd write the next line.");
    t.setMarkdown('coach', '$$2x = 10$$');
    expect(t.entries()[0]).toMatchObject({ text: "Here's how I'd write the next line.", markdown: '$$2x = 10$$', final: false });
    t.finalize('coach');
    t.setMarkdown('coach', '```js\nx\n```');
    expect(t.entries()).toHaveLength(2);
    expect(t.entries()[1]).toMatchObject({ role: 'coach', text: '', markdown: '```js\nx\n```' });
  });
});

describe('Transcript history includes chat detail', () => {
  it('sends coach markdown to the model with the spoken text', () => {
    const t = new Transcript();
    t.appendPartial('coach', 'voice', 'Next line:');
    t.setMarkdown('coach', '$$x = 5$$');
    t.finalize('coach');
    t.setMarkdown('coach', 'only detail');
    t.finalize('coach');
    expect(t.toHistory()).toEqual([
      { role: 'model', text: 'Next line:\n$$x = 5$$' },
      { role: 'model', text: 'only detail' },
    ]);
  });
});
