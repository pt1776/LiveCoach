import type { Mode } from '../core/listeningMachine';
import { WAKE_PHRASE } from '../voice/wakePhrase';

export const ORB_STYLE: Record<Mode, { color: string; label: string }> = {
  waitingWake: { color: '#9ca3af', label: `Say "${WAKE_PHRASE}"` },
  listening: { color: '#22c55e', label: 'Listening…' },
  thinking: { color: '#a855f7', label: 'Thinking…' },
  coachSpeaking: { color: '#3b82f6', label: 'Speaking…' },
  autoPaused: { color: '#f59e0b', label: 'Paused' },
  muted: { color: '#ef4444', label: 'Muted' },
};

export function Orb({ mode }: { mode: Mode }) {
  const { color, label } = ORB_STYLE[mode];
  return (
    <div className="orb-wrap" aria-live="polite">
      <div className={`orb orb--${mode}`} data-testid="orb" data-color={color} style={{ ['--orb' as string]: color }} />
      <div className="orb-label">{label}</div>
    </div>
  );
}
