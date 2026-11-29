import { GoogleGenAI } from '@google/genai';
import { BUILD_GEMINI_KEY, effectiveApiKey } from '../core/envKey';
import type { Settings } from '../core/settings';
import type { HistoryTurn } from '../core/transcript';
import type { ReplyProvider } from './types';

type Content = { role: 'user' | 'model'; parts: { text: string }[] };

/** Gemini expects alternating roles, so consecutive same-role turns are merged. */
export function toContents(history: HistoryTurn[], userText: string): Content[] {
  const out: Content[] = [];
  for (const turn of [...history, { role: 'user' as const, text: userText }]) {
    const last = out[out.length - 1];
    if (last && last.role === turn.role && last.parts[0]) {
      last.parts[0].text += '\n' + turn.text;
    } else {
      out.push({ role: turn.role, parts: [{ text: turn.text }] });
    }
  }
  return out;
}

export class GeminiReplyProvider implements ReplyProvider {
  private client: GoogleGenAI | null = null;
  private clientKey = '';

  constructor(private getSettings: () => Settings) {}

  async *stream(o: { systemPrompt: string; history: HistoryTurn[]; userText: string; signal: AbortSignal }): AsyncIterable<string> {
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
      contents: toContents(o.history, o.userText),
      config: { systemInstruction: o.systemPrompt, abortSignal: o.signal },
    });
    for await (const chunk of response) {
      if (o.signal.aborted) return;
      const text = chunk.text;
      if (text) yield text;
    }
  }
}
