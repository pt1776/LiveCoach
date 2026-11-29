// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST_ID } from './overlay';
import { createPageAgent } from './pageAgent';

const layout = { rect: () => ({ x: 10, y: 10, width: 100, height: 20, top: 10, left: 10, right: 110, bottom: 30 }) as DOMRect, visible: () => true };

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<button id="a">Home</button><button id="b">Create new listing</button><label for="f">Name</label><input id="f">';
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 500, configurable: true });
  window.matchMedia = vi.fn(() => ({ matches: false })) as never;
  for (const el of Array.from(document.querySelectorAll('button,input'))) (el as HTMLElement).getBoundingClientRect = layout.rect;
});
afterEach(() => vi.useRealTimers());

describe('page agent', () => {
  it('GET_CONTEXT returns the page context', async () => {
    const agent = createPageAgent({ send: vi.fn(), layout });
    const ctx = (await agent.handle({ type: 'GET_CONTEXT' })) as { elements: { label: string }[] };
    expect(ctx.elements.map((e) => e.label)).toEqual(['Home', 'Create new listing', 'Name']);
  });

  it('POINT at an element index shows the hand; a point target is converted from 0-1000 to pixels', async () => {
    const agent = createPageAgent({ send: vi.fn(), layout });
    await agent.handle({ type: 'GET_CONTEXT' });
    expect(await agent.handle({ type: 'POINT', target: { kind: 'element', index: 2, caption: 'Click here' } })).toBe(true);
    expect(document.getElementById(HOST_ID)).not.toBeNull();
    await agent.handle({ type: 'POINT', target: { kind: 'point', x: 500, y: 500, caption: 'This' } });
    const hand = document.getElementById(HOST_ID)!.shadowRoot!.querySelector('.hand') as HTMLElement;
    expect(hand.style.left).toBe('504px'); // 500/1000 * 1000 + 4
    expect(await agent.handle({ type: 'POINT', target: { kind: 'element', index: 99, caption: 'x' } })).toBe(false);
    await agent.handle({ type: 'HIDE_POINTER' });
    expect(document.getElementById(HOST_ID)).toBeNull();
  });

  it('FILL by field id, UNDO_FILL, and a gone field', async () => {
    const agent = createPageAgent({ send: vi.fn(), layout });
    const input = document.getElementById('f') as HTMLInputElement;
    input.focus();
    const ctx = (await agent.handle({ type: 'GET_CONTEXT' })) as { focused: { id: string } };
    expect(await agent.handle({ type: 'FILL', fieldId: ctx.focused.id, text: 'Paras', mode: 'replace' })).toMatchObject({ ok: true });
    expect(input.value).toBe('Paras');
    await agent.handle({ type: 'UNDO_FILL' });
    expect(input.value).toBe('');
    expect(await agent.handle({ type: 'FILL', fieldId: 'lc-missing', text: 'x', mode: 'replace' })).toEqual({ ok: false, method: 'failed', reason: 'field gone' });
  });

  it('WATCH_STEP sends STEP_DONE after the target is clicked, and hides the hand', async () => {
    const send = vi.fn();
    const agent = createPageAgent({ send, layout });
    await agent.handle({ type: 'GET_CONTEXT' });
    await agent.handle({ type: 'POINT', target: { kind: 'element', index: 2, caption: 'Click' } });
    await agent.handle({ type: 'WATCH_STEP', index: 2 });
    document.getElementById('b')!.click();
    vi.advanceTimersByTime(800);
    expect(send).toHaveBeenCalledWith({ type: 'STEP_DONE', why: 'clicked' });
    expect(document.getElementById(HOST_ID)).toBeNull();
  });
});

describe('page agent watch target', () => {
  it('WATCH_STEP with an unknown element index refuses instead of watching blindly', async () => {
    const agent = createPageAgent({ send: vi.fn(), layout });
    await agent.handle({ type: 'GET_CONTEXT' });
    expect(await agent.handle({ type: 'WATCH_STEP', index: 99 })).toBe(false);
  });
});
