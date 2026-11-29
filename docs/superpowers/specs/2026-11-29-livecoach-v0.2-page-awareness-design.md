# LiveCoach v0.2: Page Awareness for Any How-To (Design)

Date: 2026-11-29
Status: Approved by the user via chat answers, 2026-11-29
Builds on: v0.1 (`main`). A voice and text coach in a Chrome MV3 side panel:
- Vosk wake word, Silero VAD, Chrome speech recognition
- Gemini text, default `gemini-3.5-flash-lite`, key from `.env.local`
- Kokoro offline voice

## 1. Intent and why

v0.1 can talk, but it can't see the page. v0.2 makes the coach **understand what's on the user's screen** and help with **any how-to** there:
- **UI tasks:** "how do I sell my car on Facebook?" The coach points at what to click, step by step.
- **Content help:**
  - math ("what's the next line to solve this?")
  - explaining highlighted text ("explain this")
  - writing ("what should I write next?" in an essay or Google Doc)
  - coding
  - form fields ("what should I enter here?", e.g. in Salesforce)

The user refers to things by **pointing with the mouse or highlighting** and saying "this", "here" or "this line". The coach must resolve that.

## 2. Goals

1. **Page context on every question.** The voice and typed paths are the same. Each question sends Gemini:
   - a **screenshot** of the visible tab. This is first-class, because Google Docs/Sheets, Figma and similar apps draw content in canvas, which isn't in the page code.
   - the **selected text**, if any
   - the **element under the mouse** (text and role), and the **focused field** (label, placeholder, current value, nearby text)
   - the **page title and URL**
   - a compact numbered list of **visible interactive elements** (role, label, index), used for pointing
