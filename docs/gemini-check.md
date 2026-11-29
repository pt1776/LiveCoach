# Gemini free-tier check (Task 1 gate) — 2026-11-28

Run with `node --env-file=.env.local scripts/check-gemini.mjs` on the user's free-tier key.

## Result: GATE FAILED — no Gemini Live voice model available on this key

- `models.list` returns **no** models supporting `bidiGenerateContent` (the Live API), and no native-audio or TTS models at all.
- Connecting directly to known Live model names (`gemini-2.5-flash-native-audio-preview-09-2025`, `gemini-2.5-flash-native-audio-latest`) returned **HTTP 404**. `gemini-live-2.5-flash-preview` hung with no response.

## What does work on this key

| Model | Text reply | Latency observed |
|---|---|---|
| `gemini-3.5-flash-lite` | ✅ short, good answer | **~0.5 s** |
| `gemini-3.5-flash` | ✅ | ~45 s (one sample; probably queueing on free tier) |

Replies contain markdown (`**bold**`), so the system prompt or the speech layer must strip it.

## Per the spec

The design says: if the natural-voice Live model isn't available on the free tier, **stop and report back** before switching models or requiring a paid key. Build is paused at Task 1, step 6.

## v0.2 vision check — 2026-11-29 (`scripts/check-gemini-vision.mjs`)

Free key, `gemini-3.5-flash-lite`, 1280×720 PNG fixture (generic shop page), streamed:
- **Images accepted.** The gate passes.
- Pointing accuracy: the returned point was 0–1 units off the true button centre on the 0–1000 scale, in all 3 runs.
- Time to the end of `</say>`: 2.2 / 2.6 / 3.1 s (median 2.55 s), measured with full-size PNG. This is above the ~2 s target, so v0.2 uses the "screenshot only when needed" policy, a downscaled JPEG, and speaks `<say>` sentences as they stream.
