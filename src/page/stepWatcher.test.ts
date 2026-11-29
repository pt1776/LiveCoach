// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchStep } from './stepWatcher';

const flushMutations = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const addNodes = (n: number, parent: Element = document.body) => {
  for (let i = 0; i < n; i++) parent.appendChild(document.createElement('div'));
};

let stop: (() => void) | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<main><button id="t"><span id="inner">Sell</span></button><div id="other">x</div></main>';
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.useRealTimers();
});

describe('watchStep', () => {
  it('fires "clicked" after the page settles when the target (or something inside it) is clicked', () => {
    const onDone = vi.fn();
    stop = watchStep({ target: document.getElementById('t'), onDone, visible: () => true });
    document.getElementById('other')!.click();
    vi.advanceTimersByTime(1000);
    expect(onDone).not.toHaveBeenCalled();
    document.getElementById('inner')!.click();
    vi.advanceTimersByTime(699);
    expect(onDone).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDone).toHaveBeenCalledWith('clicked');
  });

  it('fires "navigated" when the URL changes (single-page apps)', () => {
    const onDone = vi.fn();
    stop = watchStep({ target: null, onDone, visible: () => true });
    history.pushState({}, '', '/marketplace/create');
    vi.advanceTimersByTime(250 + 700);
    expect(onDone).toHaveBeenCalledWith('navigated');
  });

  it('fires "changed" on a big page change when the target is gone', async () => {
    const onDone = vi.fn();
    const target = document.getElementById('t')!;
    stop = watchStep({ target, onDone, visible: () => true });
    target.remove();
    addNodes(40);
    await flushMutations();
    vi.advanceTimersByTime(700);
    expect(onDone).toHaveBeenCalledWith('changed');
  });

  it('ignores small changes and big changes while the target is still there (feeds, ads)', async () => {
    const onDone = vi.fn();
    stop = watchStep({ target: document.getElementById('t'), onDone, visible: () => true });
    addNodes(5);
    await flushMutations();
    addNodes(60); // a feed loading more posts, target still visible
    await flushMutations();
    vi.advanceTimersByTime(5000);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('fires only once, and stop() disables it', () => {
    const onDone = vi.fn();
    stop = watchStep({ target: document.getElementById('t'), onDone, visible: () => true });
    document.getElementById('t')!.click();
    document.getElementById('t')!.click();
    history.pushState({}, '', '/again');
    vi.advanceTimersByTime(5000);
    expect(onDone).toHaveBeenCalledTimes(1);

    const second = vi.fn();
    const s2 = watchStep({ target: document.getElementById('t'), onDone: second, visible: () => true });
    s2();
    document.getElementById('t')!.click();
    vi.advanceTimersByTime(5000);
    expect(second).not.toHaveBeenCalled();
  });
});
