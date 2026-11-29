import { describe, expect, it } from 'vitest';
import { isAffirmative, isNegative } from './affirm';

describe('affirm', () => {
  it.each(['yes', 'Yeah', 'yep.', 'sure', 'go ahead', 'do it', 'ok put it in', 'yes please', 'okay'])('"%s" is affirmative', (t) => {
    expect(isAffirmative(t)).toBe(true);
  });
  it.each(['no', 'yes but not now', 'what is this', 'yes, explain it first', ''])('"%s" is not affirmative', (t) => {
    expect(isAffirmative(t)).toBe(false);
  });
  it.each(['no', 'nope', "don't", 'not now', 'no thanks'])('"%s" is negative', (t) => {
    expect(isNegative(t)).toBe(true);
  });
  it.each(['yes', 'how do I know', 'no idea what this means'])('"%s" is not negative', (t) => {
    expect(isNegative(t)).toBe(false);
  });
});
