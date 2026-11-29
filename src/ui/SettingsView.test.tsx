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
    render(<SettingsView initial={DEFAULT_SETTINGS} voices={['Google US English']} wakePhrase="Hey Coach" onSave={onSave} onClose={() => {}} />);
    const key = screen.getByLabelText('Gemini API key') as HTMLInputElement;
    expect(key.type).toBe('password');
    await userEvent.type(key, 'abc123');
    const secs = screen.getByLabelText('Follow-up window (seconds)') as HTMLInputElement;
    await userEvent.clear(secs);
    await userEvent.type(secs, '15');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ geminiApiKey: 'abc123', followUpWindowMs: 15000 }));
  });

  it('notes when the wake word fell back to a stand-in', () => {
    render(<SettingsView initial={DEFAULT_SETTINGS} voices={[]} wakePhrase="Computer" onSave={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/using "Computer" instead/)).toBeTruthy();
  });
});
