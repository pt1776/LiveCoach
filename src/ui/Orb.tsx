import type { Mode } from '../core/listeningMachine';

export const ORB_STYLE: Record<Mode, { color: string; label: string }> = {
  idle: { color: '#9ca3af', label: 'Type, or press the mic to talk' },
  listening: { color: '#22c55e', label: 'Listening…' },
  thinking: { color: '#a855f7', label: 'Thinking…' },
  coachSpeaking: { color: '#3b82f6', label: 'Speaking…' },
  autoPaused: { color: '#f59e0b', label: "Didn't hear anything" },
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
