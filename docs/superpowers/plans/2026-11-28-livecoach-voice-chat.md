# LiveCoach v0.1 Voice + Text Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chrome MV3 side-panel extension where the user talks to a Gemini Live coach after saying "Hey Coach", or types to it. All turns show in one chat history. The coach replies in a short natural voice that can be interrupted, and auto-pauses with a beep.

**Architecture:**
- Everything runs in the side panel page. There is no backend.
- A pure **listening state machine** decides what happens, and a **CoachController** carries out its effects against injected audio/LLM adapters. The controller is unit-tested with fakes.
- The real adapters handle:
  - mic capture: AudioWorklet producing 16 kHz PCM, with a pre-roll ring buffer
  - Silero VAD (`@ricky0123/vad-web`)
  - Porcupine wake word
  - a 24 kHz playback queue routed through an `<audio>` element, so Chrome's echo canceller sees it
  - a Gemini Live session (`@google/genai`)
- React renders the layout-B UI from controller state and the transcript.

**Tech Stack:** TypeScript, WXT (MV3), React 18, Vitest (with WXT's `WxtVitest` plugin and its fake browser), `@google/genai`, `@ricky0123/vad-web`, `@picovoice/porcupine-web` + `@picovoice/web-voice-processor`. Node 22 / npm are installed on the dev machine.

**Spec:** `docs/superpowers/specs/2026-11-28-livecoach-voice-chat-design.md`

## Global Constraints

- Chrome Manifest V3 extension. The UI is the **side panel**, one per window, and opens on the toolbar icon click (`openPanelOnActionClick: true`).
- LLM: **Gemini only**, through the user's own free-tier API key stored in `chrome.storage.local`. The key is sent nowhere except Google's API.
- **If no native-audio Gemini Live model works on the free tier, or its limits are too tight to test, STOP and report to the user. Do not switch models silently** (Task 1 gate).
- Mic audio is sent to Gemini **only** in modes `listening`/`coachSpeaking` while local VAD says the user is speaking (plus the pre-roll for that utterance). Nothing is sent in `waitingWake`, `autoPaused` or `muted`.
- Default follow-up window: **12 000 ms**, configurable.
- Latency target: first reply audio within **~1.5 s** of the user finishing speaking.
- Replies: 1–2 sentences, one step at a time, no lists or markdown, and a clarifying question when the request is ambiguous.
- Must work on **laptop speakers**: barge-in works, and the coach must not interrupt itself.
- MV3 forbids remote code: all WASM/ONNX/model files are bundled under `public/`. The CSP includes `'wasm-unsafe-eval'`.
- Live audio formats: input 16-bit PCM mono **16 kHz** (`audio/pcm;rate=16000`), output 16-bit PCM mono **24 kHz**.
- Only the author uses v0.1: manual key entry and a manual mic-permission step are fine.
- Keep LLM access behind `VoiceProvider`/`TextProvider` interfaces (Task 6) so a second provider can be added later.

## Review Focus

1. **Coach voice leaking into the laptop mic** triggers VAD and the coach "interrupts itself". Expected: no self-interruption. Covered by the barge-in sensitivity effect test (Task 8) and manual test 3 (Task 10).
2. **First syllables cut off** because VAD fires ~100–300 ms after speech starts. Expected: the start of the user's words reaches Gemini. Covered by the pre-roll test in Task 8.
3. **Live session drops mid-conversation** (time limit, `goAway`, network). Expected: it reconnects and continues the same thread. Covered by the reconnect test in Task 8.
4. **Missing or invalid API key, or mic permission not granted.** Expected: a clear message in the panel pointing to Settings or the permission page, with no crash or silent failure. Covered by the error-state test in Task 8 and a manual check in Task 10.
5. **Typed message while muted or waiting for the wake word.** Expected: the reply appears as text, is spoken according to the toggle, and the mic stays off if muted. Covered by the typed-message tests in Task 8.

---

### Task 1: Scaffold the project, and gate on Gemini free-tier support

**Files:**
- Create: WXT React-TS project at repo root (`package.json`, `wxt.config.ts`, `tsconfig.json`, `vitest.config.ts`), `.gitignore` (include `node_modules`, `.output`, `.wxt`, `.superpowers/`, `.env*`)
- Create: `entrypoints/background.ts`, `entrypoints/sidepanel/index.html`, `entrypoints/sidepanel/main.tsx`
- Create: `scripts/check-gemini.mjs`
- Create: `docs/gemini-check.md` (the result)

**Interfaces:**
- Produces: the verified Live model ID, text model ID, and whether the Live model accepts `responseModalities: [TEXT]`. These are recorded in `docs/gemini-check.md` and used as `DEFAULT_SETTINGS` in Task 2.

- [ ] **Step 1:** `git init`. Scaffold with `npx wxt@latest init . --template react` (npm), then `npm i @google/genai` and `npm i -D vitest`.
- [ ] **Step 2:** In `wxt.config.ts`, set:
  - manifest `permissions: ['sidePanel', 'storage']`
  - `side_panel.default_path` pointing to the sidepanel entry (WXT generates it from `entrypoints/sidepanel`)
  - `content_security_policy.extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"`
  - `action: {}`

  In `background.ts`, call `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`.
- [ ] **Step 3:** Run `npm run build`. Load `.output/chrome-mv3` unpacked in Chrome, then click the toolbar icon. Expected: the side panel opens and shows a placeholder "LiveCoach". Run `npx vitest run`. Expected: it exits 0 (no tests yet, so pass `--passWithNoTests`).
- [ ] **Step 4:** Write `scripts/check-gemini.mjs`. It reads `GEMINI_API_KEY` from the environment and:
  - (a) lists models and prints those whose supported methods include `bidiGenerateContent`
  - (b) connects with `ai.live.connect` to the newest native-audio Live model, using `responseModalities: [Modality.AUDIO]`, `outputAudioTranscription: {}`, `inputAudioTranscription: {}`; sends the text turn "Say hello in one short sentence"; and reports bytes of audio received, the output transcript, and time to first audio
  - (c) retries (b) with `responseModalities: [Modality.TEXT]` and reports success or the error
  - (d) calls `ai.models.generateContent` on the current free-tier Flash text model with "Say hi" and reports the result
- [ ] **Step 5:** Ask the user for their Gemini API key. Run `GEMINI_API_KEY=... node scripts/check-gemini.mjs`. **Never write the key to a file or commit it.** Record the results in `docs/gemini-check.md`.
- [ ] **Step 6: GATE.** If (b) fails on the free key, or the reported free-tier Live limits make a ~30-minute test session impossible, **stop and report to the user**. Otherwise continue.
- [ ] **Step 7:** Commit: `chore: scaffold WXT side panel and verify Gemini Live free tier`.

### Task 2: Settings and system prompt

**Files:**
- Create: `src/core/settings.ts`, `src/core/systemPrompt.ts`
- Test: `src/core/settings.test.ts`, `src/core/systemPrompt.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface Settings {
    geminiApiKey: string; picovoiceAccessKey: string;
    liveModel: string; textModel: string; voiceName: string;
    followUpWindowMs: number; speakTypedReplies: boolean;
  }
  export const DEFAULT_SETTINGS: Settings; // keys '', models from docs/gemini-check.md, voiceName 'Puck', followUpWindowMs 12000, speakTypedReplies true
  export function loadSettings(): Promise<Settings>;            // merges stored values over defaults
  export function saveSettings(patch: Partial<Settings>): Promise<Settings>;
  export function buildSystemPrompt(): string;
  ```

- [ ] **Step 1: Write the failing tests**
  - `loadSettings returns defaults when storage empty`: expect `followUpWindowMs === 12000` and `speakTypedReplies === true`.
  - `saveSettings persists and merges`: save `{geminiApiKey:'k'}`, then load. Expect `'k'` and the other defaults intact.
  - `buildSystemPrompt states the rules`: the prompt contains "one step at a time", "1–2 sentences" or "one or two sentences", "no lists" and "clarifying question", and contains no `*`, `#` or `-` bullets.

  Use WXT's `fakeBrowser` (reset in `beforeEach`).
- [ ] **Step 2:** Run `npx vitest run src/core`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement with `browser.storage.local` under the key `'settings'`. The prompt describes LiveCoach as a friendly voice coach helping someone do a task on a website, speaking aloud, and states the rules from the Global Constraints. It explicitly says the coach cannot see the page yet, so it should describe where things usually are and ask the user what they see.
- [ ] **Step 4:** Run `npx vitest run src/core`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: settings storage and coach system prompt`.

### Task 3: Transcript store

**Files:**
- Create: `src/core/transcript.ts`
- Test: `src/core/transcript.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Role = 'user' | 'coach'; export type Source = 'voice' | 'text';
  export interface Entry { id: string; role: Role; source: Source; text: string; final: boolean }
  export interface HistoryTurn { role: 'user' | 'model'; text: string }
  export class Transcript {
    entries(): readonly Entry[];
    appendPartial(role: Role, source: Source, chunk: string): void; // extends the open (non-final) entry of that role, or opens one
    finalize(role: Role): void;                                     // closes the open entry of that role, if any
    addFinal(role: Role, source: Source, text: string): void;
    toHistory(maxEntries?: number): HistoryTurn[];                  // default 20, final non-empty entries only, coach→'model'
    subscribe(fn: () => void): () => void;
  }
  ```

- [ ] **Step 1: Write the failing tests**
  - `partials accumulate`: `appendPartial('coach','voice','Click ')` then `'Marketplace.'` gives 1 entry, text `'Click Marketplace.'`, `final === false`.
  - `finalize then partial opens new entry`: gives 2 entries.
  - `interleaved roles keep separate open entries`.
  - `toHistory maps roles and limits`: 25 finals give 20 items, the last item is the newest, and `role` is `'model'` for coach.
  - `subscribe notifies on change, unsubscribe stops`.
- [ ] **Step 2:** Run `npx vitest run src/core/transcript.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Use `crypto.randomUUID()` for IDs.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: transcript store`.

### Task 4: Listening state machine

**Files:**
- Create: `src/core/listeningMachine.ts`
- Test: `src/core/listeningMachine.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type Mode = 'waitingWake' | 'listening' | 'coachSpeaking' | 'autoPaused' | 'muted';
  export interface MachineState { mode: Mode; userSpeaking: boolean }
  export const INITIAL: MachineState; // { mode: 'waitingWake', userSpeaking: false }
  export type ListenEvent =
    | { type: 'WAKE' } | { type: 'TALK_NOW' } | { type: 'SPEECH_START' } | { type: 'SPEECH_END' }
    | { type: 'COACH_AUDIO_START' } | { type: 'COACH_TURN_DONE' } | { type: 'FOLLOWUP_TIMEOUT' }
    | { type: 'BEEP_DONE' } | { type: 'PAUSE' } | { type: 'MUTE' } | { type: 'UNMUTE' };
  export type Effect =
    | 'openSession' | 'closeSession' | 'startFollowUpTimer' | 'clearFollowUpTimer'
    | 'sendActivityStart' | 'sendActivityEnd' | 'stopPlayback' | 'playBeep'
    | 'micOn' | 'micOff' | 'vadNormal' | 'vadBargeIn';
  export function transition(s: MachineState, e: ListenEvent): { state: MachineState; effects: Effect[] };
  export function shouldStreamAudio(s: MachineState): boolean; // userSpeaking && (mode==='listening'||mode==='coachSpeaking')
  ```

- [ ] **Step 1: Write the failing tests.** One test per row of this table. Any (state, event) pair not listed returns the same state with `[]`. Effects are compared in order.

  | From mode | Event | To mode / userSpeaking | Effects |
  |---|---|---|---|
  | waitingWake | WAKE or TALK_NOW | listening / false | openSession, startFollowUpTimer |
  | waitingWake | SPEECH_START | waitingWake (unchanged) | — |
  | waitingWake | COACH_AUDIO_START | coachSpeaking | vadBargeIn |
  | listening | SPEECH_START | listening / true | clearFollowUpTimer, sendActivityStart |
  | listening | SPEECH_END (when userSpeaking) | listening / false | sendActivityEnd, startFollowUpTimer |
  | listening | COACH_AUDIO_START | coachSpeaking | clearFollowUpTimer, vadBargeIn |
  | listening | FOLLOWUP_TIMEOUT (userSpeaking false) | autoPaused | closeSession, playBeep |
  | listening | FOLLOWUP_TIMEOUT (userSpeaking true) | unchanged | — |
  | coachSpeaking | SPEECH_START | listening / true | stopPlayback, vadNormal, sendActivityStart |
  | coachSpeaking | COACH_TURN_DONE | listening / false | vadNormal, startFollowUpTimer |
  | autoPaused | BEEP_DONE | waitingWake | — |
  | any except muted | PAUSE | waitingWake / false | stopPlayback, clearFollowUpTimer, vadNormal, closeSession |
  | any except muted | MUTE | muted / false | micOff, clearFollowUpTimer, vadNormal |
  | muted | UNMUTE | waitingWake | micOn |
  | muted | anything else | muted (unchanged) | — |

  Also test `shouldStreamAudio` for each mode with `userSpeaking` true and false.
- [ ] **Step 2:** Run `npx vitest run src/core/listeningMachine.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement as a pure switch.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: listening state machine`.

### Task 5: PCM utilities and pre-roll ring buffer

**Files:**
- Create: `src/audio/pcm.ts`, `src/audio/ringBuffer.ts`
- Test: `src/audio/pcm.test.ts`, `src/audio/ringBuffer.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array; // averaging; returns input when rates equal
  export function floatTo16BitPCM(input: Float32Array): Int16Array;  // clamps to [-1,1]; 1 → 32767, -1 → -32768
  export function int16ToBase64(pcm: Int16Array): string;            // little-endian bytes
  export function base64PcmToFloat32(b64: string): Float32Array;     // inverse, /32768
  export class FrameRingBuffer { constructor(maxMs: number, sampleRate: number); push(f: Int16Array): void; drain(): Int16Array[]; clear(): void }
  ```

- [ ] **Step 1: Write the failing tests**
  - `downsample 48k→16k length`: 4800 samples give 1600.
  - `floatTo16BitPCM clamps`: `[2, -2, 0.5]` gives `[32767, -32768, 16384]` (±1).
  - `base64 round trip`: random Int16Array → base64 → float → back within 1 LSB.
  - `ring buffer keeps only last maxMs`: `new FrameRingBuffer(500, 16000)`. Push 10 frames of 160 ms (2560 samples). `drain()` totals ≤ 8000 + one frame of samples, contains the newest frame, and is empty after draining.
- [ ] **Step 2:** Run `npx vitest run src/audio`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run src/audio`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: pcm conversion and pre-roll ring buffer`.

### Task 6: Gemini providers (Live voice and text fallback)

**Files:**
- Create: `src/llm/types.ts`, `src/llm/geminiLive.ts`, `src/llm/geminiText.ts`
- Test: `src/llm/geminiLive.test.ts`

**Interfaces:**
- Consumes: `Settings` (Task 2), `HistoryTurn` (Task 3), `int16ToBase64`/`base64PcmToFloat32` (Task 5).
- Produces:
  ```ts
  // types.ts
  export interface VoiceSessionEvents {
    onAudio(chunk: Float32Array): void; onInputTranscript(text: string): void; onOutputTranscript(text: string): void;
    onTurnComplete(): void; onInterrupted(): void; onClosed(reason: 'requested' | 'goAway' | 'error' | 'remote'): void;
    onError(err: Error): void;
  }
  export interface VoiceSession { sendAudio(pcm16k: Int16Array): void; activityStart(): void; activityEnd(): void; sendText(text: string): void; close(): void }
  export interface VoiceProvider { connect(o: { systemPrompt: string; history: HistoryTurn[]; events: VoiceSessionEvents }): Promise<VoiceSession> }
  export interface TextProvider { reply(o: { systemPrompt: string; history: HistoryTurn[]; userText: string }): Promise<string> }
  // geminiLive.ts
  export type MappedEvent =
    | { kind: 'audio'; b64: string } | { kind: 'inputText'; text: string } | { kind: 'outputText'; text: string }
    | { kind: 'turnComplete' } | { kind: 'interrupted' } | { kind: 'resumeHandle'; handle: string } | { kind: 'goAway' };
  export function mapServerMessage(msg: unknown): MappedEvent[];
  export class GeminiLiveProvider implements VoiceProvider { constructor(settings: Settings) }
  // geminiText.ts
  export class GeminiTextProvider implements TextProvider { constructor(settings: Settings) }
  ```

- [ ] **Step 1: Write the failing tests** for `mapServerMessage`, using message shapes from the current `@google/genai` `LiveServerMessage` type:
  - `serverContent.modelTurn.parts[].inlineData.data` gives `audio` events, in order
  - `serverContent.inputTranscription.text` gives `inputText`
  - `serverContent.outputTranscription.text` gives `outputText`
  - `serverContent.turnComplete` gives `turnComplete`
  - `serverContent.interrupted` gives `interrupted`
  - `sessionResumptionUpdate.newHandle` (when `resumable`) gives `resumeHandle`
  - `goAway` gives `goAway`
  - a message with several fields produces all of them in the order above
  - `{}` gives `[]`
- [ ] **Step 2:** Run `npx vitest run src/llm`. Expected: FAIL.
- [ ] **Step 3:** Implement `GeminiLiveProvider.connect` with `new GoogleGenAI({ apiKey }).live.connect`:
  - `model: settings.liveModel`
  - `responseModalities: [AUDIO]`
  - `systemInstruction`
  - `speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName`
  - `inputAudioTranscription: {}` and `outputAudioTranscription: {}`
  - `realtimeInputConfig.automaticActivityDetection.disabled: true` (we send `activityStart`/`activityEnd` from local VAD)
  - `sessionResumption: { handle: lastHandle }`
  - `contextWindowCompression: { slidingWindow: {} }`

  Keep `lastHandle` on the provider instance. If there is no handle and `history` is non-empty, send the history after `onopen` as one `sendClientContent({ turns, turnComplete: false })`. `sendAudio` → `sendRealtimeInput({ audio: { data, mimeType: 'audio/pcm;rate=16000' } })`. `sendText` → `sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true })`. Report `onClosed('requested')` only after `close()`. Verify field names against the installed SDK's types.

  `GeminiTextProvider.reply` calls `models.generateContent` with `settings.textModel`, `systemInstruction` and the history plus the user turn.
- [ ] **Step 4:** Run `npx vitest run src/llm`. Expected: PASS. Run `npx tsc --noEmit`. Expected: no errors.
- [ ] **Step 5:** Commit: `feat: gemini live and text providers`.

### Task 7: Browser audio adapters and mic permission page

Hardware-bound and verified manually. Each adapter is thin. Logic lives in Tasks 4, 5 and 8.

**Files:**
- Create: `src/audio/mic.ts`, `public/worklets/capture-processor.js`, `src/audio/player.ts`, `src/audio/beep.ts`, `src/audio/vad.ts`, `src/audio/wakeWord.ts`
- Create: `entrypoints/permission/index.html`, `entrypoints/permission/main.ts`
- Create: `entrypoints/audiotest/index.html`, `entrypoints/audiotest/main.ts` (a dev harness page, which stays in the repo)
- Add to `public/`: vad-web + onnxruntime-web WASM and the Silero model (`public/vad/`), Porcupine params and keyword file (`public/porcupine/`)

**Interfaces:**
- Consumes: `downsample`, `floatTo16BitPCM` (Task 5).
- Produces (these are the shapes Task 8 injects):
  ```ts
  export interface Mic { start(): Promise<MediaStream>; stop(): void; onFrame(cb: (pcm16k: Int16Array) => void): void } // getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})
  export interface Player { enqueue(chunk24k: Float32Array): void; stop(): void; onDrained(cb: () => void): void; readonly playing: boolean }
  export type PlayBeep = () => Promise<void>;          // 880 Hz sine, 150 ms, gentle envelope, resolves when done
  export interface Vad { start(stream: MediaStream, cb: { onSpeechStart(): void; onSpeechEnd(): void }): Promise<void>; setSensitivity(m: 'normal' | 'bargeIn'): void; stop(): void }
  export interface WakeWord { start(onWake: () => void): Promise<void>; stop(): void }
  export function createMic(): Mic; export function createPlayer(): Player; export const playBeep: PlayBeep;
  export function createVad(): Vad; export function createWakeWord(accessKey: string): WakeWord;
  ```

- [ ] **Step 1:** Mic: an AudioWorklet posts Float32 frames, and the main thread downsamples to 16 kHz with `floatTo16BitPCM` in ~100 ms frames. Permission page: a button that calls `getUserMedia({audio:true})`, then shows "Microphone allowed. You can close this tab." When the side panel's `getUserMedia` throws `NotAllowedError`, it opens `chrome.runtime.getURL('/permission.html')` in a tab.
- [ ] **Step 2:** Player: `AudioContext({ sampleRate: 24000 })`. Schedule buffers back to back. Output through a `MediaStreamAudioDestinationNode` to a hidden `HTMLAudioElement` (so it serves as the echo-cancellation reference). `stop()` cancels all scheduled sources immediately. `onDrained` fires when the queue empties after playing.
- [ ] **Step 3:** VAD: use `MicVAD` with the shared stream (the stream option in the installed version) and local asset paths from `chrome.runtime.getURL('/vad/')`. Thresholds:
  - `normal`: positive 0.5, min speech ≈ 100 ms
  - `bargeIn`: positive 0.85, min speech ≈ 300 ms

  If the library can't change thresholds live, apply the stricter threshold in our `onSpeechStart` gate using the frame probabilities.
- [ ] **Step 4:** Wake word: Porcupine Web with `WebVoiceProcessor`. The keyword is `public/porcupine/hey-coach_wasm.ppn`. Ask the user to create "Hey Coach" for platform Web on console.picovoice.ai and drop the file in. If the file is missing, fall back to the built-in `Computer` keyword and log `console.warn('Wake word "Hey Coach" model missing; using "Computer"')`. Also show that note in the Settings view (Task 9).
- [ ] **Step 5:** Audio test page `audiotest.html` has buttons for: mic level meter, VAD speech start/end log, wake-word log, play beep, and play a 3 s 24 kHz test tone through Player with a Stop button. Run `npm run build`, load it, and open `chrome-extension://<id>/audiotest.html`. **Manual check:** each control behaves. While the test tone plays on **laptop speakers** at normal volume, the VAD log shows no speech start in `bargeIn` sensitivity.
- [ ] **Step 6:** If the speaker check fails, try the documented loopback fallback: route Player output through an `RTCPeerConnection` loopback into the `<audio>` element. Re-check, and record which approach worked in `docs/gemini-check.md`.
- [ ] **Step 7:** Commit: `feat: browser audio adapters, mic permission page, audio test harness`.

