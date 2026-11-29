// Messages between the side panel and the content script. Types only: safe to import from either side.
import type { Target } from '../core/replyParser';

export type ToPage =
  | { type: 'GET_CONTEXT' }
  | { type: 'POINT'; target: Target }
  | { type: 'HIDE_POINTER' }
  | { type: 'FILL'; fieldId: string; text: string; mode: 'insert' | 'replace' }
  | { type: 'UNDO_FILL' }
  | { type: 'WATCH_STEP'; index: number | null }
  | { type: 'STOP_WATCH' };

export type FromPage = { type: 'STEP_DONE'; why: string };

export interface FillReply {
  ok: boolean;
  method: 'value' | 'execCommand' | 'clipboard' | 'failed';
  reason?: string;
}

export const PAGE_MESSAGE_TYPES: ReadonlySet<string> = new Set(['GET_CONTEXT', 'POINT', 'HIDE_POINTER', 'FILL', 'UNDO_FILL', 'WATCH_STEP', 'STOP_WATCH']);
