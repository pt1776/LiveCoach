// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../core/settings';
import { SettingsView } from './SettingsView';

afterEach(cleanup);

describe('SettingsView', () => {
  it('saves the API key and follow-up seconds', async () => {
    const onSave = vi.fn();
    render(<SettingsView initial={DEFAULT_SETTINGS} voices={['Google US English']} onSave={onSave} onClose={() => {}} />);
    const key = screen.getByLabelText('Gemini API key') as HTMLInputElement;
    expect(key.type).toBe('password');
    await userEvent.type(key, 'abc123');
    const secs = screen.getByLabelText('Stop listening after silence (seconds)') as HTMLInputElement;
    await userEvent.clear(secs);
    await userEvent.type(secs, '15');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ geminiApiKey: 'abc123', followUpWindowMs: 15000 }));
  });

  it('asks for only one key (Gemini)', () => {
    render(<SettingsView initial={DEFAULT_SETTINGS} voices={[]} onSave={() => {}} onClose={() => {}} />);
    expect(screen.queryByLabelText(/Picovoice/i)).toBeNull();
    expect(document.querySelectorAll('input[type="password"]')).toHaveLength(1);
  });

  it('offers Chrome voices only for now (the natural voice is too slow on CPU)', async () => {
    const onSave = vi.fn();
    render(<SettingsView initial={DEFAULT_SETTINGS} voices={['Google US English']} onSave={onSave} onClose={() => {}} />);
    const voice = screen.getByLabelText('Voice') as HTMLSelectElement;
    expect(voice.value).toBe('');
    expect(Array.from(voice.options).map((o) => o.textContent)).toEqual(['Auto (best English voice)', 'Google US English']);
    await userEvent.selectOptions(voice, 'Google US English');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ kokoroVoice: '', ttsVoiceName: 'Google US English' }));
  });
});
