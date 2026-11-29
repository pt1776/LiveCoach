import { GoogleGenAI } from '@google/genai';
import { BUILD_GEMINI_KEY, effectiveApiKey } from '../core/envKey';
import type { Settings } from '../core/settings';
import type { HistoryTurn } from '../core/transcript';
import type { ReplyProvider } from './types';

type Part = { text: string } | { inlineData: { mimeType: string; data: string } };
type Content = { role: 'user' | 'model'; parts: Part[] };
export type UserContext = { text: string; imageJpegBase64?: string };

/**
 * Gemini expects alternating roles, so consecutive same-role turns are merged. Page context (and the
 * screenshot) go on the new user turn only; history stays text, so old screenshots are never resent.
 */
export function toContents(history: HistoryTurn[], userText: string, ctx?: UserContext): Content[] {
  const newText = ctx?.text ? `${userText}\n\n${ctx.text}` : userText;
  const merged: { role: 'user' | 'model'; text: string }[] = [];
  for (const turn of [...history, { role: 'user' as const, text: newText }]) {
    const last = merged[merged.length - 1];
    if (last && last.role === turn.role) last.text += '\n' + turn.text;
    else merged.push({ role: turn.role, text: turn.text });
  }
  return merged.map((c, i): Content => {
    const parts: Part[] = [{ text: c.text }];
    if (i === merged.length - 1 && ctx?.imageJpegBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: ctx.imageJpegBase64 } });
    }
    return { role: c.role, parts };
  });
}

export class GeminiReplyProvider implements ReplyProvider {
  private client: GoogleGenAI | null = null;
  private clientKey = '';

  constructor(private getSettings: () => Settings) {}

  async *stream(o: Parameters<ReplyProvider['stream']>[0]): AsyncIterable<string> {
    const settings = this.getSettings();
    const geminiApiKey = effectiveApiKey(settings.geminiApiKey, BUILD_GEMINI_KEY);
    const { textModel } = settings;
    if (!geminiApiKey) throw new Error('missingApiKey');
    if (!this.client || this.clientKey !== geminiApiKey) {
      this.client = new GoogleGenAI({ apiKey: geminiApiKey });
      this.clientKey = geminiApiKey;
    }
    const response = await this.client.models.generateContentStream({
      model: textModel,
      contents: toContents(o.history, o.userText, o.userContext),
      config: { systemInstruction: o.systemPrompt, abortSignal: o.signal },
    });
    for await (const chunk of response) {
      if (o.signal.aborted) return;
      const text = chunk.text;
      if (text) yield text;
    }
  }
}
