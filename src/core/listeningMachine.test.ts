import { describe, expect, it } from 'vitest';
import { INITIAL, transition, type ListenEvent, type MachineState, type Mode } from './listeningMachine';

const st = (mode: Mode, userSpeaking = false): MachineState => ({ mode, userSpeaking });
const E = (type: string, extra: object = {}) => ({ type, ...extra }) as ListenEvent;

describe('listening machine', () => {
  it('starts waiting for the wake word', () => {
    expect(INITIAL).toEqual(st('waitingWake'));
  });

  it.each(['WAKE', 'TALK_NOW'])('waitingWake + %s → listening with tick, recognition, timer', (t) => {
    expect(transition(st('waitingWake'), E(t))).toEqual({
      state: st('listening'),
      effects: ['playTick', 'startRecognition', 'startFollowUpTimer'],
    });
  });

  it('waitingWake ignores speech', () => {
    expect(transition(st('waitingWake'), E('SPEECH_START'))).toEqual({ state: st('waitingWake'), effects: [] });
  });

  it('waitingWake + COACH_SPEAK_START (typed reply) → coachSpeaking', () => {
    expect(transition(st('waitingWake'), E('COACH_SPEAK_START'))).toEqual({ state: st('coachSpeaking'), effects: ['vadBargeIn'] });
  });

  it('listening + SPEECH_START marks speaking and clears timer', () => {
    expect(transition(st('listening'), E('SPEECH_START'))).toEqual({ state: st('listening', true), effects: ['clearFollowUpTimer'] });
  });

  it('listening + SPEECH_END restarts timer', () => {
    expect(transition(st('listening', true), E('SPEECH_END'))).toEqual({ state: st('listening'), effects: ['startFollowUpTimer'] });
  });

  it('listening + USER_FINAL → thinking and asks coach', () => {
    expect(transition(st('listening', true), E('USER_FINAL', { text: 'hi' }))).toEqual({
      state: st('thinking'),
      effects: ['clearFollowUpTimer', 'stopRecognition', 'askCoach'],
    });
  });

  it('listening + COACH_SPEAK_START → coachSpeaking', () => {
    expect(transition(st('listening'), E('COACH_SPEAK_START'))).toEqual({
      state: st('coachSpeaking'),
      effects: ['stopRecognition', 'clearFollowUpTimer', 'vadBargeIn'],
    });
  });

  it('listening + FOLLOWUP_TIMEOUT when quiet → autoPaused with beep', () => {
    expect(transition(st('listening'), E('FOLLOWUP_TIMEOUT'))).toEqual({ state: st('autoPaused'), effects: ['stopRecognition', 'playBeep'] });
  });

  it('listening + FOLLOWUP_TIMEOUT while speaking is ignored', () => {
    expect(transition(st('listening', true), E('FOLLOWUP_TIMEOUT'))).toEqual({ state: st('listening', true), effects: [] });
  });

  it('thinking + COACH_SPEAK_START → coachSpeaking', () => {
    expect(transition(st('thinking'), E('COACH_SPEAK_START'))).toEqual({ state: st('coachSpeaking'), effects: ['vadBargeIn'] });
  });

  it('thinking + COACH_TURN_DONE → listening', () => {
    expect(transition(st('thinking'), E('COACH_TURN_DONE'))).toEqual({ state: st('listening'), effects: ['startRecognition', 'startFollowUpTimer'] });
  });

  it('coachSpeaking + SPEECH_START → barge-in', () => {
    expect(transition(st('coachSpeaking'), E('SPEECH_START'))).toEqual({
      state: st('listening', true),
      effects: ['stopCoach', 'vadNormal', 'startRecognition'],
    });
  });

  it('coachSpeaking + COACH_TURN_DONE → listening with follow-up window', () => {
    expect(transition(st('coachSpeaking'), E('COACH_TURN_DONE'))).toEqual({
      state: st('listening'),
      effects: ['vadNormal', 'startRecognition', 'startFollowUpTimer'],
    });
  });

  it('coachSpeaking + COACH_TURN_DONE with listen:false (typed from idle) → waitingWake', () => {
    expect(transition(st('coachSpeaking'), E('COACH_TURN_DONE', { listen: false }))).toEqual({ state: st('waitingWake'), effects: ['vadNormal'] });
  });

  it.each<Mode>(['thinking', 'coachSpeaking'])('%s + TALK_NOW interrupts the coach and listens', (m) => {
    expect(transition(st(m), E('TALK_NOW'))).toEqual({
      state: st('listening'),
      effects: ['stopCoach', 'vadNormal', 'playTick', 'startRecognition', 'startFollowUpTimer'],
    });
  });

  it('autoPaused + BEEP_DONE → waitingWake', () => {
    expect(transition(st('autoPaused'), E('BEEP_DONE'))).toEqual({ state: st('waitingWake'), effects: [] });
  });

  it.each<Mode>(['waitingWake', 'listening', 'thinking', 'coachSpeaking', 'autoPaused'])('%s + PAUSE → waitingWake', (m) => {
    expect(transition(st(m, true), E('PAUSE'))).toEqual({
      state: st('waitingWake'),
      effects: ['stopCoach', 'stopRecognition', 'clearFollowUpTimer', 'vadNormal'],
    });
  });

  it.each<Mode>(['waitingWake', 'listening', 'thinking', 'coachSpeaking', 'autoPaused'])('%s + MUTE → muted', (m) => {
    expect(transition(st(m, true), E('MUTE'))).toEqual({
      state: st('muted'),
      effects: ['micOff', 'stopRecognition', 'clearFollowUpTimer', 'vadNormal'],
    });
  });

  it('muted + UNMUTE → waitingWake', () => {
    expect(transition(st('muted'), E('UNMUTE'))).toEqual({ state: st('waitingWake'), effects: ['micOn'] });
  });

  it.each(['WAKE', 'TALK_NOW', 'SPEECH_START', 'COACH_SPEAK_START', 'COACH_TURN_DONE', 'PAUSE', 'MUTE', 'FOLLOWUP_TIMEOUT'])(
    'muted ignores %s',
    (t) => {
      expect(transition(st('muted'), E(t))).toEqual({ state: st('muted'), effects: [] });
    },
  );

  it('unlisted pairs are no-ops', () => {
    expect(transition(st('listening'), E('WAKE'))).toEqual({ state: st('listening'), effects: [] });
    expect(transition(st('coachSpeaking'), E('USER_FINAL', { text: 'x' }))).toEqual({ state: st('coachSpeaking'), effects: [] });
    expect(transition(st('waitingWake'), E('UNMUTE'))).toEqual({ state: st('waitingWake'), effects: [] });
  });
});
