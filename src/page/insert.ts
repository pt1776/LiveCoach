import { isSensitiveField } from './context';
// Types text into the field the user asked about. Writing is inserted at the cursor (never deleting);
// form values replace. Editors that ignore programmatic input get the text on the clipboard instead.

export type InsertResult =
  | { ok: true; method: 'value' | 'execCommand'; undo: () => void }
  | { ok: false; method: 'clipboard' | 'failed'; reason: string };

const PASTE_ONLY = '.monaco-editor, .cm-editor, .CodeMirror, .ace_editor, .kix-appview-editor, .docs-texteventtarget-iframe, .waffle-container';

/** Google Docs/Sheets/Slides and code editors manage their own text model; typing into them programmatically is unreliable. */
export function needsClipboard(field: Element, url: string): boolean {
  return /docs\.google\.com\/(document|spreadsheets|presentation)/.test(url) || !!field.closest(PASTE_ONLY);
}

/** Sets a value the way a user would, so frameworks that track the native value (React) notice. */
function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function insertIntoTextControl(el: HTMLInputElement | HTMLTextAreaElement, text: string, mode: 'insert' | 'replace'): InsertResult {
  const before = el.value;
  const start = el.selectionStart ?? before.length;
  const end = el.selectionEnd ?? start;
  const next = mode === 'replace' ? text : before.slice(0, start) + text + before.slice(end);
  el.focus();
  setNativeValue(el, next);
  const caret = mode === 'replace' ? next.length : start + text.length;
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    // some input types (email, number) don't support selection
  }
  return {
    ok: true,
    method: 'value',
    undo: () => {
      setNativeValue(el, before);
      try {
        el.setSelectionRange(start, start);
      } catch {
        // see above
      }
    },
  };
}

function insertIntoEditable(el: HTMLElement, text: string, mode: 'insert' | 'replace'): InsertResult {
  const before = el.innerHTML;
  const sel = el.ownerDocument.getSelection();
  // Read the user's cursor before focusing: focusing can move it.
  const userRange = sel && sel.rangeCount && el.contains(sel.getRangeAt(0).startContainer) ? sel.getRangeAt(0).cloneRange() : null;
  let range: Range;
  if (mode === 'insert' && userRange) {
    range = userRange;
  } else {
    range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    if (mode === 'insert') range.collapse(false); // no cursor inside: append at the end
  }
  el.focus();
  sel?.removeAllRanges();
  sel?.addRange(range);
  const restore = () => {
    el.innerHTML = before;
    el.dispatchEvent(new InputEvent('input', { bubbles: true }));
  };
  // execCommand keeps the editor's own undo stack and its internal model in sync where supported.
  if (typeof el.ownerDocument.execCommand === 'function' && el.ownerDocument.execCommand('insertText', false, text)) {
    return { ok: true, method: 'execCommand', undo: restore };
  }
  const r = sel && sel.rangeCount ? sel.getRangeAt(0) : range;
  r.deleteContents();
  const node = el.ownerDocument.createTextNode(text);
  r.insertNode(node);
  r.setStartAfter(node);
  r.collapse(true);
  sel?.removeAllRanges();
  sel?.addRange(r);
  el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
  return { ok: true, method: 'value', undo: restore };
}

export async function insertText(field: Element, text: string, mode: 'insert' | 'replace'): Promise<InsertResult> {
  if (isSensitiveField(field)) return { ok: false, method: 'failed', reason: 'sensitive field' };
  const url = field.ownerDocument.location?.href ?? '';
  if (needsClipboard(field, url)) {
    try {
      await navigator.clipboard.writeText(text);
      return { ok: false, method: 'clipboard', reason: 'editor needs paste' };
    } catch (err) {
      // Usually "Document is not focused" (the user is in the side panel): the panel copies instead.
      return { ok: false, method: 'failed', reason: `clipboard: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) return insertIntoTextControl(field, text, mode);
  if (field instanceof HTMLElement && (field.isContentEditable || field.getAttribute('contenteditable') === 'true' || field.getAttribute('contenteditable') === '')) {
    return insertIntoEditable(field, text, mode);
  }
  return { ok: false, method: 'failed', reason: 'not a text field' };
}