### Task 8: CoachController

**Files:**
- Create: `src/controller/coachController.ts`
- Test: `src/controller/coachController.test.ts` (fakes for every dependency; fake timers)

**Interfaces:**
- Consumes: Tasks 2–7 exactly as declared.
- Produces:
  ```ts
  export interface CoachDeps {
    settings: Settings; transcript: Transcript; voice: VoiceProvider; text: TextProvider;
    mic: Mic; vad: Vad; wake: WakeWord; player: Player; beep: PlayBeep;
  }
  export type CoachError = 'missingApiKey' | 'micDenied' | 'sessionFailed' | null;
  export interface CoachView { mode: Mode; currentCoachLine: string; error: CoachError }
  export class CoachController {
    constructor(deps: CoachDeps);
    start(): Promise<void>;             // mic, vad, wake; mode waitingWake
    dispatch(e: ListenEvent): void;     // runs transition(), then executes effects
    talkNow(): void; pause(): void; toggleMute(): void;
    sendTyped(text: string): Promise<void>;
    subscribe(fn: (v: CoachView) => void): () => void;
    dispose(): void;
  }
  ```

  **Wiring:**
  - Wake → `WAKE`. VAD start/end → `SPEECH_START`/`SPEECH_END`.
  - Every mic frame goes into a `FrameRingBuffer(500, 16000)`. If `shouldStreamAudio`, it goes to `session.sendAudio`.
  - On the `sendActivityStart` effect: call `activityStart()`, then send `ring.drain()` frames first.
  - First `onAudio` of a turn → `COACH_AUDIO_START`, and `player.enqueue`.
  - `onTurnComplete` plus `player.onDrained` → `COACH_TURN_DONE`.
  - `onInterrupted` → `player.stop()`.
  - Transcripts:
    - `onInputTranscript` → `appendPartial('user','voice')`
    - `onOutputTranscript` → `appendPartial('coach','voice')` and update `currentCoachLine`
    - finalize both on turn complete
  - `openSession`: if `settings.geminiApiKey` is empty, set the error to `missingApiKey` and return to `waitingWake`. Otherwise `voice.connect({ systemPrompt: buildSystemPrompt(), history: transcript.toHistory(), events })`.
  - `onClosed('goAway' | 'remote' | 'error')` while mode is `listening`/`coachSpeaking` → reconnect once with the same call. If that fails, the error is `sessionFailed` and the mode is `waitingWake`.
  - `playBeep` effect → `beep().then(() => dispatch(BEEP_DONE))`.
  - `startFollowUpTimer` → `setTimeout(() => dispatch(FOLLOWUP_TIMEOUT), settings.followUpWindowMs)`.

