import { describe, expect, it } from 'vitest';
import { SentenceChunker, stripMarkdown } from './text';

describe('stripMarkdown', () => {
  it('removes bold and inline code', () => {
    expect(stripMarkdown('Click **Create New Listing**, then `Vehicles`.')).toBe('Click Create New Listing, then Vehicles.');
  });
  it('removes headings, bullets, italics and links', () => {
    expect(stripMarkdown('# Steps\n- Open *Marketplace*\n* Click [Sell](https://x.y)')).toBe('Steps\nOpen Marketplace\nClick Sell');
  });
  it('keeps plain text and inner asterisks in math-free prose unchanged', () => {
    expect(stripMarkdown('Price it at 2.5 thousand.')).toBe('Price it at 2.5 thousand.');
  });
});

describe('SentenceChunker', () => {
  it('emits completed sentences as text streams in', () => {
    const c = new SentenceChunker();
    expect(c.push('Click Market')).toEqual([]);
    expect(c.push('place. Then sell')).toEqual(['Click Marketplace.']);
    expect(c.flush()).toEqual(['Then sell']);
    expect(c.flush()).toEqual([]);
  });
  it('splits on ? and !', () => {
    const c = new SentenceChunker();
    expect(c.push('Ready? Great! Now ')).toEqual(['Ready?', 'Great!']);
  });
  it('does not split on e.g. or decimals', () => {
    const c = new SentenceChunker();
    expect(c.push('Use a price, e.g. 2.5 thousand dollars. Next')).toEqual(['Use a price, e.g. 2.5 thousand dollars.']);
  });
  it('waits for following whitespace before ending a sentence', () => {
    const c = new SentenceChunker();
    expect(c.push('Done.')).toEqual([]);
    expect(c.flush()).toEqual(['Done.']);
  });
});
