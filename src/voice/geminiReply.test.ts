import { describe, expect, it } from 'vitest';
import { toContents } from './geminiReply';

describe('toContents', () => {
  it('maps history and appends the user turn last', () => {
    expect(toContents([{ role: 'user', text: 'a' }, { role: 'model', text: 'b' }], 'c')).toEqual([
      { role: 'user', parts: [{ text: 'a' }] },
      { role: 'model', parts: [{ text: 'b' }] },
      { role: 'user', parts: [{ text: 'c' }] },
    ]);
  });

  it('merges consecutive same-role turns', () => {
    expect(toContents([{ role: 'user', text: 'a' }, { role: 'user', text: 'b' }, { role: 'model', text: 'x' }, { role: 'model', text: 'y' }], 'c')).toEqual([
      { role: 'user', parts: [{ text: 'a\nb' }] },
      { role: 'model', parts: [{ text: 'x\ny' }] },
      { role: 'user', parts: [{ text: 'c' }] },
    ]);
  });

  it('merges the new user text into a trailing user turn', () => {
    expect(toContents([{ role: 'user', text: 'a' }], 'c')).toEqual([{ role: 'user', parts: [{ text: 'a\nc' }] }]);
  });

  it('handles empty history', () => {
    expect(toContents([], 'hi')).toEqual([{ role: 'user', parts: [{ text: 'hi' }] }]);
  });

  it('adds page context and the screenshot to the new user turn only', () => {
    const out = toContents([{ role: 'user', text: 'hi' }, { role: 'model', text: 'hello' }], 'click this?', { text: '[1] button "Sell"', imageJpegBase64: 'QUJD' });
    expect(out).toHaveLength(3);
    expect(out[0]).toEqual({ role: 'user', parts: [{ text: 'hi' }] });
    expect(out[2]).toEqual({
      role: 'user',
      parts: [{ text: 'click this?\n\n[1] button "Sell"' }, { inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }],
    });
  });

  it('adds text-only page context without an image part', () => {
    const out = toContents([], 'what is this?', { text: 'Page: Shop' });
    expect(out).toEqual([{ role: 'user', parts: [{ text: 'what is this?\n\nPage: Shop' }] }]);
  });
});
