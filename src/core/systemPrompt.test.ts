import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from './systemPrompt';

describe('buildSystemPrompt', () => {
  it('states the coaching rules', () => {
    const p = buildSystemPrompt().toLowerCase();
    for (const phrase of ['one step at a time', 'one or two sentences', 'no lists', 'clarifying question', 'screenshot']) {
      expect(p).toContain(phrase);
    }
  });

  it('contains no markdown emphasis itself', () => {
    expect(buildSystemPrompt()).not.toContain('**');
  });

  it('describes the v0.2 reply format and rules', () => {
    const p = buildSystemPrompt();
    for (const phrase of ['<say>', 'speak first', "Here's how I'd write the next line", 'never more than 3 words', 'insert at the cursor', 'only the next step', '<fill', '<target>', '<done/>']) {
      expect(p).toContain(phrase);
    }
  });

  it('tells the model not to repeat an unfinished step word for word', () => {
    expect(buildSystemPrompt()).toContain('do not repeat it word for word');
  });

  it('explains off-screen elements and dropdowns', () => {
    const p = buildSystemPrompt();
    expect(p).toContain('(off-screen)');
    expect(p).toContain('open the dropdown');
  });
});
