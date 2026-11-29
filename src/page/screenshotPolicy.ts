import type { PageContext } from './context';

const NEEDS_EYES = /\b(this|that|these|those|here|there|line|next|click|where|how do i|how can i|how to|button|menu|screen|page|see|look)\b/i;
const MAX_WIDTH = 1280;

/** Screenshots cost latency, so send one only when the question is about what's on screen. */
export function shouldSendScreenshot(question: string, ctx: PageContext | null): boolean {
  if (!ctx) return true; // no page access: the screenshot is all we have
  if (ctx.selection || ctx.canvasHeavy || ctx.elements.length < 5) return true;
  return NEEDS_EYES.test(question);
}

export function scaledSize(w: number, h: number, max = MAX_WIDTH): { w: number; h: number } {
  if (w <= max) return { w, h };
  return { w: max, h: Math.round((h * max) / w) };
}
