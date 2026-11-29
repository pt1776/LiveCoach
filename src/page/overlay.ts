// The pointing hand + short caption, drawn over the page. It lives in its own shadow root so page
// styles can't touch it, never takes clicks (pointer-events: none) and never changes page layout.

export const HOST_ID = 'livecoach-pointer';
const HAND_HALF = 16; // the hand's tip sits at the vertical middle of a ~32 px glyph
const GAP = 4;
const HAND_W = 32;
const ROOM_ON_RIGHT = 140; // hand + a short caption
const MAX_CAPTION_WORDS = 3;

const STYLE = `
  .hand { position: fixed; font-size: 32px; line-height: 32px; transition: left 400ms ease, top 400ms ease;
          filter: drop-shadow(0 2px 3px rgba(0,0,0,.45)); animation: bob 1.2s ease-in-out infinite; user-select: none; }
  .hand.still { animation: none; }
  @keyframes bob { 50% { transform: translate(-5px, -3px); } }
  .caption { position: fixed; font: 600 12px/1.3 system-ui, sans-serif; color: #fff; background: #111827;
             padding: 4px 8px; border-radius: 6px; box-shadow: 0 3px 8px rgba(0,0,0,.35); white-space: nowrap;
             transition: left 400ms ease, top 400ms ease; }
  .caption.left { transform: translateX(-100%); }
`;

let current: { host: HTMLElement; target: Element | { x: number; y: number }; onMove: () => void } | null = null;

interface Anchor {
  x: number; // where the fingertip goes
  y: number;
  flip: boolean; // true: point from the left (👉) because there's no room on the right
}

function place(handEl: HTMLElement, captionEl: HTMLElement, a: Anchor): void {
  const top = Math.max(0, Math.min(window.innerHeight - HAND_HALF * 2, a.y - HAND_HALF));
  handEl.textContent = a.flip ? '👉' : '👈';
  captionEl.classList.toggle('left', a.flip);
  const handLeft = a.flip ? a.x - HAND_W : a.x;
  handEl.style.left = `${Math.round(handLeft)}px`;
  handEl.style.top = `${Math.round(top)}px`;
  captionEl.style.left = `${Math.round(a.flip ? handLeft - 6 : handLeft + 40)}px`;
  captionEl.style.top = `${Math.round(top + HAND_HALF - 11)}px`;
}

function anchorFor(target: Element | { x: number; y: number }): Anchor {
  if (!(target instanceof Element)) {
    const flip = target.x + ROOM_ON_RIGHT > window.innerWidth;
    return { x: flip ? target.x - GAP : target.x + GAP, y: target.y, flip };
  }
  const r = target.getBoundingClientRect();
  const flip = r.right + ROOM_ON_RIGHT > window.innerWidth;
  return { x: flip ? r.left - GAP : r.right + GAP, y: r.top + r.height / 2, flip };
}

/** Shows (or moves) the hand at an element's right-middle edge or at a screen position (viewport px). */
export function showPointer(at: Element | { x: number; y: number }, caption: string): void {
  hidePointer();
  const host = document.createElement('div');
  host.id = HOST_ID;
  Object.assign(host.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483647', contain: 'layout style' });
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${STYLE}</style><div class="hand">👈</div><div class="caption"></div>`;
  const handEl = root.querySelector('.hand') as HTMLElement;
  const captionEl = root.querySelector('.caption') as HTMLElement;
  captionEl.textContent = caption.trim().split(/\s+/).filter(Boolean).slice(0, MAX_CAPTION_WORDS).join(' ');
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) handEl.classList.add('still');

  if (at instanceof Element) {
    const r = at.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) {
      at.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
  place(handEl, captionEl, anchorFor(at));
  document.documentElement.appendChild(host);

  // Follow the element while the page scrolls or resizes.
  let frame = 0;
  const onMove = () => {
    if (!(at instanceof Element) || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      place(handEl, captionEl, anchorFor(at));
    });
  };
  window.addEventListener('scroll', onMove, { passive: true, capture: true });
  window.addEventListener('resize', onMove, { passive: true });
  current = { host, target: at, onMove };
}

export function hidePointer(): void {
  if (!current) return;
  window.removeEventListener('scroll', current.onMove, { capture: true });
  window.removeEventListener('resize', current.onMove);
  current.host.remove();
  current = null;
}

export function pointerVisible(): boolean {
  return current !== null;
}
