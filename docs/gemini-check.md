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
