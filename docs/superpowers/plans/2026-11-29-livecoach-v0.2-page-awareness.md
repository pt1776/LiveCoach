# LiveCoach v0.2 Page Awareness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The coach sees the active tab (screenshot + page context), resolves "this/here" from the mouse, selection or focused field, and answers in three ways: spoken plus chat; formatted chat for math and code; filling the field with ask-once consent. It points with a hand and a short caption, and auto-advances UI tasks.

**Architecture:**
- A **content script** on every page (`entrypoints/content.ts`) owns four things:
  - context collection
  - the hand overlay (shadow root, `pointer-events:none`)
  - step watching
  - text insertion
- The **side panel** talks to it through a typed message protocol (`src/page/protocol.ts`) via a `TabBridge`, which also captures and downscales screenshots.
- Gemini replies in a **tagged streaming format** (`<say>` first, then `<show>`/`<target>`/`<fill>`/`<kind>`/`<done/>`). A streaming parser speaks `<say>` sentences as they arrive and hands the rest to the controller when the stream ends.
- The v0.1 voice pipeline and state machine are unchanged. The controller's `askCoach` grows a context step and a post-reply step.

**Tech Stack:** v0.1 stack (WXT 0.21, React 19, TypeScript, Vitest + jsdom, `@google/genai`) plus `react-markdown`, `remark-math`, `rehype-katex`, `katex` (math rendering, bundled; no raw HTML, so model output can't inject markup).

**Spec:** `docs/superpowers/specs/2026-11-29-livecoach-v0.2-page-awareness-design.md`

## Global Constraints

- **Reply rules (verbatim from spec):**
  - Plain English is spoken and written in the chat.
  - Math, formulas and code are written in the chat only. The spoken part is "Here's how I'd write the next line" plus one or two lines on why.
  - Field text: ask "Want me to put that in?" the first time. After one "yes", fill automatically for the session. Each fill offers Undo.
- **Fields that already have text:**
  - writing: insert at the cursor, never deleting
  - already-filled form fields: ask before replacing, even in auto mode
- **Insertion that can't be done directly** (Google Docs/Sheets, Monaco, CodeMirror): copy to the clipboard and say "press Ctrl+V" (⌘V on Mac, detected with `navigator.platform`/`userAgentData`).
- **Pointer:** a hand (👈, bobbing) plus a caption of at most **3 words**, with **no outline**. It never blocks clicks (`pointer-events:none`), never changes page layout, and lives in a shadow root.
- **Auto-advance:** only for `kind: ui` replies. Content help only answers when asked.
- **Never click or navigate for the user.** Top frame only, active tab only.
- **Latency:** first audio within ~**2 s** with a screenshot. Screenshot JPEG, at most **1280 px** wide.
- **Screenshot only when needed:**
  - pointing or deictic questions ("this", "here", "that", "line")
  - selected text
  - canvas-heavy pages
  - fewer than 5 interactive elements
  - UI tasks ("how do I", "where", "click")

  Otherwise send text context only.
- **Gate:** if no free model accepts images, STOP and report (Task 1). Never silently switch to `gemini-3.5-flash` (~45 s).
- **No new keys or accounts.** Privacy controls are deferred.
- **Model output** is rendered only through react-markdown (no `dangerouslySetInnerHTML`, no raw HTML).

## Review Focus

1. **Wrong field:** focus moves between the question and the fill. Expected: fill only the field that was focused when the question was asked (tracked by an element id), and ask again if it's gone. Test in Task 9.
2. **Auto-advance loop:** the page keeps mutating (feeds, ads), so `STEP_DONE` fires repeatedly. Expected: at most one auto-advance per pointed step, never while the user or coach is speaking, and it stops after `done` or 8 auto steps. Tests in Tasks 6 and 9.
3. **Malformed or partial tags** from the model (a missing `</say>`, plain text with no tags). Expected: everything is treated as `<say>`, nothing crashes, and no tag text is spoken. Test in Task 2.
4. **The content script is missing** (a chrome:// page, the Web Store, a page loaded before install). Expected: the coach still answers from the screenshot (or text only), and the banner says pointing isn't available on this page. Test in Task 9.
5. **Clipboard denied or insertion fails.** Expected: the text stays in the chat with Copy, and the spoken line says so. Test in Task 9.

---

### Task 1: Gate — free-key vision and latency check

**Files:** Create `scripts/check-gemini-vision.mjs`, then append to `docs/gemini-check.md`.

- [ ] **Step 1:** The script does the following:
  - reads `GEMINI_API_KEY` from `.env.local` (`node --env-file=.env.local`)
  - sends `gemini-3.5-flash-lite` the fixture `scripts/fixtures/screen.jpg`: a 1280×720 screenshot of a generic page with "Marketplace" and "Create new listing" buttons, made once by rendering `scripts/fixtures/screen.html` with headless Chrome (`chrome --headless --screenshot`)
  - sends the prompt "Which button creates a listing? Reply `<say>…</say><target>point:x,y|Click here</target>` with x,y normalized 0–1000"
  - streams the reply and prints time to the first `</say>`, the total time and the reply
  - repeats 3 times and reports the median
- [ ] **Step 2:** Run it. **GATE:** if the image is rejected, STOP and report to the user. If the median time to `</say>` is over 2.5 s, record it, and continue with the "screenshot only when needed" policy.
- [ ] **Step 3:** Commit: `chore: gemini vision latency check`.

### Task 2: Reply format — system prompt v2, streaming parser, yes/no detector

**Files:** Modify `src/core/systemPrompt.ts`. Create `src/core/replyParser.ts` and `src/core/affirm.ts`. Tests: `systemPrompt.test.ts`, `replyParser.test.ts`, `affirm.test.ts`.

**Interfaces (Produces):**
```ts
export type Target = { kind: 'element'; index: number; caption: string } | { kind: 'point'; x: number; y: number; caption: string }; // x,y 0–1000
export interface Reply { say: string; show: string; kind: 'ui' | 'content'; target: Target | null; fill: { text: string; mode: 'insert' | 'replace' } | null; done: boolean }
export class ReplyStreamParser { push(chunk: string): string; /* returns newly available <say> text */ end(): Reply }
export function isAffirmative(text: string): boolean; export function isNegative(text: string): boolean;
export function buildSystemPrompt(): string; // v0.1 rules + reply format + user's reply rules
```

- [ ] **Step 1: Write the failing tests.**
  - **Parser**
    - streams `<say>` across chunk boundaries (`'<sa'`, `'y>Click Mar'`, `'ketplace.</say>'` yields `'Click Mar'`, `'ketplace.'`)
    - never returns tag text
    - parses `<show>` markdown, keeping math `$x^2$` and code fences intact
    - `<target>12|Click here</target>` gives an element target
    - `<target>point:500,320|This line</target>` gives a point target
    - a caption over 3 words is truncated to its first 3 words
    - `<fill mode="insert">…</fill>` and `<fill>` (default `replace`)
    - `<kind>ui</kind>`, with `content` as the default
    - `<done/>`
    - untagged text: the whole text becomes `say`
    - an unclosed `<say>` at `end()`: the remaining text becomes `say`
    - a bad target index (non-numeric) becomes `null`
  - **Affirm**
    - `isAffirmative`: "yes", "yeah", "yep", "sure", "go ahead", "do it", "ok put it in" → true; "no", "yes but not now" → false
    - `isNegative`: "no", "nope", "don't", "not now" → true
  - **Prompt** contains:
    - `<say>` and "speak first"
    - "Here's how I'd write the next line"
    - "never more than 3 words"
    - "insert at the cursor"
    - "only the next step"
- [ ] **Step 2:** Run `npx vitest run src/core`. Expected: FAIL.
- [ ] **Step 3:** Implement. The parser is a small state machine over the buffered text. The prompt describes the context it will receive (screenshot, numbered elements, `[focused]`, `[hover]`, `[selection]`) and the tag format, with one example per kind.
- [ ] **Step 4:** Run `npx vitest run src/core`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: tagged reply format and streaming parser`.

### Task 3: Page context collection (content-script side)

**Files:** Create `src/page/context.ts`. Test: `src/page/context.test.ts` (jsdom; layout is injected because jsdom has none).

**Interfaces (Produces):**
```ts
export interface ElementDesc { index: number; role: string; label: string; value?: string; rect: { x: number; y: number; w: number; h: number } }
export interface FieldDesc { id: string; label: string; placeholder: string; value: string; kind: 'input' | 'textarea' | 'contenteditable' | 'canvasEditor' | 'codeEditor'; nearbyText: string }
export interface PageContext { title: string; url: string; selection: string; hover: ElementDesc | null; focused: FieldDesc | null; elements: ElementDesc[]; canvasHeavy: boolean; viewport: { w: number; h: number } }
export interface Layout { rect(el: Element): DOMRect; visible(el: Element): boolean }
export function collectContext(doc: Document, hoverEl: Element | null, layout: Layout, maxElements?: number /* 80 */): PageContext;
export function elementForIndex(index: number): Element | null; // from the last collectContext
export function formatContextForModel(ctx: PageContext): string; // compact lines: "[12] button "Create new listing"", "[focused] …", "[hover] …", "[selection] …"
```

- [ ] **Step 1: Write the failing tests.**
  - collects buttons, links, inputs, `[role=button]`, `[contenteditable]` and `select`, visible only
  - labels come from `aria-label`, then `<label for>`, then text, then `placeholder`, then `title`, trimmed to 80 characters
  - the cap is 80 elements, preferring those nearest the viewport centre
  - `focused` detects a `<label>` field and an empty value
  - a Google Docs URL or `.kix-appview-editor` gives `kind: 'canvasEditor'`
  - `.monaco-editor` or `.cm-editor` gives `kind: 'codeEditor'`
  - fields get a stable `data-livecoach-id`
  - the selection text is captured and trimmed to 2000 characters
  - `canvasHeavy` is true when a `<canvas>` covers more than 40% of the viewport
  - `formatContextForModel` stays under 6000 characters for 80 elements
  - `elementForIndex` round-trips
- [ ] **Step 2:** Run `npx vitest run src/page/context.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Shadow DOM: walk open shadow roots when collecting elements and resolving the focused field (Salesforce Lightning).
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: page context collection`.

### Task 4: Pointer overlay

**Files:** Create `src/page/overlay.ts`. Test: `overlay.test.ts` (jsdom).

**Interfaces (Produces):** `export function showPointer(at: { x: number; y: number } | Element, caption: string): void; export function hidePointer(): void; export function pointerVisible(): boolean;`

- [ ] **Step 1: Write the failing tests.**
  - The host element is attached to `document.documentElement` with a closed shadow root, `position:fixed`, `pointer-events:none`, the maximum `z-index`, and has no effect on `body` layout.
  - The caption text is set and truncated to 3 words.
  - An element target calls `scrollIntoView({block:'center', behavior:'smooth'})` when off-screen, and positions the hand at the element's right-middle edge.
  - A point target positions at x,y.
  - `hidePointer` removes the host, and calling `showPointer` twice keeps a single host.
  - `prefers-reduced-motion` disables the bob animation (class check).
- [ ] **Step 2:** Run `npx vitest run src/page/overlay.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Glide in from the nearest viewport edge with a CSS transition over 400 ms. Reposition on scroll and resize (rAF-throttled) while the target is an element.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: hand pointer overlay`.

### Task 5: Text insertion with Undo

**Files:** Create `src/page/insert.ts`. Test: `insert.test.ts` (jsdom).

**Interfaces (Produces):**
```ts
export type InsertResult = { ok: true; method: 'value' | 'execCommand'; undo: () => void } | { ok: false; method: 'clipboard' | 'failed'; reason: string };
export function insertText(field: Element, text: string, mode: 'insert' | 'replace'): Promise<InsertResult>;
export function needsClipboard(field: Element, url: string): boolean; // Docs/Sheets/Monaco/CodeMirror/canvas
```

- [ ] **Step 1: Write the failing tests.**
  - For `<input>`/`<textarea>`:
    - `replace` sets the value through the native prototype setter, so React-controlled inputs see it
    - it dispatches `input` and then `change`
    - `insert` puts the text at `selectionStart`, keeping the text on both sides, and moves the caret to after the inserted text
    - `undo` restores the previous value and caret
  - For contenteditable:
    - uses `document.execCommand('insertText')` when available. In tests, stub it and assert the call.
    - falls back to Range insertion when it returns false
  - `needsClipboard` is true for `docs.google.com/document`, `docs.google.com/spreadsheets`, `.monaco-editor` and `.cm-editor`.
  - Those cases use `navigator.clipboard.writeText` and return `{ ok:false, method:'clipboard' }`. If the clipboard rejects, the result is `method:'failed'`.
- [ ] **Step 2:** Run `npx vitest run src/page/insert.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: field insertion with undo and clipboard fallback`.

### Task 6: Step watcher

**Files:** Create `src/page/stepWatcher.ts`. Test: `stepWatcher.test.ts` (jsdom, fake timers).

**Interfaces (Produces):** `export function watchStep(o: { target: Element | null; onDone: (why: 'clicked' | 'navigated' | 'changed') => void; settleMs?: number /* 700 */ }): () => void;`

- [ ] **Step 1: Write the failing tests.**
  - A click on the target (or inside it) fires `onDone('clicked')` after `settleMs`, so the page can update first.
  - A URL change (`popstate`, a pushState patch, or polling `location.href` every 250 ms) fires `'navigated'`.
  - A large DOM change (more than 30 added or removed nodes inside `main`/`body` within 1 s **and** the target is detached or hidden) fires `'changed'`.
  - Small mutations, like a feed ad, don't fire.
  - It fires **once** only, and the returned stop function disables it.
- [ ] **Step 2:** Run `npx vitest run src/page/stepWatcher.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: step watcher for auto-advance`.

### Task 7: Content script, message protocol, tab bridge, screenshot policy

**Files:**
- Create `src/page/protocol.ts`, `entrypoints/content.ts`, `src/page/tabBridge.ts`, `src/page/screenshotPolicy.ts`.
- Tests: `screenshotPolicy.test.ts`, and `content.test.ts` (the handler function, with jsdom).
- Modify `wxt.config.ts`: `host_permissions: ['<all_urls>']`, add `scripting` and `tabs` permissions, and add the content script to `<all_urls>`, top frame, `document_idle`.

**Interfaces (Produces):**
```ts
// protocol.ts
export type ToPage =
  | { type: 'GET_CONTEXT' } | { type: 'POINT'; target: Target } | { type: 'HIDE_POINTER' }
  | { type: 'FILL'; fieldId: string; text: string; mode: 'insert' | 'replace' } | { type: 'UNDO_FILL' } | { type: 'WATCH_STEP'; index: number | null } | { type: 'STOP_WATCH' };
export type FromPage = { type: 'STEP_DONE'; why: string };
export type FillReply = { ok: boolean; method: string; reason?: string };
export function handlePageMessage(msg: ToPage, send: (m: FromPage) => void): Promise<unknown>; // pure dispatcher used by content.ts
// tabBridge.ts
export interface TabBridge {
  context(): Promise<PageContext | null>;          // null if no content script (e.g. chrome:// page)
  screenshot(): Promise<string | null>;            // base64 JPEG ≤1280 px wide
  point(t: Target): Promise<boolean>; hidePointer(): Promise<void>;
  fill(fieldId: string, text: string, mode: 'insert' | 'replace'): Promise<FillReply>; undoFill(): Promise<void>;
  watchStep(index: number | null, onDone: () => void): Promise<void>; stopWatch(): Promise<void>;
}
export function createTabBridge(): TabBridge;
// screenshotPolicy.ts
export function shouldSendScreenshot(question: string, ctx: PageContext | null): boolean;
```

- [ ] **Step 1: Write the failing tests.**
  - **Policy:**
    - true for "this", "here", "that", "this line", "what's next", "how do I", "where is", "click"
    - true for a non-empty selection, `canvasHeavy`, fewer than 5 elements, or a `null` ctx
    - false for "what does photosynthesis mean" on a normal page with 40 elements
  - **Dispatcher:**
    - `GET_CONTEXT` returns a `PageContext`
    - `POINT` with an element index calls `showPointer` with that element
    - `FILL` with an unknown fieldId returns `{ ok:false, reason:'field gone' }`
    - `WATCH_STEP` then a click sends `STEP_DONE`
- [ ] **Step 2:** Run `npx vitest run src/page`. Expected: FAIL.
- [ ] **Step 3:** Implement. The bridge uses `browser.tabs.query({active:true,currentWindow:true})` and `browser.tabs.sendMessage`, with a 1500 ms timeout, giving `null`/`false` on failure. `STEP_DONE` arrives through `browser.runtime.onMessage` filtered by tab id. Screenshots use `browser.tabs.captureVisibleTab(windowId, {format:'jpeg', quality:70})`, then downscale through an `OffscreenCanvas` to at most 1280 px wide. The content script tracks the hovered element with a passive `mousemove` listener (the last element under the cursor).
- [ ] **Step 4:** Run `npx vitest run src/page`, `npx tsc --noEmit` and `npm run build`. Expected: PASS, and the manifest has `<all_urls>` and the content script.
- [ ] **Step 5:** Commit: `feat: content script, page protocol, tab bridge, screenshot policy`.

### Task 8: Multimodal Gemini turn

**Files:** Modify `src/voice/types.ts` (`ReplyProvider.stream` gets `userContext?: { text: string; imageJpegBase64?: string }`) and `src/voice/geminiReply.ts`. Test: `geminiReply.test.ts`.

- [ ] **Step 1: Write the failing tests.** `toContents(history, userText, ctx)` makes the last user turn contain the parts `[{text: question + "\n\n" + ctx.text}, {inlineData:{mimeType:'image/jpeg', data}}]`. History stays text only, so old screenshots are never resent. Without a ctx, the output is the same as v0.1.
- [ ] **Step 2:** Run `npx vitest run src/voice/geminiReply.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: screenshot and page context in the gemini turn`.

### Task 9: Controller v2 — context, reply handling, pointing, fill consent, auto-advance

**Files:**
- Modify `src/controller/coachController.ts`, and `src/core/transcript.ts` (`Entry.markdown?: string`; `addFinal`/`appendPartial` accept markdown on the coach entry via a new `setMarkdown(role,text)`).
- Tests: extend `coachController.test.ts` with a `FakeBridge`.

**Interfaces:** `CoachDeps` gains `bridge: TabBridge`. `CoachView` gains `pendingFill: { text: string; replace: boolean } | null`, `canUndoFill: boolean`, and `pageAccess: 'ok' | 'none'`. New methods: `acceptFill(): void; declineFill(): void; undoFill(): void`.

**Behaviour:**
- **`askCoach`:**
  1. `ctx = await bridge.context()`. It's `null` means `pageAccess:'none'`. Snapshot `ctx.focused?.id` as the fill target.
  2. Take a screenshot if `shouldSendScreenshot` says so.
  3. Stream through `ReplyStreamParser`. `push()` output goes to the SentenceChunker and the speaker, as in v0.1.
  4. At the end, `parser.end()` gives the `Reply`. Then:
     - If `show` is set, put it on the coach entry's markdown.
     - If `target` is set, call `bridge.point`.
     - If `kind==='ui'`, there's a target, `!done`, and fewer than 8 auto steps so far, call `bridge.watchStep(index)`.
     - If `fill` is set, do the fill logic below.
     - If `done`, hide the pointer and reset the auto-step count.
- **Fill logic:**
  - If the target field is missing, or has changed since the question, no fill happens and the text stays in the chat.
  - **Consent not yet given**, or `mode==='replace'` on a field with a value: set `pendingFill`, and speak "Want me to put that in?" (or "Want me to replace what's there?").
  - **Consent given**, and `mode==='insert'` or the field is empty: fill immediately and set `canUndoFill`.
  - **Answering `pendingFill`:**
    - The next user final that `isAffirmative` calls `acceptFill()`. It does **not** go to Gemini.
    - `isNegative` calls `declineFill()`.
    - Anything else drops the pending fill and goes to Gemini as usual.
  - `acceptFill` sets consent to granted for the session, then fills.
  - **Fill results:**
    - `method:'clipboard'` speaks "I copied it. Press Ctrl+V" (or ⌘V).
    - `failed` speaks "Couldn't put it in, it's in the chat".
- **`STEP_DONE`:** if the mode is `listening` or `waitingWake` and nobody is speaking, run `askCoach('I did that. What's next?', speak=true, auto=true)`. The synthetic turn is added to history but not shown as a user bubble. Otherwise queue it until the speaker is idle; it's dropped if the user speaks first.
- **A new user question** calls `bridge.hidePointer()` and `bridge.stopWatch()`.

- [ ] **Step 1: Write the failing tests.** Each line below is one test.
  - context and screenshot sent for "click this", text only for a general question
  - `pageAccess:'none'` when the bridge context is null, and the reply still works
  - `<say>` spoken, and tags never spoken
  - `show` stored as markdown on the coach entry
  - an element target calls `bridge.point`
  - a ui target then STEP_DONE triggers an automatic next turn with the synthetic text
  - a content reply then STEP_DONE does nothing
  - at most 8 auto steps
  - `done` hides the pointer and stops watching
  - STEP_DONE while the coach is speaking is deferred until idle
  - the user speaking after a deferred STEP_DONE drops it
  - a first fill asks for consent and `pendingFill` is set
  - a spoken "yes" fills, consent is granted, and "yes" is not sent to Gemini
  - the second fill goes in automatically, with `canUndoFill` true
  - `undoFill` calls the bridge
  - a replace on a filled field asks even after consent
  - "no" declines
  - an unrelated reply to the consent question goes to Gemini and drops the pending fill
  - focus changed (the snapshot id differs from the bridge's current field): no fill
  - clipboard result: the spoken line mentions Ctrl+V (or ⌘V on Mac)
  - a new question hides the pointer
  - all existing v0.1 tests still pass
- [ ] **Step 2:** Run `npx vitest run src/controller`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`. Expected: all PASS.
- [ ] **Step 5:** Commit: `feat: controller v2 with page context, pointing, fill consent, auto-advance`.

### Task 10: Chat rendering and fill controls

**Files:**
- Modify `src/ui/ChatHistory.tsx` and `entrypoints/sidepanel/App.tsx`. Create `src/ui/Markdown.tsx`. Add a `katex` CSS import.
- Wire `createTabBridge()` into `useCoach`.
- Tests: `Markdown.test.tsx`, plus additions to `ChatHistory.test.tsx`.

- [ ] **Step 1: Write the failing tests.**
  - `$x^2+1$` renders KaTeX markup (`.katex`).
  - ```` ```js ```` code renders `<pre><code>` with a **Copy** button that calls `navigator.clipboard.writeText` with the code.
  - Raw `<img onerror>` in the markdown is rendered as text, not as an element.
  - A coach entry with markdown shows the markdown under its spoken text.
  - The panel shows **Yes / No** buttons when `view.pendingFill` is set, and an **Undo** link when `canUndoFill` is true.
  - The `pageAccess:'none'` banner reads "I can't see this page (browser pages are off-limits), but I can still answer."
- [ ] **Step 2:** Run `npx vitest run src/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement with `react-markdown`, `remark-math` and `rehype-katex`. Don't use `rehype-raw`.
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc --noEmit` and `npm run build`. Expected: PASS and a clean build.
- [ ] **Step 5:** Commit: `feat: markdown/math/code chat and fill controls`.

### Task 11: Manual acceptance with the user

- [ ] **Step 1:** The user reloads the extension. On first use, Chrome shows the new "read and change all your data on all websites" permission prompt, which is expected.
- [ ] **Step 2:** Run spec §7 tests 1–7, plus the Review Focus checks:
  - a chrome:// page shows the banner
  - feed churn causes no auto-advance loop
  - clipboard fallback on Google Docs
- [ ] **Step 3:** Record results in `docs/v0.2-acceptance.md`. Fix failures with superpowers:systematic-debugging, then commit.
