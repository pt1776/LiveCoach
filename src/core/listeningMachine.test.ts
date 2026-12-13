import { describe, expect, it } from 'vitest';
import { INITIAL, transition, type ListenEvent, type MachineState, type Mode } from './listeningMachine';

const st = (mode: Mode, userSpeaking = false): MachineState => ({ mode, userSpeaking });
const E = (type: string, extra: object = {}) => ({ type, ...extra }) as ListenEvent;

describe('listening machine (manual mic)', () => {
  it('starts idle with the mic off', () => {
    expect(INITIAL).toEqual(st('idle'));
  });

  it('idle + TALK_NOW → listening with tick, recognition, silence timer', () => {
    expect(transition(st('idle'), E('TALK_NOW'))).toEqual({
      state: st('listening'),
      effects: ['playTick', 'startRecognition', 'startFollowUpTimer'],
    });
  });

  it('idle ignores speech', () => {
    expect(transition(st('idle'), E('SPEECH_START'))).toEqual({ state: st('idle'), effects: [] });
  });

  it('idle + COACH_SPEAK_START (typed reply) → coachSpeaking', () => {
    expect(transition(st('idle'), E('COACH_SPEAK_START'))).toEqual({ state: st('coachSpeaking'), effects: [] });
  });

  it('listening + SPEECH_START marks speaking and clears the timer, once', () => {
    expect(transition(st('listening'), E('SPEECH_START'))).toEqual({ state: st('listening', true), effects: ['clearFollowUpTimer'] });
    expect(transition(st('listening', true), E('SPEECH_START'))).toEqual({ state: st('listening', true), effects: [] });
  });

  it('listening + USER_FINAL → thinking and asks coach', () => {
    expect(transition(st('listening', true), E('USER_FINAL', { text: 'hi' }))).toEqual({
      state: st('thinking'),
      effects: ['clearFollowUpTimer', 'stopRecognition', 'askCoach'],
    });
  });

  it('listening + STOP_LISTENING → idle', () => {
    expect(transition(st('listening', true), E('STOP_LISTENING'))).toEqual({ state: st('idle'), effects: ['stopRecognition', 'clearFollowUpTimer'] });
  });

  it('listening + COACH_SPEAK_START → coachSpeaking', () => {
    expect(transition(st('listening'), E('COACH_SPEAK_START'))).toEqual({
      state: st('coachSpeaking'),
      effects: ['stopRecognition', 'clearFollowUpTimer'],
    });
  });

  it('listening + FOLLOWUP_TIMEOUT when nothing heard → autoPaused with beep', () => {
    expect(transition(st('listening'), E('FOLLOWUP_TIMEOUT'))).toEqual({ state: st('autoPaused'), effects: ['stopRecognition', 'playBeep'] });
  });

  it('listening + FOLLOWUP_TIMEOUT while speaking is ignored', () => {
    expect(transition(st('listening', true), E('FOLLOWUP_TIMEOUT'))).toEqual({ state: st('listening', true), effects: [] });
  });

  it('thinking + COACH_SPEAK_START → coachSpeaking', () => {
    expect(transition(st('thinking'), E('COACH_SPEAK_START'))).toEqual({ state: st('coachSpeaking'), effects: [] });
  });

  it.each<Mode>(['thinking', 'coachSpeaking'])('%s + COACH_TURN_DONE → idle (the mic does not reopen)', (m) => {
    expect(transition(st(m), E('COACH_TURN_DONE'))).toEqual({ state: st('idle'), effects: [] });
  });

  it('coachSpeaking ignores speech (no voice barge-in; press the mic instead)', () => {
    expect(transition(st('coachSpeaking'), E('SPEECH_START'))).toEqual({ state: st('coachSpeaking'), effects: [] });
  });

  it.each<Mode>(['thinking', 'coachSpeaking'])('%s + TALK_NOW interrupts the coach and listens', (m) => {
    expect(transition(st(m), E('TALK_NOW'))).toEqual({
      state: st('listening'),
      effects: ['stopCoach', 'playTick', 'startRecognition', 'startFollowUpTimer'],
    });
  });

  it('autoPaused + BEEP_DONE → idle', () => {
    expect(transition(st('autoPaused'), E('BEEP_DONE'))).toEqual({ state: st('idle'), effects: [] });
  });

  it('autoPaused + TALK_NOW listens right away', () => {
    expect(transition(st('autoPaused'), E('TALK_NOW'))).toEqual({
      state: st('listening'),
      effects: ['playTick', 'startRecognition', 'startFollowUpTimer'],
    });
  });

  it.each<Mode>(['idle', 'listening', 'thinking', 'coachSpeaking', 'autoPaused'])('%s + PAUSE → idle', (m) => {
    expect(transition(st(m, true), E('PAUSE'))).toEqual({
      state: st('idle'),
      effects: ['stopCoach', 'stopRecognition', 'clearFollowUpTimer'],
    });
  });

  it('unlisted pairs are no-ops', () => {
    expect(transition(st('listening'), E('TALK_NOW'))).toEqual({ state: st('listening'), effects: [] });
    expect(transition(st('coachSpeaking'), E('USER_FINAL', { text: 'x' }))).toEqual({ state: st('coachSpeaking'), effects: [] });
    expect(transition(st('idle'), E('STOP_LISTENING'))).toEqual({ state: st('idle'), effects: [] });
    expect(transition(st('listening'), E('BEEP_DONE'))).toEqual({ state: st('listening'), effects: [] });
  });
});
