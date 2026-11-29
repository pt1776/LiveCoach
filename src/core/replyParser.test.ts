import { describe, expect, it } from 'vitest';
import { ReplyStreamParser } from './replyParser';

const feed = (chunks: string[]) => {
  const p = new ReplyStreamParser();
  const spoken = chunks.map((c) => p.push(c));
  return { spoken, reply: p.end() };
};

describe('ReplyStreamParser', () => {
  it('streams <say> text across chunk boundaries without tag text', () => {
    const { spoken, reply } = feed(['<sa', 'y>Click Mar', 'ketplace.</say>', '<kind>ui</kind>']);
    expect(spoken.join('')).toBe('Click Marketplace.');
    expect(spoken.some((s) => s.includes('<') || s.includes('>'))).toBe(false);
    expect(reply.say).toBe('Click Marketplace.');
    expect(reply.kind).toBe('ui');
  });

  it('parses show markdown with math and code intact', () => {
    const show = 'Next line:\n\n$$2x = 10$$\n\n```js\nconst a = [1, 2];\n```';
    const { reply } = feed([`<say>Here's how I'd write the next line.</say><show>${show}</show>`]);
    expect(reply.show).toBe(show);
    expect(reply.kind).toBe('content');
  });

  it('parses element and point targets, truncating long captions to 3 words', () => {
    expect(feed(['<say>a</say><target>12|Click here</target>']).reply.target).toEqual({ kind: 'element', index: 12, caption: 'Click here' });
    expect(feed(['<say>a</say><target>point:500,320|This line right here now</target>']).reply.target).toEqual({ kind: 'point', x: 500, y: 320, caption: 'This line right' });
    expect(feed(['<say>a</say><target>abc|Click</target>']).reply.target).toBeNull();
  });

  it('parses fill with mode (default replace) and done', () => {
    expect(feed(['<say>a</say><fill mode="insert">The next sentence.</fill>']).reply.fill).toEqual({ text: 'The next sentence.', mode: 'insert' });
    expect(feed(['<say>a</say><fill>Closed Won</fill><done/>']).reply).toMatchObject({ fill: { text: 'Closed Won', mode: 'replace' }, done: true });
  });

  it('treats untagged text as say', () => {
    const { spoken, reply } = feed(['Just open the ', 'menu.']);
    expect(spoken.join('')).toBe('Just open the menu.');
    expect(reply.say).toBe('Just open the menu.');
  });

  it('keeps an unclosed say at the end', () => {
    const { spoken, reply } = feed(['<say>Open the men', 'u']);
    expect(spoken.join('')).toBe('Open the menu');
    expect(reply.say).toBe('Open the menu');
  });

  it('does not speak a partial tag at a chunk boundary', () => {
    const { spoken } = feed(['<say>Hi.</sa', 'y><show>x</show>']);
    expect(spoken.join('')).toBe('Hi.');
  });

  it('does not speak tags after say', () => {
    const { spoken } = feed(['<say>Done.</say>', '<target>3|Click</target>', 'stray text']);
    expect(spoken.join('')).toBe('Done.');
  });
});
