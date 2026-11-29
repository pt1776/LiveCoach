// The content script's brain: answers the side panel's requests on the page it runs in.
import { browserLayout, collectContext, elementForIndex, fieldById, type Layout } from './context';
import { insertText } from './insert';
import { hidePointer, showPointer } from './overlay';
import type { FillReply, FromPage, ToPage } from './protocol';
import { watchStep } from './stepWatcher';

export function createPageAgent(o: { send: (m: FromPage) => void; layout?: Layout }) {
  const layout = o.layout ?? browserLayout;
  let hoverEl: Element | null = null;
  let undoLast: (() => void) | null = null;
  let stopWatch: (() => void) | null = null;

  const onMouseMove = (e: MouseEvent) => {
    hoverEl = e.target instanceof Element ? e.target : hoverEl;
  };
  document.addEventListener('mousemove', onMouseMove, { passive: true, capture: true });

  async function handle(msg: ToPage): Promise<unknown> {
    switch (msg.type) {
      case 'GET_CONTEXT':
        return collectContext(document, hoverEl, layout);
      case 'POINT': {
        const t = msg.target;
        if (t.kind === 'element') {
          const el = elementForIndex(t.index);
          if (!el) return false;
          showPointer(el, t.caption);
        } else {
          showPointer({ x: (t.x / 1000) * window.innerWidth, y: (t.y / 1000) * window.innerHeight }, t.caption);
        }
        return true;
      }
      case 'HIDE_POINTER':
        hidePointer();
        return true;
      case 'FILL': {
        const field = fieldById(document, msg.fieldId);
        if (!field) return { ok: false, method: 'failed', reason: 'field gone' } satisfies FillReply;
        const r = await insertText(field, msg.text, msg.mode);
        undoLast = r.ok ? r.undo : null;
        return (r.ok ? { ok: true, method: r.method } : { ok: false, method: r.method, reason: r.reason }) satisfies FillReply;
      }
      case 'UNDO_FILL':
        undoLast?.();
        undoLast = null;
        return true;
      case 'WATCH_STEP': {
        stopWatch?.();
        stopWatch = null;
        const target = msg.index ? elementForIndex(msg.index) : null;
        if (msg.index && !target) return false; // unknown element: don't watch blindly
        stopWatch = watchStep({
          target,
          onDone: (why) => {
            stopWatch = null;
            hidePointer();
            o.send({ type: 'STEP_DONE', why });
          },
        });
        return true;
      }
      case 'STOP_WATCH':
        stopWatch?.();
        stopWatch = null;
        return true;
    }
  }

  return {
    handle,
    dispose() {
      document.removeEventListener('mousemove', onMouseMove, { capture: true });
      stopWatch?.();
      hidePointer();
    },
  };
}
