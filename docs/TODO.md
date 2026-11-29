# LiveCoach TODO

## Product
- [ ] **Users sign in instead of pasting API keys.** Figure out how users log in (e.g. a LiveCoach account) so they never handle API keys. This likely means a small backend that holds the Gemini key and forwards requests.
- [ ] Natural cloud voice (Gemini Live or similar) once there's a backend/billing. v0.1 uses the free offline voice.
- [ ] Next milestone: read the page and point at elements (the original vision).

## Size / performance
- [ ] Extension is ~200 MB unpacked: drop the unused ORT `jsep` WASM Vite emits (21 MB), share one ONNX Runtime between VAD and Kokoro (~15 MB), and ship source maps only in dev.
- [ ] Measure Kokoro sentence latency on slower PCs/Macs; consider WebGPU, or a lighter voice if it's too slow.

## v0.1 polish (deferred from review)
- [ ] The transcript and coach line run ahead of the audio. After a barge-in, history holds sentences the user never heard.
- [ ] A half-sentence fragment is spoken when the reply stream errors.
- [ ] The Mute button icon (🔇) suggests speaker mute; it mutes the mic.
- [ ] The mic permission tab re-opens on every start until granted.