- [ ] **Step 1: Write the failing tests**
  - `no audio sent while waitingWake`: emit mic frames and VAD speech. `session.sendAudio` is never called and no session is opened.
  - `wake opens session and streams only during speech`: WAKE, then frames (none sent), then SPEECH_START (frames sent), then SPEECH_END (stops).
  - `pre-roll flushed on speech start`: push 3 frames before SPEECH_START. Those 3 frames are sent right after `activityStart`, in order, before any new frame.
  - `barge-in`: during coachSpeaking, SPEECH_START → `player.stop` is called and `vad.setSensitivity` is called with `'normal'`. On COACH_AUDIO_START, `setSensitivity('bargeIn')` is called.
  - `follow-up timeout beeps and returns to waitingWake`: after COACH_TURN_DONE, advance 12 000 ms. `beep` is called, the session is closed, and the mode is `waitingWake` after the beep resolves.
  - `speech resets follow-up timer`: SPEECH_START at 11 s, so no timeout at 12 s.
  - `reconnect on goAway keeps history`: a transcript with 2 finals, then `onClosed('goAway')` while listening. `voice.connect` is called a second time with `history.length === 2`.
  - `missing api key`: empty key, then WAKE. `error === 'missingApiKey'`, the mode is `waitingWake`, and `connect` is not called.
  - `mic denied`: `mic.start` rejects with `NotAllowedError`, so `error === 'micDenied'`.
  - `typed message, speak on`: `sendTyped('what about pricing?')` with no session. The session opens, `sendText` is called, and the transcript gains a user entry with `source 'text'`.
  - `typed message, speak off`: `speakTypedReplies false`. `text.reply` is called, its result is added as a final coach entry, and `voice.connect` is not called.
  - `typed while muted`: speak on. Text is sent and the reply audio plays, but `mic.start` is not called again and the mode stays `muted`.
  - `pause`: during coachSpeaking, `pause()` → `player.stop`, session closed, mode `waitingWake`.
