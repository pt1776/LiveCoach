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
    stop = watchStep({ target: document.getElementById('t'), onDone });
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
    stop = watchStep({ target: null, onDone });
    history.pushState({}, '', '/marketplace/create');
    vi.advanceTimersByTime(250 + 700);
    expect(onDone).toHaveBeenCalledWith('navigated');
  });

  it('fires "changed" on a big page change when the target is gone', async () => {
    const onDone = vi.fn();
    const target = document.getElementById('t')!;
    stop = watchStep({ target, onDone });
    target.remove();
    addNodes(40);
    await flushMutations();
    vi.advanceTimersByTime(700);
    expect(onDone).toHaveBeenCalledWith('changed');
  });

  it('ignores small changes and big changes while the target is still there (feeds, ads)', async () => {
    const onDone = vi.fn();
    stop = watchStep({ target: document.getElementById('t'), onDone });
    addNodes(5);
    await flushMutations();
    addNodes(60); // a feed loading more posts, target still visible
    await flushMutations();
    vi.advanceTimersByTime(5000);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('fires only once, and stop() disables it', () => {
    const onDone = vi.fn();
    stop = watchStep({ target: document.getElementById('t'), onDone });
    document.getElementById('t')!.click();
    document.getElementById('t')!.click();
    history.pushState({}, '', '/again');
    vi.advanceTimersByTime(5000);
    expect(onDone).toHaveBeenCalledTimes(1);

    const second = vi.fn();
    const s2 = watchStep({ target: document.getElementById('t'), onDone: second });
    s2();
    document.getElementById('t')!.click();
    vi.advanceTimersByTime(5000);
    expect(second).not.toHaveBeenCalled();
  });
});

describe('watchStep on busy pages', () => {
  it('with no element target, ignores page churn and only accepts navigation', async () => {
    const onDone = vi.fn();
    stop = watchStep({ target: null, onDone });
    addNodes(80);
    await flushMutations();
    vi.advanceTimersByTime(2000);
    expect(onDone).not.toHaveBeenCalled();
    history.pushState({}, '', '/next-step');
    vi.advanceTimersByTime(1000);
    expect(onDone).toHaveBeenCalledWith('navigated');
  });

  it('counts a big change only when the target is removed or hidden, not merely scrolled away', async () => {
    const onDone = vi.fn();
    const target = document.getElementById('t')!;
    target.getBoundingClientRect = () => ({ top: -500, bottom: -460, left: 0, right: 100, width: 100, height: 40 }) as DOMRect; // scrolled off-screen
    stop = watchStep({ target, onDone });
    addNodes(60);
    await flushMutations();
    vi.advanceTimersByTime(2000);
    expect(onDone).not.toHaveBeenCalled();
    target.style.display = 'none';
    addNodes(40);
    await flushMutations();
    vi.advanceTimersByTime(1000);
    expect(onDone).toHaveBeenCalledWith('changed');
  });
});

describe('watchStep on a text field', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main><input id="q" placeholder="Search Marketplace"><textarea id="ta"></textarea></main>';
  });

  it('clicking into the field to type is not the end of the step', () => {
    const onDone = vi.fn();
    stop = watchStep({ target: document.getElementById('q'), onDone });
    document.getElementById('q')!.click();
    vi.advanceTimersByTime(3000);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('pressing Enter in the field ends the step', () => {
    const onDone = vi.fn();
    const q = document.getElementById('q') as HTMLInputElement;
    stop = watchStep({ target: q, onDone });
    q.value = 'Honda Pilot';
    q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    vi.advanceTimersByTime(700);
    expect(onDone).toHaveBeenCalledWith('submitted');
  });

  it('leaving the field after typing ends the step; leaving it empty does not', () => {
    const onDone = vi.fn();
    const q = document.getElementById('q') as HTMLInputElement;
    stop = watchStep({ target: q, onDone });
    q.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    vi.advanceTimersByTime(2000);
    expect(onDone).not.toHaveBeenCalled();
    q.value = 'Honda Pilot';
    q.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    vi.advanceTimersByTime(700);
    expect(onDone).toHaveBeenCalledWith('typed');
  });

  it('Enter in a multi-line field is just a new line', () => {
    const onDone = vi.fn();
    const ta = document.getElementById('ta') as HTMLTextAreaElement;
    stop = watchStep({ target: ta, onDone });
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    vi.advanceTimersByTime(2000);
    expect(onDone).not.toHaveBeenCalled();
  });
});
