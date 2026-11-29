import type { Mode } from '../core/listeningMachine';

export const ORB_STYLE: Record<Mode, { color: string; label: string }> = {
  waitingWake: { color: '#9ca3af', label: 'Say "Hey Coach"' },
  listening: { color: '#22c55e', label: 'Listening…' },
  thinking: { color: '#a855f7', label: 'Thinking…' },
  coachSpeaking: { color: '#3b82f6', label: 'Speaking…' },
  autoPaused: { color: '#f59e0b', label: 'Paused' },
  muted: { color: '#ef4444', label: 'Muted' },
};

export function Orb({ mode, wakePhrase }: { mode: Mode; wakePhrase: string }) {
  const { color, label } = ORB_STYLE[mode];
  const text = mode === 'waitingWake' ? `Say "${wakePhrase}"` : label;
  return (
    <div className="orb-wrap" aria-live="polite">
      <div className={`orb orb--${mode}`} data-testid="orb" data-color={color} style={{ ['--orb' as string]: color }} />
      <div className="orb-label">{text}</div>
    </div>
  );
}