- [ ] **Step 2:** Run `npx vitest run src/controller`. Expected: FAIL.
- [ ] **Step 3:** Implement per the wiring above.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all suites PASS.
- [ ] **Step 5:** Commit: `feat: coach controller wiring state machine to audio and gemini`.

### Task 9: Side panel UI (layout B) and settings

**Files:**
- Create: `entrypoints/sidepanel/App.tsx`, `src/ui/Orb.tsx`, `src/ui/ChatHistory.tsx`, `src/ui/Composer.tsx`, `src/ui/Controls.tsx`, `src/ui/SettingsView.tsx`, `src/ui/useCoach.ts`, `src/ui/styles.css`
- Test: `src/ui/Orb.test.tsx`, `src/ui/SettingsView.test.tsx` (`@testing-library/react`, jsdom)

**Interfaces:**
- Consumes: `CoachController`, `CoachView`, `Transcript`, `Settings`, `loadSettings`/`saveSettings`, the factories from Task 7.
- Produces: `useCoach(): { view: CoachView; entries: readonly Entry[]; controller: CoachController | null }`. It builds the real deps from settings and disposes on unmount.

**Layout (top to bottom):**
- header "LiveCoach" with a gear icon (toggles SettingsView)
- Orb
- the current coach line in large text
- Mute and Pause buttons
- scrolling ChatHistory: user bubbles on the right, coach bubbles on the left, a small 🎤/⌨ marker for the source, auto-scroll to the newest
- Composer: text box (Enter sends) and a 🎤 "talk now" button

