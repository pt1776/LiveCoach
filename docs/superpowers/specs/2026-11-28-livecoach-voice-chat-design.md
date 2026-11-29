# LiveCoach v0.1: Voice + Text Chat Side Panel (Design)

Date: 2026-11-28
Status: Approved. Amended 2026-11-28 (see Amendment 1).

## Amendment 2 (2026-11-28): Offline Vosk wake word, Gemini key only

Picovoice requires an account with manual trial approval. **The user chose** to replace it with **Vosk** (`vosk-browser`, small English model, Apache-2.0), running fully offline with a grammar limited to "hey coach". The goal is the **fewest API keys: the Gemini key is now the only one.**
- Model download: ~40 MB, fetched at build time and verified by SHA-256.
- MV3 workarounds:
  - The library's blob-URL worker is extracted into an extension file.
  - Its single eval-based helper is replaced at build time.
- The "Computer" fallback, the Picovoice key, and the console steps are gone.

## Amendment 1 (2026-11-28): Chrome voice instead of Gemini Live, for now

The Task 1 check (`docs/gemini-check.md`) found that the user's free Gemini key has **no Live/voice models**. Text works, and `gemini-3.5-flash-lite` replies in ~0.5 s. **The user chose** to use Chrome's built-in voice now and add the natural voice (Gemini Live) later. This overrides the Gemini Live parts below:

- **Speech to text:** Chrome's Web Speech API (`SpeechRecognition`). It runs only after the wake word (or "talk now") and only while listening. Nothing is captured for recognition in waiting, paused or muted states.
- **The coach's reply:** Gemini **text** model (`gemini-3.5-flash-lite` by default) through `generateContent` streaming, using the user's free key. The chat history is sent with each call; there is no Live session to reconnect.
- **Text to speech:** Chrome's `speechSynthesis`, spoken sentence by sentence as the reply streams in, with markdown stripped. The user can pick the voice in Settings; the default is the best available English "Google" voice.
- **Interruption** still uses local VAD while the coach speaks. It cancels speech and the reply stream, then starts listening.
- **Unchanged:** wake word "Hey Coach", follow-up window, beep on auto-pause, mute, pause, talk-now, typing and reading, layout B, laptop speakers, single user.
- **Keep the voice layer swappable** (speech in, reply, speech out) so Gemini Live can replace it later without changing the UI or the listening behaviour.
- Removed for now: Gemini Live, session resumption, PCM streaming and pre-roll audio, and the separate text fallback (everything is text now).

## 1. Intent and why

LiveCoach's long-term goal is a Chrome extension that coaches the user through tasks on any website ("How do I sell my car on Facebook?"). It speaks one short, human-sounding step at a time, points at the right element on the page, and answers follow-up questions.

**This first version tests only the conversation.** Before we add page reading and the pointer, we need to know that talking to the coach feels natural:
- replies are short and quick
- the voice sounds human
- you can interrupt it
- follow-ups work
- it doesn't listen in on conversations not meant for it

Users must also be able to **type** and **read** instead of talking, whenever they prefer.

In this version the coach answers from the LLM's general knowledge only. It cannot see the page.

## 2. Goals

