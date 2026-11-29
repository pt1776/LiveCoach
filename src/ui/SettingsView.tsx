import { useState } from 'react';
import { BUILD_GEMINI_KEY } from '../core/envKey';
import type { Settings } from '../core/settings';
import { KOKORO_VOICES } from '../voice/kokoroVoices';

interface Props {
  initial: Settings;
  voices: string[];
  onSave: (next: Settings) => void;
  onClose: () => void;
}

export function SettingsView({ initial, voices, onSave, onClose }: Props) {
  const [s, setS] = useState<Settings>(initial);
  const [secs, setSecs] = useState(String(Math.round(initial.followUpWindowMs / 1000)));
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((prev) => ({ ...prev, [k]: v }));

  const save = () => {
    const n = Number(secs);
    onSave({ ...s, followUpWindowMs: Number.isFinite(n) && n >= 3 ? Math.round(n * 1000) : initial.followUpWindowMs });
  };

  return (
    <form
      className="settings"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <h2>Settings</h2>

      <label htmlFor="geminiKey">Gemini API key</label>
      <input id="geminiKey" type="password" autoComplete="off" value={s.geminiApiKey} onChange={(e) => set('geminiApiKey', e.target.value.trim())} />
      <small>
        Free at aistudio.google.com/apikey. Stored only in this browser.
        {BUILD_GEMINI_KEY && !s.geminiApiKey && ' Leave empty to use the key from .env.local.'}
      </small>

      <label htmlFor="model">Gemini model</label>
      <input id="model" value={s.textModel} onChange={(e) => set('textModel', e.target.value.trim())} />

      <label htmlFor="voice">Voice</label>
      <select
        id="voice"
        value={s.kokoroVoice ? `kokoro:${s.kokoroVoice}` : `chrome:${s.ttsVoiceName}`}
        onChange={(e) => {
          const [engine, ...rest] = e.target.value.split(':');
          const name = rest.join(':');
          setS((prev) => (engine === 'kokoro' ? { ...prev, kokoroVoice: name } : { ...prev, kokoroVoice: '', ttsVoiceName: name }));
        }}
      >
        <optgroup label="Natural (offline)">
          {KOKORO_VOICES.map((v) => (
            <option key={v.id} value={`kokoro:${v.id}`}>
              {v.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Chrome voices">
          <option value="chrome:">Chrome: auto (best English voice)</option>
          {voices.map((v) => (
            <option key={v} value={`chrome:${v}`}>
              Chrome: {v}
            </option>
          ))}
        </optgroup>
      </select>

      <label htmlFor="lang">Language</label>
      <input id="lang" value={s.speechLang} onChange={(e) => set('speechLang', e.target.value.trim())} />

      <label htmlFor="followUp">Follow-up window (seconds)</label>
      <input id="followUp" type="number" min={3} max={120} value={secs} onChange={(e) => setSecs(e.target.value)} />

      <label className="check">
        <input type="checkbox" checked={s.speakTypedReplies} onChange={(e) => set('speakTypedReplies', e.target.checked)} />
        Speak replies to typed messages
      </label>

      <div className="settings-actions">
        <button type="submit" className="primary">
          Save
        </button>
        <button type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
