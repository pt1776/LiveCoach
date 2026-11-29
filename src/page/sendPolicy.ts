import type { ToPage } from './protocol';

const CONTEXT_TIMEOUT_MS = 3000; // reading a heavy page (Facebook, Docs) can take a while
const DEFAULT_TIMEOUT_MS = 1500;

const NO_RECEIVER = /Receiving end does not exist|Could not establish connection/i;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
}

/**
 * Sends one request to the content script. Only a missing content script (tab opened before the
 * extension loaded) triggers inject-and-retry; a slow page just returns null, and nothing is resent,
 * so a fill can never be typed twice. Returns null when the page can't be reached.
 */
export async function sendToPage<T>(msg: ToPage, send: (m: ToPage) => Promise<T>, inject: () => Promise<void>): Promise<T | null> {
  const ms = msg.type === 'GET_CONTEXT' ? CONTEXT_TIMEOUT_MS : DEFAULT_TIMEOUT_MS;
  try {
    return await withTimeout(send(msg), ms);
  } catch (err) {
    if (!(err instanceof Error) || !NO_RECEIVER.test(err.message)) return null;
  }
  try {
    await inject();
    return await withTimeout(send(msg), ms);
  } catch {
    return null; // e.g. chrome:// pages and the Web Store can't be scripted
  }
}
