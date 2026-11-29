// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Mode } from '../core/listeningMachine';
import { Orb, ORB_STYLE } from './Orb';

afterEach(cleanup);

const cases: [Mode, string, string][] = [
  ['waitingWake', '#9ca3af', 'Say "Hey Coach"'],
  ['listening', '#22c55e', 'Listening…'],
  ['thinking', '#a855f7', 'Thinking…'],
  ['coachSpeaking', '#3b82f6', 'Speaking…'],
  ['autoPaused', '#f59e0b', 'Paused'],
  ['muted', '#ef4444', 'Muted'],
];

describe('Orb', () => {
  it.each(cases)('%s shows color %s and label %s', (mode, color, label) => {
    expect(ORB_STYLE[mode]).toEqual({ color, label });
    render(<Orb mode={mode} wakePhrase="Hey Coach" />);
    expect(screen.getByText(label)).toBeTruthy();
    expect(screen.getByTestId('orb').getAttribute('data-color')).toBe(color);
  });

  it('shows the active wake phrase when it differs', () => {
    render(<Orb mode="waitingWake" wakePhrase="Computer" />);
    expect(screen.getByText('Say "Computer"')).toBeTruthy();
  });
});
