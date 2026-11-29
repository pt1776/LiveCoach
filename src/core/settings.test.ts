import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings';

describe('settings', () => {
  beforeEach(() => fakeBrowser.reset());

  it('loadSettings returns defaults when storage empty', async () => {
    const s = await loadSettings();
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s.followUpWindowMs).toBe(12000);
    expect(s.speakTypedReplies).toBe(true);
    expect(s.textModel).toBe('gemini-3.5-flash-lite');
    expect(s.speechLang).toBe('en-US');
    expect(s.kokoroVoice).toBe(''); // Chrome voice for now
    expect(Object.keys(s)).not.toContain('picovoiceAccessKey');
  });

  it('saveSettings persists and merges', async () => {
    await saveSettings({ geminiApiKey: 'k' });
    const s = await loadSettings();
    expect(s.geminiApiKey).toBe('k');
    expect(s.followUpWindowMs).toBe(12000);
    await saveSettings({ followUpWindowMs: 15000 });
    const s2 = await loadSettings();
    expect(s2.geminiApiKey).toBe('k');
    expect(s2.followUpWindowMs).toBe(15000);
  });
});
