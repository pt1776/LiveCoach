import { createPageAgent } from '@/src/page/pageAgent';
import { PAGE_MESSAGE_TYPES, type ToPage } from '@/src/page/protocol';

// Runs on every page (top frame). Reads context, draws the hand, watches steps and fills fields
// when the LiveCoach side panel asks.
export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    const w = window as unknown as { __livecoachAgent?: boolean };
    if (w.__livecoachAgent) return; // injected twice (manifest + on-demand)
    w.__livecoachAgent = true;
    const agent = createPageAgent({ send: (m) => void browser.runtime.sendMessage(m).catch(() => {}) });
    browser.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
      const m = msg as ToPage;
      if (!m || !PAGE_MESSAGE_TYPES.has(m.type)) return undefined;
      agent.handle(m).then(sendResponse, (err: unknown) => sendResponse({ error: String(err) }));
      return true; // async response
    });
  },
});
