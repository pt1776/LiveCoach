// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST_ID, hidePointer, pointerVisible, showPointer } from './overlay';

const host = () => document.getElementById(HOST_ID) as HTMLElement | null;
const inner = () => host()!.shadowRoot!;
const hand = () => inner().querySelector('.hand') as HTMLElement;
const caption = () => inner().querySelector('.caption') as HTMLElement;

function rectEl(r: { left: number; top: number; width: number; height: number }) {
  const el = document.createElement('button');
  document.body.appendChild(el);
  el.getBoundingClientRect = () => ({ ...r, right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top, toJSON: () => r }) as DOMRect;
  el.scrollIntoView = vi.fn();
  return el;
}

beforeEach(() => {
  document.body.innerHTML = '<main>page</main>';
  Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
  window.matchMedia = vi.fn(() => ({ matches: false })) as never;
});
afterEach(() => hidePointer());

describe('pointer overlay', () => {
  it('attaches an isolated, click-through, top-most host outside the page body', () => {
    showPointer({ x: 100, y: 200 }, 'Click here');
    const h = host()!;
    expect(h.parentElement).toBe(document.documentElement);
    expect(h.style.position).toBe('fixed');
    expect(h.style.pointerEvents).toBe('none');
    expect(h.style.zIndex).toBe('2147483647');
    expect(h.shadowRoot).not.toBeNull();
    expect(document.body.innerHTML).toBe('<main>page</main>');
    expect(pointerVisible()).toBe(true);
  });

  it('shows a caption of at most 3 words', () => {
    showPointer({ x: 1, y: 1 }, 'Click this blue button now');
    expect(caption().textContent).toBe('Click this blue');
  });

  it('points at an element: hand at its right-middle, scrolling it into view if off-screen', () => {
    const visible = rectEl({ left: 100, top: 300, width: 200, height: 40 });
    showPointer(visible, 'Click here');
    expect(visible.scrollIntoView).not.toHaveBeenCalled();
    expect(hand().style.left).toBe('304px');
    expect(hand().style.top).toBe('304px'); // 300 + 40/2 - 16

    const offscreen = rectEl({ left: 100, top: 2000, width: 200, height: 40 });
    showPointer(offscreen, 'Click here');
    expect(offscreen.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
  });

  it('points at a screen position', () => {
    showPointer({ x: 420, y: 515 }, 'This line');
    expect(hand().style.left).toBe('424px');
    expect(hand().style.top).toBe('499px'); // 515 - 16
  });

  it('keeps a single host and removes it on hide', () => {
    showPointer({ x: 1, y: 1 }, 'a');
    showPointer({ x: 2, y: 2 }, 'b');
    expect(document.querySelectorAll(`#${HOST_ID}`)).toHaveLength(1);
    hidePointer();
    expect(host()).toBeNull();
    expect(pointerVisible()).toBe(false);
  });

  it('turns off the bobbing animation for reduced motion', () => {
    window.matchMedia = vi.fn(() => ({ matches: true })) as never;
    showPointer({ x: 1, y: 1 }, 'a');
    expect(hand().classList.contains('still')).toBe(true);
  });
});

describe('pointer near the right edge', () => {
  it('flips to point from the left so the hand and caption stay on screen', () => {
    const el = rectEl({ left: 1100, top: 20, width: 80, height: 32 }); // e.g. an avatar menu, viewport is 1200 wide
    showPointer(el, 'Click here');
    expect(hand().textContent).toBe('👉');
    expect(hand().style.left).toBe('1064px'); // 1100 - 4 - 32
    expect(caption().classList.contains('left')).toBe(true);
  });

  it('flips for screen positions near the right edge too, and keeps the hand inside the viewport vertically', () => {
    showPointer({ x: 1180, y: 2 }, 'This');
    expect(hand().textContent).toBe('👉');
    expect(parseInt(hand().style.top, 10)).toBeGreaterThanOrEqual(0);
  });
});
