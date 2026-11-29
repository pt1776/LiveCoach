export const WAKE_PHRASE = 'Hey Coach';

/** Vosk grammar: only the wake phrase, everything else becomes [unk]. Fewer false triggers, faster. */
export const WAKE_GRAMMAR = JSON.stringify(['hey coach', '[unk]']);

/** True when a (partial) Vosk result contains the wake phrase as consecutive words. */
export function heardWakePhrase(text: string): boolean {
  return /(^|\s)hey coach(\s|$)/.test(text.trim().toLowerCase());
}
