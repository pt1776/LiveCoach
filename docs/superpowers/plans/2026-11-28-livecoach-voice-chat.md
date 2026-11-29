# LiveCoach v0.1 Voice + Text Chat Implementation Plan (rev 2: Chrome voice)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chrome MV3 side-panel extension where the user talks to a coach after saying "Hey Coach", or types to it. All turns show in one chat history. The coach answers in short spoken sentences that can be interrupted, and auto-pauses with a beep.

**Architecture:**
- Everything runs in the side panel page. There is no backend.
- A pure **listening state machine** decides what happens, and a **CoachController** carries out its effects against injected adapters. The controller is unit-tested with fakes.
- The adapters are:
  - Chrome `SpeechRecognition` (speech in)
  - Gemini text streaming (the reply)
  - `speechSynthesis` (speech out)
  - Silero VAD (barge-in)
  - Porcupine (wake word)
  - a WebAudio beep
- React renders the layout-B UI.

**Tech Stack:** TypeScript, WXT 0.21 (MV3), React 19, Vitest (with WXT's `WxtVitest` plugin and fake browser), `@google/genai`, `@ricky0123/vad-web`, `@picovoice/porcupine-web` + `@picovoice/web-voice-processor`.

**Spec:** `docs/superpowers/specs/2026-11-28-livecoach-voice-chat-design.md`. **Amendment 1 overrides the Gemini Live parts.**

## Global Constraints

- Chrome MV3. The UI is the side panel, which opens on the toolbar icon click. Done in Task 1.
- LLM: Gemini text, default model **`gemini-3.5-flash-lite`**, using the user's own key from `chrome.storage.local`. The key is sent only to Google's API.
- Speech recognition runs only in mode `listening`. It never runs in `waitingWake`, `autoPaused` or `muted`.
- Default follow-up window: **12 000 ms**, configurable.
- Latency target: speech starts within **~1.5 s** of the user finishing speaking. Speak the first sentence as soon as it's complete; don't wait for the full reply.
- Replies: 1–2 sentences, one step at a time, no lists or markdown, and a clarifying question when ambiguous. Strip markdown before speaking and before display.
- Laptop speakers: barge-in works, and the coach doesn't interrupt itself.
- MV3: no remote code. All WASM/ONNX/model files are bundled under `public/`, and the CSP has `'wasm-unsafe-eval'` (done).
- Single user: manual keys (Gemini, Picovoice) in Settings, and a manual mic-permission page.
- The voice layer sits behind interfaces (`Recognizer`, `ReplyProvider`, `Speaker`), so Gemini Live can replace it later.

## Review Focus

1. **The coach's voice through the laptop speakers triggers VAD**, so it interrupts itself. Expected: no self-interruption. Covered by the barge-in sensitivity test (Task 6) and the audiotest page plus acceptance test 3.
2. **The user says "Hey Coach, how do I…" in one breath**, so the first words are lost before recognition starts. Expected: a short "listening" tick plays on wake so the user knows when to talk, and the recognizer starts immediately. Covered by the Task 6 test (`WAKE` → `playTick` and `startRecognition` in the same dispatch) and acceptance test 1.
3. **Missing or invalid API key, mic denied, or recognition `network`/`not-allowed` errors.** Expected: a clear banner, no crash, return to `waitingWake`. Covered by the Task 6 error tests.
4. **A reply stream fails or returns empty partway through.** Expected: whatever was spoken stays in history, an error banner shows, and the mode returns to `listening` with the follow-up timer. Covered by the Task 6 test.
5. **Typed message while muted or waiting.** Expected: the reply is shown, spoken according to the toggle, and the mic stays off if muted. Covered by the Task 6 tests.

---

### Task 1: Scaffold the project and Gemini gate — DONE (gate failed; amended by the user to Chrome voice)

### Task 2: Settings, system prompt, text utilities

**Files:**
- Create: `src/core/settings.ts`, `src/core/systemPrompt.ts`, `src/core/text.ts`
- Test: `src/core/settings.test.ts`, `src/core/systemPrompt.test.ts`, `src/core/text.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface Settings {
    geminiApiKey: string; picovoiceAccessKey: string; textModel: string;
    ttsVoiceName: string; speechLang: string; followUpWindowMs: number; speakTypedReplies: boolean;
  }
  export const DEFAULT_SETTINGS: Settings; // '', '', 'gemini-3.5-flash-lite', '' (= auto), 'en-US', 12000, true
  export function loadSettings(): Promise<Settings>;
  export function saveSettings(patch: Partial<Settings>): Promise<Settings>;
  export function buildSystemPrompt(): string;
  export function stripMarkdown(s: string): string;
  export class SentenceChunker { push(text: string): string[]; flush(): string[] } // returns completed sentences
  ```

- [ ] **Step 1: Write the failing tests**
  - Settings defaults and merge (as in rev 1, with the new fields).
  - The prompt includes "one step at a time", "one or two sentences", "no lists", "clarifying question" and "cannot see".
  - `stripMarkdown('Click **Create New Listing**, then `Vehicles`.')` gives `'Click Create New Listing, then Vehicles.'`. It also strips `#`, `-`/`*` bullets and `[text](url)` → `text`.
  - Chunker: `push('Click Market')` gives `[]`. `push('place. Then sell')` gives `['Click Marketplace.']`. `flush()` gives `['Then sell']`. `?` and `!` also end sentences. `"e.g."` and decimals like `"2.5"` don't split.
- [ ] **Step 2:** Run `npx vitest run src/core`. Expected: FAIL.
- [ ] **Step 3:** Implement. Settings live in `browser.storage.local['settings']`.
- [ ] **Step 4:** Run `npx vitest run src/core`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: settings, system prompt, text utilities`.

### Task 3: Transcript store

Unchanged from rev 1: `Transcript` with `entries`, `appendPartial`, `finalize`, `addFinal`, `toHistory(max=20)` and `subscribe`, plus `Role`, `Source`, `Entry` and `HistoryTurn`, and the same five tests. Commit: `feat: transcript store`.

### Task 4: Listening state machine

**Files:**
- Create: `src/core/listeningMachine.ts`
- Test: `src/core/listeningMachine.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Mode = 'waitingWake' | 'listening' | 'thinking' | 'coachSpeaking' | 'autoPaused' | 'muted';
  export interface MachineState { mode: Mode; userSpeaking: boolean }
  export const INITIAL: MachineState; // waitingWake, false
  export type ListenEvent =
    | { type: 'WAKE' } | { type: 'TALK_NOW' } | { type: 'SPEECH_START' } | { type: 'SPEECH_END' }
    | { type: 'USER_FINAL'; text: string } | { type: 'COACH_SPEAK_START' } | { type: 'COACH_TURN_DONE' }
    | { type: 'FOLLOWUP_TIMEOUT' } | { type: 'BEEP_DONE' } | { type: 'PAUSE' } | { type: 'MUTE' } | { type: 'UNMUTE' };
  export type Effect =
    | 'playTick' | 'startRecognition' | 'stopRecognition' | 'startFollowUpTimer' | 'clearFollowUpTimer'
    | 'askCoach' | 'stopCoach' | 'playBeep' | 'micOn' | 'micOff' | 'vadNormal' | 'vadBargeIn';
  export function transition(s: MachineState, e: ListenEvent): { state: MachineState; effects: Effect[] };
  ```

- [ ] **Step 1: Write the failing tests**, one per row. Unlisted pairs return the same state with `[]`. Effects are compared in order.

  | From | Event | To / userSpeaking | Effects |
  |---|---|---|---|
  | waitingWake | WAKE or TALK_NOW | listening / false | playTick, startRecognition, startFollowUpTimer |
  | waitingWake | SPEECH_START | unchanged | — |
  | waitingWake | COACH_SPEAK_START | coachSpeaking | vadBargeIn |
  | listening | SPEECH_START | listening / true | clearFollowUpTimer |
  | listening | SPEECH_END | listening / false | startFollowUpTimer |
  | listening | USER_FINAL | thinking / false | clearFollowUpTimer, stopRecognition, askCoach |
  | listening | COACH_SPEAK_START | coachSpeaking | stopRecognition, clearFollowUpTimer, vadBargeIn |
  | listening | FOLLOWUP_TIMEOUT (not speaking) | autoPaused | stopRecognition, playBeep |
  | listening | FOLLOWUP_TIMEOUT (speaking) | unchanged | — |
  | thinking | COACH_SPEAK_START | coachSpeaking | vadBargeIn |
  | thinking | COACH_TURN_DONE | listening / false | startRecognition, startFollowUpTimer |
  | coachSpeaking | SPEECH_START | listening / true | stopCoach, vadNormal, startRecognition |
  | coachSpeaking | COACH_TURN_DONE | listening / false | vadNormal, startRecognition, startFollowUpTimer |
  | autoPaused | BEEP_DONE | waitingWake | — |
  | any but muted | PAUSE | waitingWake / false | stopCoach, stopRecognition, clearFollowUpTimer, vadNormal |
  | any but muted | MUTE | muted / false | micOff, stopRecognition, clearFollowUpTimer, vadNormal |
  | muted | UNMUTE | waitingWake | micOn |
  | muted | anything else | unchanged | — |

  The `askCoach` effect's text comes from the event. The controller reads it from the dispatched event.
- [ ] **Step 2:** Run `npx vitest run src/core/listeningMachine.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement as a pure switch.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: listening state machine`.

### Task 5: Voice-layer interfaces and the Gemini reply provider

**Files:**
- Create: `src/voice/types.ts`, `src/voice/geminiReply.ts`
- Test: `src/voice/geminiReply.test.ts`

**Interfaces:**
- Consumes: `Settings`, `HistoryTurn`.
- Produces:
  ```ts
  // types.ts
  export interface Recognizer { start(): void; stop(): void; onPartial(cb: (t: string) => void): void; onFinal(cb: (t: string) => void): void; onError(cb: (code: string) => void): void }
  export interface ReplyProvider { stream(o: { systemPrompt: string; history: HistoryTurn[]; userText: string; signal: AbortSignal }): AsyncIterable<string> }
  export interface Speaker { speak(sentence: string): void; stop(): void; onStart(cb: () => void): void; onIdle(cb: () => void): void } // onIdle: queue drained
  export interface Vad { start(cb: { onSpeechStart(): void; onSpeechEnd(): void }): Promise<void>; setSensitivity(m: 'normal' | 'bargeIn'): void; stop(): void }
  export interface WakeWord { start(onWake: () => void): Promise<void>; stop(): void }
  export type PlaySound = () => Promise<void>;
  // geminiReply.ts
  export function toContents(history: HistoryTurn[], userText: string): { role: 'user' | 'model'; parts: { text: string }[] }[];
  export class GeminiReplyProvider implements ReplyProvider { constructor(getSettings: () => Settings) }
  ```

- [ ] **Step 1: Write the failing tests:** `toContents` maps the history and appends the user turn last. Consecutive same-role turns merge into one with their text joined by `"\n"` (Gemini expects alternating turns).
- [ ] **Step 2:** Run `npx vitest run src/voice`. Expected: FAIL.
- [ ] **Step 3:** Implement `stream` with `ai.models.generateContentStream({ model, contents, config: { systemInstruction, abortSignal: signal } })`, yielding `chunk.text`. Throw `Error('missingApiKey')` if the key is empty.
- [ ] **Step 4:** Run `npx vitest run src/voice` and `npx tsc --noEmit`. Expected: PASS, no errors.
- [ ] **Step 5:** Commit: `feat: voice interfaces and gemini reply provider`.

### Task 6: CoachController

**Files:**
- Create: `src/controller/coachController.ts`
- Test: `src/controller/coachController.test.ts` (fakes for all deps, fake timers)

**Interfaces:**
- Produces:
  ```ts
  export interface CoachDeps {
    getSettings: () => Settings; transcript: Transcript; reply: ReplyProvider; recognizer: Recognizer; speaker: Speaker;
    vad: Vad; wake: WakeWord; beep: PlaySound; tick: PlaySound; micPermission: () => Promise<boolean>;
  }
  export type CoachError = 'missingApiKey' | 'micDenied' | 'replyFailed' | 'recognitionFailed' | 'wakeWordUnavailable' | null;
  export interface CoachView { mode: Mode; currentCoachLine: string; error: CoachError }
  export class CoachController {
    constructor(deps: CoachDeps);
    start(): Promise<void>; dispatch(e: ListenEvent): void;
    talkNow(): void; pause(): void; toggleMute(): void; sendTyped(text: string): Promise<void>;
    subscribe(fn: (v: CoachView) => void): () => void; dispose(): void;
  }
  ```

  **Wiring:**
  - `start()`: `micPermission()`. If false, `error = 'micDenied'` and stop there. Otherwise start the VAD, then the wake word. If the wake word rejects (no Picovoice key, etc.), `error = 'wakeWordUnavailable'`; talk-now and typing still work.
  - Wake → `WAKE`.
  - VAD → `SPEECH_START`/`SPEECH_END`.
  - Recognizer events:
    - partial → `transcript.appendPartial('user','voice')`
    - final → `transcript.appendPartial` the remainder, then `finalize('user')`, then `USER_FINAL{text}`. Empty finals are ignored.
    - error `no-speech`/`aborted` → ignore. `not-allowed` → `micDenied`. Anything else → `recognitionFailed`, then `PAUSE`.
  - `askCoach(text, {speak: true})`:
    - new AbortController
    - `history = transcript.toHistory()` excluding the entry just added
    - for each chunk: `stripMarkdown`, `appendPartial('coach','voice'|'text')`, update `currentCoachLine`, and pass each completed chunker sentence to `speaker.speak`
    - at the end, flush the chunker, then `finalize('coach')`
    - the first `speaker.onStart` → `COACH_SPEAK_START`
    - `COACH_TURN_DONE` fires when the stream has ended **and** the speaker is idle, or immediately if nothing was spoken
    - errors: `missingApiKey`, or any other failure → `replyFailed`, then `COACH_TURN_DONE`
  - `stopCoach`: abort the controller, `speaker.stop()`, `finalize('coach')`.
  - `playBeep` → `beep().then(() => dispatch(BEEP_DONE))`. `playTick` → `tick()` (fire and forget).
  - `startFollowUpTimer` → `setTimeout(FOLLOWUP_TIMEOUT, getSettings().followUpWindowMs)`.
  - `micOff`/`micOn`: stop/start the VAD and wake word.
  - `sendTyped(text)`: `addFinal('user','text',text)`, then `askCoach(text, { speak: getSettings().speakTypedReplies })`. With speak off, no speaker calls and no machine events, except that the mode never leaves its current value.

- [ ] **Step 1: Write the failing tests**
  - `recognition never starts while waitingWake`: VAD speech while waiting → `recognizer.start` not called.
  - `wake starts tick and recognition`: WAKE → `tick` and `recognizer.start` both called synchronously.
  - `final transcript asks coach with history`: the user says "how do I sell my car". `reply.stream` gets `userText` and a history that excludes that text.
  - `speaks first sentence before stream ends`: the stream yields `'Open Marketplace. '` then waits. `speaker.speak('Open Marketplace.')` is called before the stream resolves.
  - `markdown stripped`: `'Click **Sell**.'` → spoken and displayed as `'Click Sell.'`.
  - `barge-in`: during coachSpeaking, SPEECH_START → abort signal fired, `speaker.stop`, `vad.setSensitivity('normal')`, `recognizer.start`. COACH_SPEAK_START → `setSensitivity('bargeIn')`.
  - `turn done waits for speaker idle`: the stream ends while the speaker is still busy, so the mode stays coachSpeaking. Speaker idle → listening, and the timer starts.
  - `follow-up timeout beeps then waits`: advance 12 000 ms → `beep`, `recognizer.stop`, mode `waitingWake` after the beep.
  - `speech resets timer`: SPEECH_START at 11 s means no timeout at 12 s.
  - `missing key`: the stream throws `missingApiKey` → error set, mode `listening`.
  - `stream fails midway`: one sentence, then a throw → that sentence stays in the transcript, `error === 'replyFailed'`, mode `listening`.
  - `mic denied`: `micPermission` false → `micDenied`, VAD not started.
  - `wake word unavailable`: `wake.start` rejects → `wakeWordUnavailable`, and `talkNow()` still works.
  - `typed, speak on`: entry with `source 'text'`, `speaker.speak` called.
  - `typed, speak off`: no `speaker.speak`, the reply is in the transcript, mode unchanged.
  - `typed while muted`: speaks, mode stays `muted`, `vad.start` not re-called.
  - `pause`: during coachSpeaking → abort, `speaker.stop`, `recognizer.stop`, mode `waitingWake`.
- [ ] **Step 2:** Run `npx vitest run src/controller`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat: coach controller`.

### Task 7: Browser adapters, mic permission page, audio test page

Hardware-bound; manual verification happens in Task 9 with the user.

**Files:**
- Create: `src/voice/webSpeechRecognizer.ts`, `src/voice/chromeSpeaker.ts`, `src/voice/sounds.ts`, `src/voice/sileroVad.ts`, `src/voice/porcupineWake.ts`, `src/voice/micPermission.ts`
- Create: `entrypoints/permission/{index.html,main.ts}`, `entrypoints/audiotest/{index.html,main.ts}`
- Add: `public/vad/` (vad-web worklet, Silero ONNX, onnxruntime WASM), `public/porcupine/` (params `.pv`; an optional `hey-coach_wasm.ppn`)

**Interfaces:** each implements its Task 5 interface. Factories: `createRecognizer(lang)`, `createSpeaker(getVoiceName)`, `playBeep`, `playTick`, `createVad()`, `createWakeWord(accessKey)`, `ensureMicPermission(): Promise<boolean>`.

- [ ] **Step 1:** Recognizer: `webkitSpeechRecognition` with `continuous = true`, `interimResults = true`, `lang` from settings. Emit partials from interim results and finals from `isFinal`. `start()` is idempotent; ignore `InvalidStateError`.
- [ ] **Step 2:** Speaker: `speechSynthesis` queue. Voice choice: the voice named by `ttsVoiceName` if set, otherwise the first voice whose name contains "Google" and whose lang starts with `en-US`, otherwise any `en` voice. Rate 1.05. `onStart` fires on the first utterance start after idle. `onIdle` fires when the last queued utterance ends. `stop()` calls `cancel()` and fires `onIdle`. Work around Chrome's known bug where `speechSynthesis` stops after ~15 s: utterances are per sentence, so they stay short.
- [ ] **Step 3:** Sounds: WebAudio sine waves. Beep is 880 Hz for 150 ms; tick is 1320 Hz for 60 ms at lower volume. Both resolve when finished.
- [ ] **Step 4:** VAD: `MicVAD.new` with local asset paths from `chrome.runtime.getURL('/vad/')`.
  - `normal`: positive threshold 0.5, min speech ≈ 100 ms
  - `bargeIn`: 0.85, ≈ 400 ms

  Apply sensitivity in our gate on `onFrameProcessed` probabilities if the library can't change thresholds live.
- [ ] **Step 5:** Wake word: Porcupine Web with `WebVoiceProcessor`. Use `/porcupine/hey-coach_wasm.ppn` if it exists (check with `fetch`); otherwise use the built-in `Computer` keyword with a `console.warn`. Reject if `accessKey` is empty.
- [ ] **Step 6:** Mic permission: `navigator.permissions.query({name:'microphone'})`. If the state is not `granted`, open `permission.html` in a tab and resolve false. The permission page calls `getUserMedia({audio:true})` on a button click and shows the result.
- [ ] **Step 7:** Audio test page with buttons for: VAD log (with a sensitivity toggle), wake-word log, recognizer partial/final log, speak a sample paragraph, beep and tick. Run `npm run build`. Expected: success, and `.output/chrome-mv3` contains `vad/` and `porcupine/` assets. Run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 8:** Commit: `feat: browser voice adapters, permission and audio test pages`.

### Task 8: Side panel UI (layout B) and settings

As in rev 1, with these changes:
- the Orb has an added **thinking** mode (purple `#a855f7`, label `Thinking…`)
- the error banner covers the new `CoachError` values. `wakeWordUnavailable`: "Wake word off: add a Picovoice key in Settings. Use the 🎤 button to talk."
- SettingsView fields: Gemini key, Picovoice key, text model, voice (a dropdown of `speechSynthesis.getVoices()` plus "Auto"), language, follow-up seconds, and "speak replies to typed messages"

Tests: Orb label and color for all 6 modes. SettingsView saves `{ geminiApiKey, followUpWindowMs: 15000 }`, and the key input is a password field. Run `npx vitest run` and `npm run build`. Expected: PASS and success. Commit: `feat: voice-first side panel UI and settings`.

### Task 9: Manual acceptance on facebook.com, with the user

- [ ] **Step 1:** The user loads the unpacked extension, enters the keys, grants the mic, and uses laptop speakers.
- [ ] **Step 2:** Audio test page: the VAD shows no speech in bargeIn mode while the sample paragraph plays through the speakers. The wake word fires.
- [ ] **Step 3:** Spec §7 tests 1–7, adapted: test 7 becomes "a long conversation keeps context". Plus the Review Focus checks. Record the results in `docs/v0.1-acceptance.md`.
- [ ] **Step 4:** Fix failures with superpowers:systematic-debugging, then commit: `docs: v0.1 acceptance results`.
