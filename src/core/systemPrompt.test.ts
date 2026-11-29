import { describe, expect, it } from 'vitest';
import { buildSystemPrompt } from './systemPrompt';

describe('buildSystemPrompt', () => {
  it('states the coaching rules', () => {
    const p = buildSystemPrompt().toLowerCase();
    for (const phrase of ['one step at a time', 'one or two sentences', 'no lists', 'clarifying question', 'cannot see']) {
      expect(p).toContain(phrase);
    }
  });

  it('contains no markdown bullets or emphasis itself', () => {
    const p = buildSystemPrompt();
    expect(p).not.toMatch(/^\s*[-*#]/m);
    expect(p).not.toContain('**');
  });
});
