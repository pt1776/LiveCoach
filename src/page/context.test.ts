// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { collectContext, elementForIndex, formatContextForModel, type Layout } from './context';

/** Test layout: rect from data-x/y/w/h (default 10,10,100,20), hidden via data-hidden. */
const layout: Layout = {
  rect: (el) => {
    const d = (el as HTMLElement).dataset ?? {};
    return { x: +(d.x ?? 10), y: +(d.y ?? 10), width: +(d.w ?? 100), height: +(d.h ?? 20) } as DOMRect;
  },
  visible: (el) => !(el as HTMLElement).hasAttribute?.('data-hidden'),
};

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = 'Shop';
  window.getSelection()?.removeAllRanges();
});

describe('collectContext', () => {
  it('collects visible interactive elements with roles and labels', () => {
    document.body.innerHTML = `
      <button>Create new listing</button>
      <a href="/inbox" aria-label="Inbox (3)">✉</a>
      <label for="q">Search</label><input id="q" placeholder="Find items">
      <div role="button" title="More">⋯</div>
      <div contenteditable="true">Draft</div>
      <select aria-label="Category"><option>Cars</option></select>
      <button data-hidden>Hidden</button>
      <p>Not interactive</p>`;
    const ctx = collectContext(document, null, layout);
    expect(ctx.elements.map((e) => `${e.role}:${e.label}`)).toEqual([
      'button:Create new listing',
      'link:Inbox (3)',
      'textbox:Search',
      'button:More',
      'textbox:Draft',
      'combobox:Category',
    ]);
    expect(ctx.elements.map((e) => e.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ctx.title).toBe('Shop');
  });

  it('caps the list, keeping elements nearest the viewport centre, in document order', () => {
    const far = Array.from({ length: 90 }, (_, i) => `<button data-x="5000" data-y="${5000 + i}">far ${i}</button>`).join('');
    document.body.innerHTML = `<button data-x="500" data-y="380">near</button>${far}`;
    const ctx = collectContext(document, null, layout, 10);
    expect(ctx.elements).toHaveLength(10);
    expect(ctx.elements[0]!.label).toBe('near');
  });

  it('trims long labels to 80 characters', () => {
    document.body.innerHTML = `<button>${'x'.repeat(200)}</button>`;
    expect(collectContext(document, null, layout).elements[0]!.label).toHaveLength(80);
  });

  it('describes the focused field with label, value, placeholder and a stable id', () => {
    document.body.innerHTML = `<div class="row"><label for="stage">Opportunity Stage</label><input id="stage" placeholder="Pick a stage" value=""></div>`;
    const input = document.getElementById('stage') as HTMLInputElement;
    input.focus();
    const ctx = collectContext(document, null, layout);
    expect(ctx.focused).toMatchObject({ label: 'Opportunity Stage', placeholder: 'Pick a stage', value: '', kind: 'input' });
    expect(ctx.focused!.id).toBe(input.dataset.livecoachId);
    expect(collectContext(document, null, layout).focused!.id).toBe(ctx.focused!.id);
  });

  it('detects code editors and canvas editors', () => {
    document.body.innerHTML = `<div class="monaco-editor"><textarea id="t"></textarea></div>`;
    (document.getElementById('t') as HTMLTextAreaElement).focus();
    expect(collectContext(document, null, layout).focused!.kind).toBe('codeEditor');

    document.body.innerHTML = `<div class="kix-appview-editor"><div id="d" contenteditable="true"></div></div>`;
    (document.getElementById('d') as HTMLElement).focus();
    expect(collectContext(document, null, layout).focused!.kind).toBe('canvasEditor');
  });

  it('captures and trims the selection', () => {
    document.body.innerHTML = `<p id="p">${'Solve 2x + 5 = 15. '.repeat(200)}</p>`;
    const range = document.createRange();
    range.selectNodeContents(document.getElementById('p')!);
    window.getSelection()!.addRange(range);
    const ctx = collectContext(document, null, layout);
    expect(ctx.selection.startsWith('Solve 2x + 5 = 15.')).toBe(true);
    expect(ctx.selection.length).toBeLessThanOrEqual(2000);
  });

  it('describes the hovered element, preferring its interactive ancestor', () => {
    document.body.innerHTML = `<button id="b"><span id="s">Sell</span></button>`;
    const ctx = collectContext(document, document.getElementById('s'), layout);
    expect(ctx.hover).toMatchObject({ role: 'button', label: 'Sell' });
  });

  it('flags canvas-heavy pages', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
    document.body.innerHTML = `<canvas data-x="0" data-y="0" data-w="900" data-h="700"></canvas>`;
    expect(collectContext(document, null, layout).canvasHeavy).toBe(true);
    document.body.innerHTML = `<canvas data-w="100" data-h="100"></canvas>`;
    expect(collectContext(document, null, layout).canvasHeavy).toBe(false);
  });

  it('walks open shadow roots (e.g. Salesforce Lightning)', () => {
    document.body.innerHTML = `<my-field></my-field>`;
    const host = document.querySelector('my-field')!;
    host.attachShadow({ mode: 'open' }).innerHTML = `<label for="amt">Amount</label><input id="amt">`;
    const ctx = collectContext(document, null, layout);
    expect(ctx.elements.map((e) => e.label)).toContain('Amount');
  });

  it('elementForIndex returns the element from the last collection', () => {
    document.body.innerHTML = `<button>One</button><button id="two">Two</button>`;
    collectContext(document, null, layout);
    expect(elementForIndex(2)).toBe(document.getElementById('two'));
    expect(elementForIndex(99)).toBeNull();
  });
});

