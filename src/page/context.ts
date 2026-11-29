// Runs in the page (content script). Describes what the user can see and where they are pointing,
// compactly enough to send to the model with every question.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ElementDesc {
  index: number;
  role: string;
  label: string;
  value?: string;
  rect: Rect;
  /** Rendered on the page but scrolled out of view (the pointer scrolls to it). */
  offscreen?: boolean;
}
export type FieldKind = 'input' | 'textarea' | 'contenteditable' | 'canvasEditor' | 'codeEditor';
export interface FieldDesc {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  kind: FieldKind;
  nearbyText: string;
}
export interface PageContext {
  title: string;
  url: string;
  selection: string;
  hover: ElementDesc | null;
  focused: FieldDesc | null;
  elements: ElementDesc[];
  canvasHeavy: boolean;
  viewport: { w: number; h: number };
}
/** Layout access, injectable because jsdom has none. */
export interface Layout {
  rect(el: Element): DOMRect;
  /** On screen right now. */
  visible(el: Element): boolean;
  /** Drawn on the page (maybe scrolled away), not hidden. Defaults to visible(). */
  rendered?(el: Element): boolean;
}

function isRendered(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return false;
  const s = getComputedStyle(el);
  return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
}

export const browserLayout: Layout = {
  rect: (el) => el.getBoundingClientRect(),
  visible: (el) => {
    const r = el.getBoundingClientRect();
    if (r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    return isRendered(el);
  },
  rendered: isRendered,
};

const INTERACTIVE =
  'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=menuitem], [role=tab], [role=checkbox], [role=radio], [role=switch], [role=option], [role=combobox], [role=textbox], [contenteditable=""], [contenteditable="true"]';
const CODE_EDITOR = '.monaco-editor, .cm-editor, .CodeMirror, .ace_editor';
const CANVAS_EDITOR = '.kix-appview-editor, .docs-texteventtarget-iframe, .waffle-container';
const MAX_LABEL = 80;
const MAX_SELECTION = 2000;

let lastElements: Element[] = [];
let idCounter = 0;

const clean = (s: string | null | undefined, max = MAX_LABEL) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function* allElements(root: Document | ShadowRoot): Generator<Element> {
  for (const el of Array.from(root.querySelectorAll('*'))) {
    yield el;
    if (el.shadowRoot) yield* allElements(el.shadowRoot);
  }
}

function roleOf(el: Element): string {
  const explicit = el.getAttribute('role');
  if (explicit) return explicit;
  const tag = el.tagName.toLowerCase();
  if (tag === 'a') return 'link';
  if (tag === 'button' || tag === 'summary') return 'button';
  if (tag === 'select') return 'combobox';
  if (tag === 'textarea') return 'textbox';
  if (tag === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
    if (type === 'checkbox' || type === 'radio') return type;
    return 'textbox';
  }
  if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === '') return 'textbox';
  return tag;
}

function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return clean(aria);
  const root = el.getRootNode() as Document | ShadowRoot;
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => (root as Document).getElementById?.(id)?.textContent ?? '')
      .join(' ');
    if (clean(text)) return clean(text);
  }
  if (el.id) {
    const forLabel = Array.from(root.querySelectorAll?.('label') ?? []).find((l) => (l as HTMLLabelElement).htmlFor === el.id);
    if (forLabel && clean(forLabel.textContent)) return clean(forLabel.textContent);
  }
  const wrapping = el.closest('label');
  if (wrapping && wrapping !== el && clean(wrapping.textContent)) return clean(wrapping.textContent);
  const tag = el.tagName.toLowerCase();
  // Visible text, unless it's only symbols/icons (then title/alt describe it better).
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select' && /[\p{L}\p{N}]/u.test(el.textContent ?? '')) return clean(el.textContent);
  return (
    clean(el.getAttribute('placeholder')) ||
    clean(el.getAttribute('title')) ||
    clean(el.getAttribute('alt')) ||
    clean(valueOf(el)) ||
    clean(el.textContent)
  );
}

const SENSITIVE_AUTOCOMPLETE = /^(cc-|one-time-code|current-password|new-password)/i;
const SENSITIVE_NAME = /pass(word|code)?|pwd|cvv|cvc|csc|ssn|pin\b/i;

/** Passwords, card numbers, security codes: their values never leave the page, and the coach never fills them. */
export function isSensitiveField(el: Element): boolean {
  if (el instanceof HTMLInputElement && el.type === 'password') return true;
  const autocomplete = el.getAttribute('autocomplete') ?? '';
  if (autocomplete.split(/\s+/).some((t) => SENSITIVE_AUTOCOMPLETE.test(t))) return true;
  return SENSITIVE_NAME.test(`${el.getAttribute('name') ?? ''} ${el.id}`);
}

function valueOf(el: Element): string | undefined {
  if (isSensitiveField(el)) return undefined;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.value;
  return undefined;
}

function toRect(r: DOMRect): Rect {
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
}

function describe(el: Element, index: number, layout: Layout, offscreen = false): ElementDesc {
  const value = valueOf(el);
  return { index, role: roleOf(el), label: labelOf(el), ...(value ? { value: clean(value, 40) } : {}), rect: toRect(layout.rect(el)), offscreen };
}

function deepActiveElement(doc: Document): Element | null {
  let a: Element | null = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a && a !== doc.body && a !== doc.documentElement ? a : null;
}