2. **Pointing.** The coach can point at an element: a **pointing hand** (👈 style, gently bobbing) plus a **very short caption** (a few words, e.g. "Click here", "This line", "Type here"). **No outline** (user's choice). Behaviour (Claude's guesses, which the user didn't object to):
   - The hand glides in, and the page scrolls the target into view if needed.
   - It stays until the user clicks the target, the page changes, or a new question is asked.
   - It never blocks clicks: it's purely visual, and clicks pass through to the page.
   - It can also point at a text or math line.
3. **Reply forms (user's rules):**
   - **Plain English** (an explanation, suggestion, UI step, or a value suggestion when not in a field): **spoken and written in the chat**.
   - **Not plain English** (math, formulas, code): **written in the chat only**, nicely formatted (rendered math, code blocks). The spoken part is short: "Here's how I'd write the next line", plus one or two lines on why.
   - **Text meant for the field the user is in** ("what should I write here?" where the answer is the input itself):
     - **First time in a session:** show the text in the chat and ask **"Want me to put that in?"**. The user can answer by voice ("yes"), or with a **Yes** button in the chat.
     - **After one "yes":** the coach **types into fields automatically** for the rest of the session (until the panel closes).
     - Each automatic fill offers **Undo** in the chat (Claude's call).
     - **Fields that already have text (user's rule):**
       - **Writing** ("what should I write next?"): **insert at the cursor**, never deleting existing text.
       - **Already-filled form fields** ("what should I enter here?"): **ask before replacing**, even in auto mode.
     - **Math, formulas or code meant for the field** (e.g. a Sheets cell formula, the next line in a code editor) **(user's rule):** show it formatted in the chat and offer to insert it with the same ask-once rule. Where direct insertion isn't reliable (Google Sheets/Docs, Monaco/CodeMirror code editors), copy it to the clipboard and say "press Ctrl+V" (⌘V on Mac).
4. **Auto-advance (user's rule):**
   - **UI tasks** (buttons, menus, inputs): after the user does the step, either clicking the pointed target or changing the page, the coach **automatically** gives the next step, until it says the task is done.
   - **Content help** (math, formula, code, essay): the coach **only responds when asked**.
5. **Typing into pages** must work on:
   - normal inputs and textareas, including React-style controlled inputs
   - common rich editors (contenteditable, e.g. Gmail compose)
   - fields inside shadow DOM (Salesforce Lightning)

   **Google Docs, Sheets and other canvas editors:** if direct insertion isn't reliable, copy the text to the clipboard and say "press Ctrl+V" (⌘V on Mac).
6. **Everything from v0.1 keeps working:** wake word, follow-up window, barge-in, typing, voices, error banners.

## 3. Non-goals (v0.2)

- **Privacy controls. The user explicitly deferred these.** Page content and screenshots are sent to Gemini on every question.
- The coach never **clicks** or navigates for the user. It only points, and types into fields as described above.
- Multi-tab awareness: only the active tab is used.
- Math tutoring policy settings: the coach follows what the user asks ("next line" means only the next step).
- New API keys or accounts. Everything stays free and bundled, apart from the Gemini key (see memory and TODO).

## 4. Anti-goals (Claude's call; the user wants to try it and report back)

- The hand points at the **wrong thing**, or the caption is long.
- The coach types into the **wrong field**, or **overwrites** text the user wrote without asking.
- Auto-advance **talks over the user**, repeats itself, or keeps going after the task is done.
- Long math or code **read aloud**.
- Replies noticeably slower than v0.1: first audio within **~2 s** with a screenshot.
- Breaking pages: the overlay must not change page layout or steal clicks or focus.

## 5. Decided

**User:**
- any how-to scope
- pointing and highlighting as "this"
- the reply forms in Goal 3
- typing into fields with ask-once-then-auto
- the hand + short caption style
- auto-advance for UI tasks only
- privacy deferred

**Claude (the user can override):**
- **Screenshot** with `chrome.tabs.captureVisibleTab`, sent as JPEG and scaled to ≤1280 px wide.
- **Content script** on all pages (`<all_urls>` host permission plus `scripting`/`tabs`). It:
  - collects context
  - draws the overlay in a **shadow root** so page styles don't leak in or out
  - detects step completion: a click on the target, a URL change, or a significant change in the page structure
  - performs insertion
- **Element references:** the model points by **index** into the visible-element list, not by pixel coordinates. If no listed element fits, for example a line inside a canvas, the model may return a **point** in screenshot coordinates (normalized 0–1000), and the hand goes there.
- **Structured reply from Gemini:**
  - `say`: the spoken text
  - `show`: optional markdown for the chat, which can include math and code
  - `kind`: `ui` | `content`
  - `target`: an optional element index or point, plus a caption of at most about 3 words
  - `fill`: optional text for the focused field
  - `done`: the UI task is complete
- **Chat rendering:** markdown with math rendering (KaTeX, bundled) and code blocks with a Copy button.
- **Insert consent:** remembered for the panel session only, not saved.
- The v0.1 voice pipeline is unchanged. Only what's sent to Gemini and what's done with the reply change.

## 6. Left to the builder

- How to get the structured reply while still speaking fast: JSON mode with a short `say` first, streaming with delimiters, or two calls. It must meet the ~2 s target.
- Confirm that `gemini-3.5-flash-lite` accepts images on the free key. **Claude's call on speed:**
  - Send a smaller screenshot, and only when it's needed: pointing, "this"/"here" questions, canvas-drawn pages (Docs/Sheets/Figma), or when the element list is thin. Send text context otherwise.
  - If **no** free model accepts images, **stop and report back** (as in v0.1). Don't switch to the slow `gemini-3.5-flash` (~45 s observed) silently.
- The exact element-list format and limit (e.g. the 80 most relevant visible elements), and how to describe the element under the mouse.
- How "significant page change" is detected for auto-advance.
- Insertion technique per editor type (native value setter plus input events, `execCommand('insertText')`, clipboard fallback), and Undo.
- The overlay animation, the caption styling, and when the hand is dismissed.

## 7. How we'll know v0.2 works (manual)

1. **Facebook:** "how do I sell my car?" The hand points at Marketplace with a short caption. Click it, and the next step comes automatically, through to listing creation.
2. **A math page:** highlight a line and ask "what's the next line?". The step is shown formatted in the chat; the spoken part is short.
3. **Highlight a paragraph** and ask "explain this": a spoken and written explanation.
4. **Google Doc essay:** "what should I write next?". It suggests a sentence, then offers or inserts it per the insert rule, or uses the clipboard fallback.
5. **A form field** (e.g. Salesforce, or any site form) with the cursor in it: "what should I enter here?". The first time it asks "want me to put that in?"; after "yes", later fills happen automatically, each with Undo.
6. **A code page:** "why is this failing?" (highlighted code). The code goes in the chat with a short spoken summary.
7. The **v0.1 checks** still pass: wake word, barge-in, follow-up window, typing.
