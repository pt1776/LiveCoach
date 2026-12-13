# LiveCoach TODO

## Product
- [ ] **Users sign in instead of pasting API keys.** Figure out how users log in (e.g. a LiveCoach account) so they never handle API keys. This likely means a small backend that holds the Gemini key and forwards requests.
- [ ] **Natural voice (parked 2026-11-29; the coach uses Chrome's voice for now).**
  - Kokoro-82M (q8, ONNX, single-threaded WASM in the extension) took **16–22 s per sentence** on the user's Intel laptop, far too slow.
  - The code is kept: `src/voice/naturalSpeaker.ts`, `kokoro.worker.ts`, `kokoroClient.ts`, `queuedSpeaker.ts` and `scripts/fetch-kokoro.mjs`. It is not wired in and not bundled.
  - Options to try: Kokoro on **WebGPU** (fp16/fp32 model, ~160–330 MB) with a "first sentence over 3 s means fall back to Chrome" safety net; **Piper** (fast on CPU, less natural); or a cloud voice once there's a backend.
- [ ] **v0.2: page awareness for ANY how-to.** Not just UI clicks: writing help (Google Docs), math, coding, any product question.
  - Context: screenshot of the visible tab (first-class: Docs/Sheets/Figma draw in canvas), selected text, page text, clickable-element list.
  - Reply: short spoken line + optional on-screen detail (code, math, draft text, copyable) + optional pointer/highlight target.
  - Privacy: only look at the tab when the user asks; show when the coach is "looking".

- [ ] **Hands-free voice (parked 2026-12-12; the mic is manual for now).** The coach listens only when the user presses the red mic button, one question per press. The "Hey Coach" wake word (Vosk) and voice barge-in (Silero VAD) are no longer used by the panel.
  - The code is kept: `src/voice/voskWake.ts`, `wakePhrase.ts`, `sileroVad.ts`; the audiotest page still uses them.
  - They are still bundled (~60 MB: `vosk/`, `vad/`). Stop bundling them if hands-free stays off.
- [ ] `npm test` fails on every file ("Cannot read properties of undefined (reading 'config')"), on a clean tree too. Tests pass with a plain vitest config, so it looks like `WxtVitest()` and vitest 5.1.2 don't get along.

## Size / performance
- [ ] Extension is ~200 MB unpacked: drop the unused ORT `jsep` WASM Vite emits (21 MB), share one ONNX Runtime between VAD and Kokoro (~15 MB), and ship source maps only in dev.
- [ ] Measure Kokoro sentence latency on slower PCs/Macs; consider WebGPU, or a lighter voice if it's too slow.

## v0.2 follow-ups
- [ ] Elements clipped inside a scrollable sidebar that is itself on screen count as "on screen", so the pointer won't scroll that sidebar to them. Detect container clipping (e.g. elementFromPoint, or intersect with scroll parents).

## v0.1 polish (deferred from review)
- [ ] The transcript and coach line run ahead of the audio. After a barge-in, history holds sentences the user never heard.
- [ ] A half-sentence fragment is spoken when the reply stream errors.
- [ ] The mic permission tab re-opens on every start until granted.
