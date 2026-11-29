// Notices when the user has done the step the coach pointed at, so UI tasks can auto-advance.
// Fires once: on a click on the target, a URL change, or a big page change that removed/hid the target.

export type StepDoneReason = 'clicked' | 'navigated' | 'changed';

const URL_POLL_MS = 250;
const BIG_CHANGE_NODES = 30;
const CHANGE_WINDOW_MS = 1000;

const defaultVisible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

export function watchStep(o: {
  target: Element | null;
  onDone: (why: StepDoneReason) => void;
  settleMs?: number;
  visible?: (el: Element) => boolean;
}): () => void {
  const settleMs = o.settleMs ?? 700;
  const visible = o.visible ?? defaultVisible;
  let fired = false;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;

  const fire = (why: StepDoneReason) => {
    if (fired) return;
    fired = true;
    cleanup();
    // Let the page finish updating before the next screenshot is taken.
    settleTimer = setTimeout(() => o.onDone(why), settleMs);
  };

  const onClick = (e: MouseEvent) => {
    const t = o.target;
    if (t && e.target instanceof Node && (e.target === t || t.contains(e.target))) fire('clicked');
  };
  document.addEventListener('click', onClick, true);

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
    const targetGone = !o.target || !o.target.isConnected || !visible(o.target);
    if (total > BIG_CHANGE_NODES && targetGone) fire('changed');
  });
  observer.observe(document.body, { childList: true, subtree: true });

  function cleanup() {
    document.removeEventListener('click', onClick, true);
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
