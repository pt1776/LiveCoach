import { describe, expect, it } from 'vitest';
import type { PageContext } from './context';
import { scaledSize, shouldSendScreenshot } from './screenshotPolicy';

const ctx = (over: Partial<PageContext> = {}): PageContext => ({
  title: 't', url: 'https://example.com', selection: '', hover: null, focused: null,
  elements: Array.from({ length: 40 }, (_, i) => ({ index: i + 1, role: 'button', label: `b${i}`, rect: { x: 0, y: 0, w: 1, h: 1 } })),
  canvasHeavy: false, viewport: { w: 1280, h: 720 }, ...over,
});

describe('shouldSendScreenshot', () => {
  it.each(['explain this', 'what goes here', 'what does that mean', "what's the next line", "what's next", 'how do I sell my car', 'where is the settings menu', 'what should I click'])(
    'sends for "%s"',
    (q) => expect(shouldSendScreenshot(q, ctx())).toBe(true),
  );
  it('sends with a selection, a canvas page, few elements, or no page access', () => {
    expect(shouldSendScreenshot('meaning?', ctx({ selection: 'photosynthesis' }))).toBe(true);
    expect(shouldSendScreenshot('meaning?', ctx({ canvasHeavy: true }))).toBe(true);
    expect(shouldSendScreenshot('meaning?', ctx({ elements: [] }))).toBe(true);
    expect(shouldSendScreenshot('meaning?', null)).toBe(true);
  });
  it('skips it for a general question on a normal page', () => {
    expect(shouldSendScreenshot('what does photosynthesis mean', ctx())).toBe(false);
  });
});

describe('scaledSize', () => {
  it('keeps aspect ratio within 1280 px wide', () => {
    expect(scaledSize(2560, 1440)).toEqual({ w: 1280, h: 720 });
    expect(scaledSize(1000, 600)).toEqual({ w: 1000, h: 600 });
  });
});
