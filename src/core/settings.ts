export interface Settings {
  geminiApiKey: string;
  textModel: string;
  /** Natural offline voice (Kokoro), e.g. 'af_heart'. '' = use a Chrome voice instead. */
  kokoroVoice: string;
  /** Chrome voice used when kokoroVoice is '' (or as fallback). '' = best available English voice. */
  ttsVoiceName: string;
  speechLang: string;
  followUpWindowMs: number;
  speakTypedReplies: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  geminiApiKey: '',
  textModel: 'gemini-3.5-flash-lite',
  kokoroVoice: '', // natural voice parked: too slow on CPU (see docs/TODO.md)
  ttsVoiceName: '',
  speechLang: 'en-US',
  followUpWindowMs: 12000,
  speakTypedReplies: true,
};

const KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  const stored = (await browser.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await loadSettings()), ...patch };
  await browser.storage.local.set({ [KEY]: next });
  return next;
}