export function stableId(el: Element): string {
  const h = el as HTMLElement;
  if (!h.dataset.livecoachId) h.dataset.livecoachId = `lc${++idCounter}`;
  return h.dataset.livecoachId;
}

/** Finds a field by its stable id, including inside open shadow roots. */
export function fieldById(doc: Document, id: string): Element | null {
  for (const el of allElements(doc)) if ((el as HTMLElement).dataset?.livecoachId === id) return el;
  return null;
}

function fieldKind(el: Element, url: string): FieldKind | null {
  if (el.closest(CODE_EDITOR)) return 'codeEditor';
  if (el.closest(CANVAS_EDITOR) || /docs\.google\.com\/(document|spreadsheets|presentation)/.test(url)) return 'canvasEditor';
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLInputElement) return roleOf(el) === 'textbox' ? 'input' : null;
  if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === '') return 'contenteditable';
  if (el instanceof HTMLIFrameElement && /docs\.google\.com/.test(url)) return 'canvasEditor';
  return null;
}

function describeField(el: Element, url: string): FieldDesc | null {
  if (isSensitiveField(el)) return null;
  const kind = fieldKind(el, url);
  if (!kind) return null;
  const value = valueOf(el) ?? (kind === 'contenteditable' ? el.textContent ?? '' : '');
  const container = el.closest('form, fieldset, [role=group], .row, li, tr, div') ?? el.parentElement;
  return {
    id: stableId(el),
    label: labelOf(el),
    placeholder: clean(el.getAttribute('placeholder')),
    value: value.slice(0, 1500),
    kind,
    nearbyText: clean(container?.textContent, 200),
  };
}

export function collectContext(doc: Document, hoverEl: Element | null, layout: Layout, maxElements = 80): PageContext {
  const win = doc.defaultView!;
  const viewport = { w: win.innerWidth, h: win.innerHeight };
  const url = doc.location?.href ?? '';
  const cx = viewport.w / 2;
  const cy = viewport.h / 2;

  const rendered = (el: Element) => (layout.rendered ? layout.rendered(el) : layout.visible(el));
  const candidates: { el: Element; order: number; dist: number; onScreen: boolean }[] = [];
  let order = 0;
  let canvasArea = 0;
  for (const el of allElements(doc)) {
    if (el.tagName === 'CANVAS' && layout.visible(el)) {
      const r = layout.rect(el);
      canvasArea = Math.max(canvasArea, r.width * r.height);
    }
    // Include elements that are drawn but scrolled away (sidebar filters further down, etc.).
    if (!el.matches(INTERACTIVE) || !rendered(el)) continue;
    const r = layout.rect(el);
    candidates.push({ el, order: order++, dist: Math.hypot(r.x + r.width / 2 - cx, r.y + r.height / 2 - cy), onScreen: layout.visible(el) });
  }
  const keptCandidates = candidates
    .sort((a, b) => Number(b.onScreen) - Number(a.onScreen) || a.dist - b.dist) // on-screen first, then nearest
    .slice(0, maxElements)
    .sort((a, b) => a.order - b.order);
  const kept = keptCandidates.map((c) => c.el);
  lastElements = kept;

  const hoverTarget = hoverEl ? (hoverEl.closest(INTERACTIVE) ?? hoverEl) : null;
  const active = deepActiveElement(doc);
  return {
    title: doc.title,
    url,
    selection: (win.getSelection()?.toString() ?? '').trim().slice(0, MAX_SELECTION),
    hover: hoverTarget ? { ...describe(hoverTarget, 0, layout), label: labelOf(hoverTarget) || clean(hoverTarget.textContent, 120) } : null,
    focused: active ? describeField(active, url) : null,
    elements: keptCandidates.map((c, i) => describe(c.el, i + 1, layout, !c.onScreen)),
    canvasHeavy: canvasArea > 0.4 * viewport.w * viewport.h,
    viewport,
  };
}

/** The element behind an index from the most recent collectContext call. */
export function elementForIndex(index: number): Element | null {
  return lastElements[index - 1] ?? null;
}

const q = (s: string) => `"${s.replace(/"/g, "'")}"`;

/** Compact text form of the context for the model. */
export function formatContextForModel(ctx: PageContext): string {
  const lines = [`Page: ${clean(ctx.title, 120)} (${clean(ctx.url, 200)})`];
  if (ctx.canvasHeavy) lines.push('Note: most of this page is drawn as an image; rely on the screenshot.');
  if (ctx.selection) lines.push(`[selection] ${q(ctx.selection)}`);
  if (ctx.hover) lines.push(`[hover] ${ctx.hover.role} ${q(ctx.hover.label)}`);
  if (ctx.focused) {
    const f = ctx.focused;
    lines.push(
      `[focused] ${f.kind} ${q(f.label)} value=${q(clean(f.value, 300))}` +
        (f.placeholder ? ` placeholder=${q(f.placeholder)}` : '') +
        (f.nearbyText ? ` nearby=${q(f.nearbyText)}` : ''),
    );
  }
  lines.push('Clickable elements:');
  for (const e of ctx.elements) {
    lines.push(`[${e.index}] ${e.role} ${q(clean(e.label, 50))}${e.value ? ` value=${q(e.value)}` : ''}${e.offscreen ? ' (off-screen)' : ''}`);
  }
  return lines.join('\n');
}
