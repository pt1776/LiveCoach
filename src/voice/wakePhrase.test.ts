import { describe, expect, it } from 'vitest';
import { heardWakePhrase, WAKE_GRAMMAR } from './wakePhrase';

describe('wake phrase', () => {
  it('grammar limits recognition to the phrase plus unknown', () => {
    expect(JSON.parse(WAKE_GRAMMAR)).toEqual(['hey coach', '[unk]']);
  });
  it.each([
    ['hey coach', true],
    ['[unk] hey coach', true],
    ['hey coach [unk]', true],
    ['  Hey Coach ', true],
    ['hey', false],
    ['coach', false],
    ['[unk]', false],
    ['', false],
    ['hey [unk] coach', false],
  ])('"%s" → %s', (text, expected) => {
    expect(heardWakePhrase(text)).toBe(expected);
  });
});