**Orb colors and labels:**

| Mode | Color | Label |
|---|---|---|
| waitingWake | grey `#9ca3af` | `Say "Hey Coach"` |
| listening | green `#22c55e` | `Listening…` |
| coachSpeaking | blue `#3b82f6`, pulsing | `Speaking…` |
| autoPaused | amber `#f59e0b` | `Paused` |
| muted | red `#ef4444` | `Muted` |

**Error banners:**
- `missingApiKey`: "Add your Gemini API key in Settings."
- `micDenied`: "Allow microphone access" (opens the permission page)
- `sessionFailed`: "Couldn't reach Gemini. Try again."

- [ ] **Step 1: Write the failing tests**
  - `Orb shows label and color per mode`: all 5 modes.
  - `SettingsView saves key and follow-up seconds`: type a key, set 15 s, click Save. `saveSettings` is called with `{ geminiApiKey, followUpWindowMs: 15000 }`. The key input is `type="password"`.
- [ ] **Step 2:** Run `npx vitest run src/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement. SettingsView fields: Gemini API key, Picovoice access key, Live model, text model, voice name, follow-up window (seconds), and a "speak replies to typed messages" checkbox, plus the wake-word fallback note from Task 7.
- [ ] **Step 4:** Run `npx vitest run`. Expected: PASS. Run `npm run build`. Expected: success.
- [ ] **Step 5:** Commit: `feat: voice-first side panel UI and settings`.

### Task 10: Manual acceptance on facebook.com

**Files:**
- Create: `docs/v0.1-acceptance.md` (results)

- [ ] **Step 1:** Build, load unpacked, enter both keys in Settings, and grant the mic. Use **laptop speakers**.
- [ ] **Step 2:** Run spec §7 tests 1–7 on facebook.com, plus a Review Focus check: remove the API key and confirm the banner appears. Record pass/fail and the observed time to first audio for test 1 in `docs/v0.1-acceptance.md`.
- [ ] **Step 3:** For any failure, use superpowers:systematic-debugging, fix it, and re-run the failed test.
- [ ] **Step 4:** Commit: `docs: v0.1 acceptance results`.
