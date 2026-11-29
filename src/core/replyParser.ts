export type Target =
  | { kind: 'element'; index: number; caption: string }
  | { kind: 'point'; x: number; y: number; caption: string }; // x, y normalized 0–1000

export interface Reply {
  say: string;
  show: string;
  kind: 'ui' | 'content';
  target: Target | null;
  fill: { text: string; mode: 'insert' | 'replace' } | null;
  done: boolean;
}

const OPEN = '<say>';
const CLOSE = '</say>';
const MAX_CAPTION_WORDS = 3;

/** Length of the longest suffix of `text` that is a prefix of `token` (a tag that may be split across chunks). */
function partialSuffix(text: string, token: string): number {
  for (let n = Math.min(token.length - 1, text.length); n > 0; n--) {
    if (token.startsWith(text.slice(-n))) return n;
  }
  return 0;
}

/**
 * Parses Gemini's tagged reply as it streams. push() returns newly available spoken text (<say>),
 * never tag text; end() returns the whole structured reply. Untagged replies are treated as <say>.
 */
export class ReplyStreamParser {
  private buf = '';
  private state: 'start' | 'say' | 'untagged' | 'after' = 'start';
  private sayStart = 0; // index in buf where spoken text begins
  private spokenUpTo = 0; // index in buf up to which text was returned
  private said = '';

  push(chunk: string): string {
    this.buf += chunk;
    if (this.state === 'start') {
      const trimmed = this.buf.trimStart();
      if (!trimmed) return '';
      const lead = this.buf.length - trimmed.length;
      if (trimmed.startsWith(OPEN)) {
        this.state = 'say';
        this.sayStart = this.spokenUpTo = lead + OPEN.length;
      } else if (OPEN.startsWith(trimmed)) {
        return ''; // could still become <say>
      } else if (trimmed.startsWith('<')) {
        this.state = 'after'; // some other tag first: nothing to speak
      } else {
        this.state = 'untagged';
        this.sayStart = this.spokenUpTo = lead;
      }
    }
    if (this.state === 'say') {
      const close = this.buf.indexOf(CLOSE, this.sayStart);
      if (close !== -1) {
        this.state = 'after';
        return this.emit(close);
      }
      return this.emit(this.buf.length - partialSuffix(this.buf, CLOSE));
    }
    if (this.state === 'untagged') {
      const tag = this.buf.indexOf('<', this.spokenUpTo);
      if (tag !== -1) {
        // Hold back a possible tag; a confirmed tag ends the spoken part.
        if (/^<\/?[a-z]/i.test(this.buf.slice(tag, tag + 3)) || this.buf.length - tag < 3) {
          if (/^<\/?[a-z]/i.test(this.buf.slice(tag, tag + 3))) this.state = 'after';
          return this.emit(tag);
        }
      }
      return this.emit(this.buf.length);
    }
    return '';
  }

  end(): Reply {
    // Whatever spoken text was held back (unclosed <say>, trailing partial) is still part of `say`.
    if (this.state === 'say' || this.state === 'untagged') this.emit(this.buf.length);
    const tag = (name: string) => this.buf.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? '';
    const fillMatch = this.buf.match(/<fill(?:\s+mode="(insert|replace)")?>([\s\S]*?)<\/fill>/);
    return {
      say: this.said.trim(),
      show: tag('show'),
      kind: tag('kind') === 'ui' ? 'ui' : 'content',
      target: parseTarget(tag('target')),
      fill: fillMatch ? { text: fillMatch[2]!.trim(), mode: fillMatch[1] === 'insert' ? 'insert' : 'replace' } : null,
      done: /<done\s*\/>/.test(this.buf),
    };
  }

  private emit(upTo: number): string {
    if (upTo <= this.spokenUpTo) return '';
    const text = this.buf.slice(this.spokenUpTo, upTo);
    this.spokenUpTo = upTo;
    this.said += text;
    return text;
  }
}

function parseTarget(raw: string): Target | null {
  if (!raw) return null;
  const [where = '', captionRaw = ''] = raw.split('|');
  const caption = captionRaw.trim().split(/\s+/).filter(Boolean).slice(0, MAX_CAPTION_WORDS).join(' ');
  const point = where.trim().match(/^point:\s*(\d+)\s*,\s*(\d+)$/i);
  if (point) return { kind: 'point', x: Math.min(1000, +point[1]!), y: Math.min(1000, +point[2]!), caption };
  if (/^\d+$/.test(where.trim())) return { kind: 'element', index: +where.trim(), caption };
  return null;
}
