export type Mode = 'waitingWake' | 'listening' | 'thinking' | 'coachSpeaking' | 'autoPaused' | 'muted';

export interface MachineState {
  mode: Mode;
  userSpeaking: boolean;
}

export const INITIAL: MachineState = { mode: 'waitingWake', userSpeaking: false };

export type ListenEvent =
  | { type: 'WAKE' }
  | { type: 'TALK_NOW' }
  | { type: 'SPEECH_START' }
  | { type: 'SPEECH_END' }
  | { type: 'USER_FINAL'; text: string }
  | { type: 'COACH_SPEAK_START' }
  /** listen:false = the turn was typed while idle, so go back to waiting instead of opening the mic. */
  | { type: 'COACH_TURN_DONE'; listen?: boolean }
  | { type: 'FOLLOWUP_TIMEOUT' }
  | { type: 'BEEP_DONE' }
  | { type: 'PAUSE' }
  | { type: 'MUTE' }
  | { type: 'UNMUTE' };

export type Effect =
  | 'playTick'
  | 'startRecognition'
  | 'stopRecognition'
  | 'startFollowUpTimer'
  | 'clearFollowUpTimer'
  | 'askCoach'
  | 'stopCoach'
  | 'playBeep'
  | 'micOn'
  | 'micOff'
  | 'vadNormal'
  | 'vadBargeIn';

type Result = { state: MachineState; effects: Effect[] };

const to = (mode: Mode, effects: Effect[], userSpeaking = false): Result => ({ state: { mode, userSpeaking }, effects });

const interruptAndListen: Result = to('listening', ['stopCoach', 'vadNormal', 'playTick', 'startRecognition', 'startFollowUpTimer']);

/** Pure listening logic: given the current state and an event, returns the next state and the effects to run. */
export function transition(s: MachineState, e: ListenEvent): Result {
  const same: Result = { state: s, effects: [] };

  if (s.mode === 'muted') {
    return e.type === 'UNMUTE' ? to('waitingWake', ['micOn']) : same;
  }
  if (e.type === 'PAUSE') return to('waitingWake', ['stopCoach', 'stopRecognition', 'clearFollowUpTimer', 'vadNormal']);
  if (e.type === 'MUTE') return to('muted', ['micOff', 'stopRecognition', 'clearFollowUpTimer', 'vadNormal']);

  switch (s.mode) {
    case 'waitingWake':
      if (e.type === 'WAKE' || e.type === 'TALK_NOW') return to('listening', ['playTick', 'startRecognition', 'startFollowUpTimer']);
      if (e.type === 'COACH_SPEAK_START') return to('coachSpeaking', ['vadBargeIn']);
      return same;
    case 'listening':
      switch (e.type) {
        case 'SPEECH_START':
          return to('listening', ['clearFollowUpTimer'], true);
        case 'SPEECH_END':
          return to('listening', ['startFollowUpTimer']);
        case 'USER_FINAL':
          return to('thinking', ['clearFollowUpTimer', 'stopRecognition', 'askCoach']);
        case 'COACH_SPEAK_START':
          return to('coachSpeaking', ['stopRecognition', 'clearFollowUpTimer', 'vadBargeIn']);
        case 'FOLLOWUP_TIMEOUT':
          return s.userSpeaking ? same : to('autoPaused', ['stopRecognition', 'playBeep']);
        default:
          return same;
      }
    case 'thinking':
      if (e.type === 'TALK_NOW') return interruptAndListen;
      if (e.type === 'COACH_SPEAK_START') return to('coachSpeaking', ['vadBargeIn']);
      if (e.type === 'COACH_TURN_DONE') return to('listening', ['startRecognition', 'startFollowUpTimer']);
      return same;
    case 'coachSpeaking':
      if (e.type === 'SPEECH_START') return to('listening', ['stopCoach', 'vadNormal', 'startRecognition'], true);
      if (e.type === 'TALK_NOW') return interruptAndListen;
      if (e.type === 'COACH_TURN_DONE' && e.listen === false) return to('waitingWake', ['vadNormal']);
      if (e.type === 'COACH_TURN_DONE') return to('listening', ['vadNormal', 'startRecognition', 'startFollowUpTimer']);
      return same;
    case 'autoPaused':
      return e.type === 'BEEP_DONE' ? to('waitingWake', []) : same;
  }
}
