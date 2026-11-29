// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { insertText, needsClipboard } from './insert';

const protoValue = (el: HTMLInputElement) => Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.get!.call(el);

beforeEach(() => {
  document.body.innerHTML = '';
});
afterEach(() => vi.restoreAllMocks());

describe('insertText into inputs and textareas', () => {
  it('replace sets the value and fires input then change', async () => {
    document.body.innerHTML = '<input id="i" value="old">';
    const el = document.getElementById('i') as HTMLInputElement;
    const events: string[] = [];
    el.addEventListener('input', () => events.push('input'));
    el.addEventListener('change', () => events.push('change'));
    const r = await insertText(el, 'Closed Won', 'replace');
    expect(r).toMatchObject({ ok: true, method: 'value' });
    expect(el.value).toBe('Closed Won');
    expect(events).toEqual(['input', 'change']);
  });

  it('works for React-style inputs that shadow the value property', async () => {
    document.body.innerHTML = '<input id="i">';
    const el = document.getElementById('i') as HTMLInputElement;
    // React installs an instance-level value property; writing through it alone would not update React's tracker.
    Object.defineProperty(el, 'value', { configurable: true, get: () => protoValue(el), set: () => {} });
    await insertText(el, 'hello', 'replace');
    expect(protoValue(el)).toBe('hello');
  });

  it('insert puts text at the cursor, keeps both sides, and moves the caret after it', async () => {
    document.body.innerHTML = '<textarea id="t">Hello world</textarea>';
    const el = document.getElementById('t') as HTMLTextAreaElement;
    el.setSelectionRange(6, 6);
    await insertText(el, 'big ', 'insert');
    expect(el.value).toBe('Hello big world');
    expect(el.selectionStart).toBe(10);
  });

  it('undo restores the previous value and caret', async () => {
    document.body.innerHTML = '<textarea id="t">Hello world</textarea>';
    const el = document.getElementById('t') as HTMLTextAreaElement;
    el.setSelectionRange(5, 5);
    const r = await insertText(el, '!!!', 'insert');
    if (!r.ok) throw new Error('expected ok');
    r.undo();
    expect(el.value).toBe('Hello world');
    expect(el.selectionStart).toBe(5);
  });
});

describe('insertText into contenteditable', () => {
  it('uses execCommand insertText when it works', async () => {
    document.body.innerHTML = '<div id="d" contenteditable="true">Draft</div>';
    const el = document.getElementById('d')!;
    const exec = vi.fn(() => true);
    document.execCommand = exec as never;
    const r = await insertText(el, ' more', 'insert');
    expect(exec).toHaveBeenCalledWith('insertText', false, ' more');
    expect(r).toMatchObject({ ok: true, method: 'execCommand' });
  });

  it('falls back to inserting a text node when execCommand does nothing, and undo restores', async () => {
    document.body.innerHTML = '<div id="d" contenteditable="true">Draft</div>';
    const el = document.getElementById('d')!;
    document.execCommand = vi.fn(() => false) as never;
    const r = await insertText(el, ' more', 'insert');
    expect(el.textContent).toBe('Draft more');
    if (!r.ok) throw new Error('expected ok');
    r.undo();
    expect(el.textContent).toBe('Draft');
  });

  it('replace swaps the whole content', async () => {
    document.body.innerHTML = '<div id="d" contenteditable="true">Old text</div>';
    const el = document.getElementById('d')!;
    document.execCommand = vi.fn(() => false) as never;
    await insertText(el, 'New', 'replace');
    expect(el.textContent).toBe('New');
  });
});

describe('clipboard fallback', () => {
  it('knows which editors need the clipboard', () => {
    document.body.innerHTML = '<div class="monaco-editor"><textarea id="m"></textarea></div><input id="plain">';
    expect(needsClipboard(document.getElementById('m')!, 'https://leetcode.com/x')).toBe(true);
    expect(needsClipboard(document.getElementById('plain')!, 'https://docs.google.com/document/d/1')).toBe(true);
    expect(needsClipboard(document.getElementById('plain')!, 'https://docs.google.com/spreadsheets/d/1')).toBe(true);
    expect(needsClipboard(document.getElementById('plain')!, 'https://example.com')).toBe(false);
  });

  it('copies to the clipboard instead of inserting, and reports failure if copying is denied', async () => {
    document.body.innerHTML = '<div class="cm-editor"><div id="c" contenteditable="true"></div></div>';
    const el = document.getElementById('c')!;
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    expect(await insertText(el, 'x = 1', 'insert')).toEqual({ ok: false, method: 'clipboard', reason: 'editor needs paste' });
    expect(writeText).toHaveBeenCalledWith('x = 1');

    writeText.mockRejectedValueOnce(new Error('denied'));
    expect(await insertText(el, 'x = 1', 'insert')).toMatchObject({ ok: false, method: 'failed' });
  });
});

describe('insertText keeps the user cursor in contenteditable', () => {
  it('inserts at the user cursor, not where focusing would put it', async () => {
    document.body.innerHTML = '<div id="d" contenteditable="true">Hello world</div>';
    const el = document.getElementById('d')!;
    document.execCommand = vi.fn(() => false) as never;
    const range = document.createRange();
    range.setStart(el.firstChild!, 5);
    range.collapse(true);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    await insertText(el, ',', 'insert');
    expect(el.textContent).toBe('Hello, world');
  });
});

describe('sensitive fields', () => {
  it('refuses to type into password or card fields', async () => {
    document.body.innerHTML = '<input id="p" type="password"><input id="c" autocomplete="cc-number">';
    for (const id of ['p', 'c']) {
      const r = await insertText(document.getElementById(id)!, 'x', 'replace');
      expect(r).toMatchObject({ ok: false, method: 'failed' });
      expect((document.getElementById(id) as HTMLInputElement).value).toBe('');
    }
  });
});

describe('clipboard failure reason', () => {
  it('marks a failed page copy so the panel can copy instead', async () => {
    document.body.innerHTML = '<div class="cm-editor"><div id="c" contenteditable="true"></div></div>';
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => { throw new Error('Document is not focused'); }) }, configurable: true });
    const r = await insertText(document.getElementById('c')!, 'x', 'insert');
    expect(r).toMatchObject({ ok: false, method: 'failed', reason: 'clipboard: Document is not focused' });
  });
});