describe('formatContextForModel', () => {
  it('formats compact lines and stays small for 80 elements', () => {
    document.body.innerHTML = Array.from({ length: 120 }, (_, i) => `<button>Button number ${i} with a fairly long label text</button>`).join('');
    const text = formatContextForModel(collectContext(document, null, layout));
    expect(text).toContain('[1] button "Button number 0');
    expect(text.length).toBeLessThan(6000);
  });

  it('includes selection, hover and focused lines', () => {
    document.body.innerHTML = `<label for="e">Essay</label><textarea id="e">It was a dark night.</textarea><button id="b">Save</button>`;
    (document.getElementById('e') as HTMLTextAreaElement).focus();
    const text = formatContextForModel(collectContext(document, document.getElementById('b'), layout));
    expect(text).toMatch(/\[focused\] textarea "Essay" value="It was a dark night\."/);
    expect(text).toMatch(/\[hover\] button "Save"/);
  });
});

describe('sensitive fields', () => {
  it('never includes values of password, card, or one-time-code fields, and never offers them as fill targets', () => {
    document.body.innerHTML = `
      <label for="u">Email</label><input id="u" value="me@example.com">
      <label for="p">Password</label><input id="p" type="password" value="hunter2">
      <input id="cc" autocomplete="cc-number" value="4111111111111111">
      <input id="otp" autocomplete="one-time-code" value="123456">
      <input id="cvv" name="cvv" value="999">`;
    (document.getElementById('p') as HTMLInputElement).focus();
    const ctx = collectContext(document, document.getElementById('cc'), layout);
    const text = formatContextForModel(ctx);
    for (const secret of ['hunter2', '4111111111111111', '123456', '999']) expect(text).not.toContain(secret);
    expect(text).toContain('me@example.com');
    expect(ctx.focused).toBeNull();
  });
});

describe('off-screen elements', () => {
  const scrollLayout: Layout = {
    rect: layout.rect,
    visible: (el) => !(el as HTMLElement).hasAttribute?.('data-offscreen') && !(el as HTMLElement).hasAttribute?.('data-hidden'),
    rendered: (el) => !(el as HTMLElement).hasAttribute?.('data-hidden'),
  };

  it('lists rendered elements that need scrolling, marked off-screen, but not hidden ones', () => {
    document.body.innerHTML = `
      <button>Price</button>
      <button data-offscreen data-y="1400">Mileage</button>
      <button data-hidden>Secret menu</button>`;
    const ctx = collectContext(document, null, scrollLayout);
    expect(ctx.elements.map((e) => [e.label, e.offscreen])).toEqual([
      ['Price', false],
      ['Mileage', true],
    ]);
    expect(formatContextForModel(ctx)).toContain('[2] button "Mileage" (off-screen)');
  });

  it('keeps on-screen elements first when the list is capped', () => {
    const offscreen = Array.from({ length: 20 }, (_, i) => `<button data-offscreen data-y="${2000 + i}">far ${i}</button>`).join('');
    document.body.innerHTML = `${offscreen}<button>on screen</button>`;
    const ctx = collectContext(document, null, scrollLayout, 5);
    expect(ctx.elements.map((e) => e.label)).toContain('on screen');
    expect(ctx.elements).toHaveLength(5);
  });
});
