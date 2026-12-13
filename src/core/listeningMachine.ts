/**
 * Manual mic: the coach is idle (mic off) until the user presses the mic button. Each press listens
 * for one question; after the coach answers it goes back to idle. Typed messages never open the mic.
 */
export type Mode = 'idle' | 'listening' | 'thinking' | 'coachSpeaking' | 'autoPaused';

export interface MachineState {
  mode: Mode;
  /** The recognizer has heard words this listen (so the silence timeout must not cut the user off). */
  userSpeaking: boolean;
}

export const INITIAL: MachineState = { mode: 'idle', userSpeaking: false };

export type ListenEvent =
  /** The mic button was pressed (not while listening). */
  | { type: 'TALK_NOW' }
  /** The mic button was pressed while listening, or the user typed instead. */
  | { type: 'STOP_LISTENING' }
  | { type: 'SPEECH_START' }
  | { type: 'USER_FINAL'; text: string }
  | { type: 'COACH_SPEAK_START' }
  | { type: 'COACH_TURN_DONE' }
  | { type: 'FOLLOWUP_TIMEOUT' }
  | { type: 'BEEP_DONE' }
  | { type: 'PAUSE' };

export type Effect =
  | 'playTick'
  | 'startRecognition'
  | 'stopRecognition'
  | 'startFollowUpTimer'
  | 'clearFollowUpTimer'
  | 'askCoach'
  | 'stopCoach'
  | 'playBeep';

type Result = { state: MachineState; effects: Effect[] };

const to = (mode: Mode, effects: Effect[], userSpeaking = false): Result => ({ state: { mode, userSpeaking }, effects });

const listen: Result = to('listening', ['playTick', 'startRecognition', 'startFollowUpTimer']);
const interruptAndListen: Result = to('listening', ['stopCoach', 'playTick', 'startRecognition', 'startFollowUpTimer']);

/** Pure listening logic: given the current state and an event, returns the next state and the effects to run. */
export function transition(s: MachineState, e: ListenEvent): Result {
  const same: Result = { state: s, effects: [] };

  if (e.type === 'PAUSE') return to('idle', ['stopCoach', 'stopRecognition', 'clearFollowUpTimer']);

  switch (s.mode) {
    case 'idle':
      if (e.type === 'TALK_NOW') return listen;
      if (e.type === 'COACH_SPEAK_START') return to('coachSpeaking', []);
      return same;
    case 'listening':
      switch (e.type) {
        case 'SPEECH_START':
          return s.userSpeaking ? same : to('listening', ['clearFollowUpTimer'], true);
        case 'USER_FINAL':
          return to('thinking', ['clearFollowUpTimer', 'stopRecognition', 'askCoach']);
        case 'STOP_LISTENING':
          return to('idle', ['stopRecognition', 'clearFollowUpTimer']);
        case 'COACH_SPEAK_START':
          return to('coachSpeaking', ['stopRecognition', 'clearFollowUpTimer']);
        case 'FOLLOWUP_TIMEOUT':
          return s.userSpeaking ? same : to('autoPaused', ['stopRecognition', 'playBeep']);
        default:
          return same;
      }
    case 'thinking':
      if (e.type === 'TALK_NOW') return interruptAndListen;
      if (e.type === 'COACH_SPEAK_START') return to('coachSpeaking', []);
      if (e.type === 'COACH_TURN_DONE') return to('idle', []);
      return same;
    case 'coachSpeaking':
      if (e.type === 'TALK_NOW') return interruptAndListen;
      if (e.type === 'COACH_TURN_DONE') return to('idle', []);
      return same;
    case 'autoPaused':
      if (e.type === 'BEEP_DONE') return to('idle', []);
      if (e.type === 'TALK_NOW') return listen;
      return same;
  }
}
