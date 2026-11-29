import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendToPage } from './sendPolicy';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const noReceiver = () => Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
const never = () => new Promise<never>(() => {});

describe('sendToPage', () => {
  it('injects the content script and retries once when it is missing', async () => {
    const send = vi.fn().mockImplementationOnce(noReceiver).mockResolvedValueOnce('ctx');
    const inject = vi.fn(async () => {});
    await expect(sendToPage({ type: 'GET_CONTEXT' }, send, inject)).resolves.toBe('ctx');
    expect(inject).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('a slow page is not mistaken for a missing script: no inject, no resend', async () => {
    const send = vi.fn(never);
    const inject = vi.fn(async () => {});
    const p = sendToPage({ type: 'FILL', fieldId: 'lc1', text: 'x', mode: 'insert' }, send, inject);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(p).resolves.toBeNull();
    expect(inject).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1); // a fill is never sent twice
  });

  it('gives page reading more time than other requests', async () => {
    let resolve!: (v: string) => void;
    const send = vi.fn(() => new Promise<string>((r) => (resolve = r)));
    const p = sendToPage({ type: 'GET_CONTEXT' }, send, vi.fn());
    await vi.advanceTimersByTimeAsync(2500);
    resolve('ctx');
    await expect(p).resolves.toBe('ctx');
  });

  it('returns null when injection is not allowed (browser pages)', async () => {
    const send = vi.fn(noReceiver);
    const inject = vi.fn(async () => { throw new Error('Cannot access a chrome:// URL'); });
    await expect(sendToPage({ type: 'GET_CONTEXT' }, send, inject)).resolves.toBeNull();
  });
});
