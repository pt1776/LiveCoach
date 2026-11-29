// Side-panel side of the page connection: talks to the content script in the active tab and takes screenshots.
import type { Target } from '../core/replyParser';
import type { PageContext } from './context';
import type { FillReply, FromPage, ToPage } from './protocol';
import { scaledSize } from './screenshotPolicy';

export interface TabBridge {
  /** null when the page can't be read (chrome:// pages, the Web Store, etc.). */
  context(): Promise<PageContext | null>;
  /** Base64 JPEG of the visible tab, at most 1280 px wide; null if not allowed. */
  screenshot(): Promise<string | null>;
  point(t: Target): Promise<boolean>;
  hidePointer(): Promise<void>;
  fill(fieldId: string, text: string, mode: 'insert' | 'replace'): Promise<FillReply>;
  undoFill(): Promise<void>;
  watchStep(index: number | null, onDone: () => void): Promise<void>;
  stopWatch(): Promise<void>;
}

const TIMEOUT_MS = 1500;

const withTimeout = <T,>(p: Promise<T>, ms = TIMEOUT_MS): Promise<T> =>
  Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

async function activeTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function createTabBridge(): TabBridge {
  let watching: { tabId: number; onDone: () => void } | null = null;

  browser.runtime.onMessage.addListener((msg: unknown, sender) => {
    const m = msg as FromPage;
    if (m?.type === 'STEP_DONE' && watching && sender.tab?.id === watching.tabId) {
      const { onDone } = watching;
      watching = null;
      onDone();
    }
    return undefined;
  });

  /** Sends to the content script, injecting it once if the tab was opened before the extension loaded. */
  async function send<T>(msg: ToPage): Promise<T | null> {
    const tab = await activeTab();
    if (!tab?.id) return null;
    try {
      return await withTimeout(browser.tabs.sendMessage(tab.id, msg) as Promise<T>);
    } catch {
      try {
        await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['content-scripts/content.js'] });
        return await withTimeout(browser.tabs.sendMessage(tab.id, msg) as Promise<T>);
      } catch (err) {
        console.info('[page] no access to this tab', err);
        return null;
      }
    }
  }

  return {
    context: () => send<PageContext>({ type: 'GET_CONTEXT' }),
    async screenshot() {
      try {
        const tab = await activeTab();
        if (!tab?.windowId) return null;
        const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 70 });
        const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
        const { w, h } = scaledSize(bitmap.width, bitmap.height);
        const canvas = new OffscreenCanvas(w, h);
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
        return blobToBase64(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 }));
      } catch (err) {
        console.info('[page] screenshot not available', err);
        return null;
      }
    },
    point: async (t) => (await send<boolean>({ type: 'POINT', target: t })) === true,
    hidePointer: async () => void (await send({ type: 'HIDE_POINTER' })),
    fill: async (fieldId, text, mode) =>
      (await send<FillReply>({ type: 'FILL', fieldId, text, mode })) ?? { ok: false, method: 'failed', reason: 'no access to this page' },
    undoFill: async () => void (await send({ type: 'UNDO_FILL' })),
    async watchStep(index, onDone) {
      const tab = await activeTab();
      if (!tab?.id) return;
      watching = { tabId: tab.id, onDone };
      await send({ type: 'WATCH_STEP', index });
    },
    async stopWatch() {
      watching = null;
      await send({ type: 'STOP_WATCH' });
    },
  };
}