1. **Chrome side panel.** A Manifest V3 extension. The panel opens on whatever site the user is on, and the site stays usable on the left.
2. **Voice conversation through Gemini Live** (Google's realtime speech-to-speech API), using the user's own **free-tier Gemini API key**.
3. **Short, human replies.** One step or one answer at a time, usually 1–2 sentences, with no lists or markdown read aloud. The coach asks a clarifying question when the request is ambiguous.
4. **Interruptible.** When the user starts speaking while the coach is talking, playback stops immediately and the coach listens.
5. **Wake word "Hey Coach"**, detected **locally in the browser**. No audio goes to Gemini until the wake word is heard.
6. **Follow-up window.** After each coach reply, the user can keep talking for a configurable window (default 12 s) without saying the wake word again.
7. **Local speech detection** (voice activity detection, or VAD). Only actual speech is sent to Gemini. Silence and background noise stay on the machine.
8. **Auto-pause with a beep.** If nobody speaks for the follow-up window, the panel plays a short beep and returns to waiting for "Hey Coach".
9. **Mute button.** Turns the mic fully off. Typing still works.
10. **Typing and reading.** A text box sends typed messages into the **same conversation**. Everything (spoken and typed, user and coach) appears in one chat history as text. Voice transcripts come from Gemini Live's input and output transcription.
11. **Settings.** Gemini API key (stored in `chrome.storage.local`), model ID, voice, follow-up window length, and a "speak replies to typed messages" toggle (default on).

## 3. Non-goals (not in v0.1)

- Reading the page's content or screenshots
- Pointer, highlighting, or step tracking
- LLMs other than Gemini, and the "pick your LLM" setting (planned next; keep the LLM code behind a small interface so a second provider can be added later)
- User accounts, a backend server, or hiding keys behind our own service
- Publishing to the Chrome Web Store, mobile, other browsers
- Saving chat history between panel sessions (it may persist while the panel is open)

## 4. Anti-goals (failure even if it "works")

- Long, rambling, or list-style spoken answers, or reading markdown symbols aloud
- Noticeable lag. The target is the first audio of the reply within about 1.5 s of the user finishing speaking
- Streaming mic audio to Gemini while idle, before the wake word, or while muted
- The coach talking over the user, or being hard to interrupt
- The API key leaving the user's machine except in calls to Google's API

## 5. Decided

**By the user:**
- First version is plain voice and text chat. No page reading or pointer yet.
- LLM: **Gemini, free tier**, using the user's own API key.
- Voice: **Gemini Live** (natural voice), not the browser's built-in speech.
- Hands-free listening with a **local wake word ("Hey Coach")**, a follow-up window, local speech detection, a mute button, and a **short beep on auto-pause**.
- Users can type and read as well as talk.
- **If the free tier can't support the design:** if a native-audio Gemini Live model is unavailable on the free tier, or its limits are too tight to test with, **stop and report back** before building on a different model or requiring a paid key. Do not silently switch.
- **Must work on laptop speakers** (no headphones assumed). Interrupting the coach must work while its voice plays through the speakers, and the coach must not interrupt itself with its own voice leaking into the mic. Echo handling is in scope:
  - mic with `echoCancellation: true`
  - playback routed so Chrome's echo canceller can hear it as a reference signal
  - if needed, a higher speech-detection threshold while the coach is speaking

  The exact approach is the builder's call, but test 3 must pass on speakers.
- **Single user (the author) for v0.1.** Setup can be rough: manual API key entry in Settings, a manual mic-permission step, and a second key (such as a Picovoice access key) are all acceptable. No polished first-run flow is needed.

**By Claude (the user can override):**
- **Layout B, "Voice-first"** (mockup shown during brainstorming):
  - header with a settings gear
  - a large animated voice orb showing state, with the current coach line in large text underneath
  - Mute and Pause buttons
  - a scrolling chat history below
  - a text input with a mic button at the bottom
- **Listening states**, each with its own orb color or animation:
  - Waiting for wake word (grey): only the local detector runs
  - Listening (green)
  - Coach speaking (blue)
  - Auto-paused (amber, with a beep, then back to grey)
  - Muted (red)
- **Pause button:** stops the coach immediately, closes the listening window, and returns to "waiting for wake word" (grey).
- **Mic button by the text box:** "talk now." It opens a listening window without the wake word, as a click alternative to saying "Hey Coach". It counts as a deliberate start, so it doesn't violate the no-streaming-before-wake-word rule.
- **Listening runs only while the side panel is open.** The mic, wake-word and VAD pipeline lives in the side panel page, so closing the panel turns the mic fully off. The panel is one per window and stays open across tab switches, so the conversation continues.
- **Typed messages with voice replies off:** if the native-audio Live model can't return text-only replies, send those turns through a standard (non-Live) Gemini text call using the same transcript, and add the result to the shared history.
- **Tech stack:** TypeScript, the **WXT** extension framework, React for the panel UI, and Google's official **`@google/genai`** JS SDK for the Live API.
- **Typed messages:** an open Live session receives them as text turns. If no session is open, typing opens one. Replies are spoken unless the "speak replies to typed messages" toggle is off, and they are always shown as text.
- **Conversation continuity:** keep the transcript locally. When a Live session reconnects (after auto-pause, a timeout, or the Live API session limit), the new session must carry on the same conversation. Use Live session resumption if available on the free tier; otherwise seed the new session with the recent transcript.

## 6. Left to the builder

- The exact Gemini Live model ID. Use the current free-tier Live model with native audio; check Google's docs at build time.
- **Wake-word engine.** It must run locally in the browser and recognize "Hey Coach". Candidates are openWakeWord (open source; a custom phrase needs a trained model) and Picovoice Porcupine (custom wake words, but needs a free Picovoice access key). If a custom "Hey Coach" model can't be produced cheaply, a stock wake word is an acceptable temporary stand-in, as long as it's clearly noted.
- **VAD library**, e.g. `@ricky0123/vad-web` (Silero). Also whether to use Live's server-side activity detection or send activity start/end signals yourself.
- **Mic access in an MV3 side panel**, e.g. a one-time permission page opened in a tab, or an offscreen document.
- Audio plumbing: capture and resample to the Live API's input format, play back its output, and stop playback instantly on interruption.
- Wording of the system prompt, within the rules in Goal 3.
- The beep sound (generated with WebAudio is fine), visual styling, and the orb animation.
- How much testing to automate. Audio and wake-word behavior can be checked by hand.

## 7. How we'll know v0.1 works (manual test)

On facebook.com, with the panel open:
1. Say "Hey Coach, how do I sell my car on Facebook?" You get a short spoken first step, it appears as text, and it starts within about 1.5 s.
2. Within the follow-up window, say "I don't see it." The coach answers without needing the wake word.
3. **On laptop speakers**, interrupt the coach mid-sentence. It stops and responds to the new question. Separately, let it finish a long reply without speaking: it must not cut itself off.
4. Stay silent. You hear a beep, the orb turns amber then grey, and speech without "Hey Coach" is ignored.
5. Talk to someone else in the room while it's waiting. Nothing is sent.
6. Mute, type "what about pricing?" The reply appears as text and is spoken, or not, according to the toggle.
7. A session that runs past the Live API time limit reconnects without losing the thread.
