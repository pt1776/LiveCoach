/** Picks the configured voice, else a "Google" voice in the language, else any voice in the language, else any English voice. */
export function pickVoice(voices: SpeechSynthesisVoice[], preferredName: string, lang: string): SpeechSynthesisVoice | undefined {
  if (preferredName) {
    const exact = voices.find((v) => v.name === preferredName);
    if (exact) return exact;
  }
  const l = lang.toLowerCase();
  return (
    voices.find((v) => /google/i.test(v.name) && v.lang.toLowerCase() === l) ??
    voices.find((v) => v.lang.toLowerCase() === l) ??
    voices.find((v) => v.lang.toLowerCase().startsWith('en'))
  );
}
