// Notices when the user has done the step the coach pointed at, so UI tasks can auto-advance.
// Fires once: on a click on the target, a URL change, or a big page change that removed/hid the target.
// For a text field the step is typing, not clicking: Enter (single-line) or leaving the field changed.

export type StepDoneReason = 'clicked' | 'navigated' | 'changed' | 'submitted' | 'typed';

const TEXT_ROLES = new Set(['textbox', 'searchbox', 'combobox']);
const NON_TEXT_INPUTS = new Set(['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'file', 'color', 'range']);

function isTextField(el: Element): boolean {
  if (el instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(el.type);
  if (el instanceof HTMLTextAreaElement) return true;
  if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
  return TEXT_ROLES.has(el.getAttribute('role') ?? '');
}

function isMultiLine(el: Element): boolean {
  return el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true';
}

function textOf(el: Element): string {
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : (el.textContent ?? '');
}

const URL_POLL_MS = 250;
const BIG_CHANGE_NODES = 30;
const CHANGE_WINDOW_MS = 1000;

/** Removed from view by the page (not merely scrolled away): display:none or visibility:hidden on it or an ancestor. */
const defaultHidden = (el: Element): boolean => {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const s = getComputedStyle(n);
    if (s.display === 'none' || s.visibility === 'hidden') return true;
  }
  return false;
};

export function watchStep(o: {
  target: Element | null;
  onDone: (why: StepDoneReason) => void;
  settleMs?: number;
  hidden?: (el: Element) => boolean;
}): () => void {
  const settleMs = o.settleMs ?? 700;
  const hidden = o.hidden ?? defaultHidden;
  let fired = false;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  const fire = (why: StepDoneReason) => {
    if (fired) return;
    fired = true;
    cleanup();
    // Let the page finish updating before the next screenshot is taken.
    settleTimer = setTimeout(() => o.onDone(why), settleMs);
  };

  const textField = !!o.target && isTextField(o.target);
  const startText = o.target && textField ? textOf(o.target) : '';
  const inTarget = (e: Event) => !!o.target && e.target instanceof Node && (e.target === o.target || o.target.contains(e.target));

  const onClick = (e: MouseEvent) => {
    // Clicking into a field to start typing isn't the step: typing is.
    if (inTarget(e) && !textField) fire('clicked');
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (textField && inTarget(e) && e.key === 'Enter' && !isMultiLine(o.target!)) fire('submitted');
  };
  const onFocusOut = (e: FocusEvent) => {
    if (!textField || !inTarget(e)) return;
    const now = textOf(o.target!);
    if (now.trim() && now !== startText) fire('typed');
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('focusout', onFocusOut, true);

  let lastUrl = location.href;
  const urlTimer = setInterval(() => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      fire('navigated');
    }
  }, URL_POLL_MS);
  const onPop = () => fire('navigated');
  window.addEventListener('popstate', onPop);

  let changes: { at: number; n: number }[] = [];
  const observer = new MutationObserver((records) => {
    const now = Date.now();
    let n = 0;
    for (const r of records) n += r.addedNodes.length + r.removedNodes.length;
    changes = [...changes.filter((c) => now - c.at < CHANGE_WINDOW_MS), { at: now, n }];
    const total = changes.reduce((sum, c) => sum + c.n, 0);
    // Without an element target, page churn (feeds, ads) says nothing about the step: only navigation counts.
    if (!o.target) return;
    const targetGone = !o.target.isConnected || hidden(o.target);
    if (total > BIG_CHANGE_NODES && targetGone) fire('changed');
  });
  observer.observe(document.body, { childList: true, subtree: true });

  function cleanup() {
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('focusout', onFocusOut, true);
    window.removeEventListener('popstate', onPop);
    clearInterval(urlTimer);
    observer.disconnect();
  }

  return () => {
    fired = true;
    cleanup();
    if (settleTimer) clearTimeout(settleTimer);
  };
}
