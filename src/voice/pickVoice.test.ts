import { describe, expect, it } from 'vitest';
import { pickVoice } from './pickVoice';

const v = (name: string, lang: string) => ({ name, lang }) as SpeechSynthesisVoice;
const voices = [v('Microsoft David', 'en-US'), v('Google UK English Female', 'en-GB'), v('Google US English', 'en-US'), v('Google Deutsch', 'de-DE')];

describe('pickVoice', () => {
  it('uses the configured voice when present', () => {
    expect(pickVoice(voices, 'Microsoft David', 'en-US')?.name).toBe('Microsoft David');
  });
  it('prefers a Google voice in the exact language', () => {
    expect(pickVoice(voices, '', 'en-US')?.name).toBe('Google US English');
    expect(pickVoice(voices, 'Missing Voice', 'en-GB')?.name).toBe('Google UK English Female');
  });
  it('falls back to any voice in the language, then any English voice', () => {
    expect(pickVoice([v('Microsoft David', 'en-US')], '', 'en-US')?.name).toBe('Microsoft David');
    expect(pickVoice([v('Google Deutsch', 'de-DE'), v('Karen', 'en-AU')], '', 'en-US')?.name).toBe('Karen');
  });
  it('returns undefined when nothing fits', () => {
    expect(pickVoice([v('Google Deutsch', 'de-DE')], '', 'en-US')).toBeUndefined();
  });
});
