import { useEffect, useState } from 'react';
import type { CoachError } from '@/src/controller/coachController';
import { ChatHistory } from '@/src/ui/ChatHistory';
import { Composer } from '@/src/ui/Composer';
import { FillControls, PageAccessBanner } from '@/src/ui/FillControls';
import { Orb } from '@/src/ui/Orb';
import { SettingsView } from '@/src/ui/SettingsView';
import { useCoach } from '@/src/ui/useCoach';
import { openPermissionPage } from '@/src/voice/micPermission';

function useVoices(): string[] {
  const [voices, setVoices] = useState<string[]>([]);
  useEffect(() => {
    const update = () => setVoices(speechSynthesis.getVoices().map((v) => v.name));
    update();
    speechSynthesis.addEventListener('voiceschanged', update);
    return () => speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);
  return voices;
}

function ErrorBanner({ error, detail, onOpenSettings, onRetry }: { error: CoachError; detail?: string; onOpenSettings: () => void; onRetry: () => void }) {
  if (!error) return null;
  switch (error) {
    case 'missingApiKey':
      return (
        <div className="banner">
          Add your Gemini API key in <button className="link" onClick={onOpenSettings}>Settings</button>.
        </div>
      );
    case 'micDenied':
      return (
        <div className="banner">
          <button className="link" onClick={openPermissionPage}>Allow microphone access</button>, then{' '}
          <button className="link" onClick={onRetry}>Retry</button>.
        </div>
      );
    case 'invalidApiKey':
      return (
        <div className="banner">
          Gemini rejected the API key. Check it in <button className="link" onClick={onOpenSettings}>Settings</button>.
        </div>
      );
    case 'quota':
      return <div className="banner">Gemini's free-tier limit was reached. Wait a minute and try again.</div>;
    case 'modelNotFound':
      return (
        <div className="banner">
          That Gemini model wasn't found. Check the model name in <button className="link" onClick={onOpenSettings}>Settings</button>.
        </div>
      );
    case 'voiceEngineFailed':
      return (
        <div className="banner">
          Speech detection failed to start{detail ? ` (${detail})` : ''}. <button className="link" onClick={onRetry}>Retry</button>
        </div>
      );
    case 'voiceFallback':
      return <div className="banner banner--info">The natural voice couldn't run{detail ? ` (${detail})` : ''}, so Chrome's voice is speaking instead.</div>;
    case 'replyFailed':
      return <div className="banner">Couldn't reach Gemini. Try again.</div>;
    case 'recognitionFailed':
      return <div className="banner">Speech recognition stopped. Say "Hey Coach" or press 🎤 to try again.</div>;
    case 'wakeWordUnavailable':
      return (
        <div className="banner banner--info">
          The "Hey Coach" wake word couldn't start. Use the 🎤 button to talk, or <button className="link" onClick={onRetry}>Retry</button>.
        </div>
      );
  }
}

export default function App() {
  const { view, entries, settings, controller, save, retry } = useCoach();
  const [showSettings, setShowSettings] = useState(false);
  const voices = useVoices();
  const muted = view.mode === 'muted';

  return (
    <div className="panel">
      <header className="header">
        <span className="brand">LiveCoach</span>
        <button className="icon-btn" aria-label="Settings" title="Settings" onClick={() => setShowSettings((v) => !v)}>
          ⚙
        </button>
      </header>

      {showSettings && settings ? (
        <SettingsView
          initial={settings}
          voices={voices}
          onSave={(next) => {
            void save(next);
            setShowSettings(false);
          }}
          onClose={() => setShowSettings(false)}
        />
      ) : (
        <>
          <section className="stage">
            <Orb mode={view.mode} />
            <p className="coach-line">{view.currentCoachLine || ' '}</p>
            <div className="controls">
              <button className={`pill ${muted ? 'pill--on' : ''}`} onClick={() => controller.current?.toggleMute()} aria-pressed={muted}>
                {muted ? '🎙 Unmute' : '🔇 Mute'}
              </button>
              <button className="pill" onClick={() => controller.current?.pause()} disabled={muted}>
                ⏸ Pause
              </button>
            </div>
          </section>
          <ErrorBanner error={view.error} detail={view.errorDetail} onOpenSettings={() => setShowSettings(true)} onRetry={retry} />
          <PageAccessBanner access={view.pageAccess} />
          <ChatHistory entries={entries} interimUser={view.interimUser} />
          <FillControls
            pendingFill={view.pendingFill}
            canUndo={view.canUndoFill}
            onYes={() => controller.current?.acceptFill()}
            onNo={() => controller.current?.declineFill()}
            onUndo={() => controller.current?.undoFill()}
          />
          <Composer onSend={(t) => void controller.current?.sendTyped(t)} onTalkNow={() => controller.current?.talkNow()} talkDisabled={muted} />
        </>
      )}
    </div>
  );
}
