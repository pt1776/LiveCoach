export type ReplyErrorKind = 'missingApiKey' | 'invalidApiKey' | 'quota' | 'modelNotFound' | 'replyFailed';

/** Maps a Gemini call failure to something the user can act on. */
export function classifyReplyError(err: unknown): ReplyErrorKind {
  const message = err instanceof Error ? err.message : String(err);
  const status = typeof (err as { status?: unknown })?.status === 'number' ? (err as { status: number }).status : undefined;
  if (message === 'missingApiKey') return 'missingApiKey';
  if (/API_KEY_INVALID|API key not valid/i.test(message) || status === 401 || status === 403) return 'invalidApiKey';
  if (status === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota/i.test(message)) return 'quota';
  if (status === 404 || /not found/i.test(message)) return 'modelNotFound';
  return 'replyFailed';
}
