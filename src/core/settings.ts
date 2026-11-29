export interface Settings {
  geminiApiKey: string;
  picovoiceAccessKey: string;
  textModel: string;
  /** '' means pick the best available English voice automatically. */
  ttsVoiceName: string;
  speechLang: string;
  followUpWindowMs: number;
  speakTypedReplies: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  geminiApiKey: '',
  picovoiceAccessKey: '',
  textModel: 'gemini-3.5-flash-lite',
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
