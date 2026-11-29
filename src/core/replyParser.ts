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
const MAX_CAPTION_WORDS = 3;
/** Any of our tags (open or close) ends the spoken part, even if </say> is missing. */
const ANY_TAG = /<\/?(say|show|target|fill|kind|done)\b/i;
const TAG_NAMES = ['say', 'show', 'target', 'fill', 'kind', 'done'];

/** True if text (starting with '<') could still grow into one of our tags. */
function couldBeTag(text: string): boolean {
  const name = text.replace(/^<\/?/, '').toLowerCase();
  return TAG_NAMES.some((t) => t.startsWith(name) || name.startsWith(t));
}

/**
 * Parses Gemini's tagged reply as it streams. push() returns newly available spoken text (<say>),
 * never tag text; end() returns the whole structured reply. Untagged replies are treated as <say>.
 * Tolerates a missing </say>, other tags before <say>, and a code fence around the whole reply.
 */
export class ReplyStreamParser {
  private buf = '';
  private state: 'start' | 'seek' | 'say' | 'untagged' | 'after' = 'start';
  private spokenUpTo = 0; // index in buf up to which spoken text was returned
  private said = '';

  push(chunk: string): string {
    this.buf += chunk;
    if (this.state === 'start') {
      let i = this.buf.search(/\S/);
      if (i === -1) return '';
      if (this.buf.startsWith('```', i)) {
        const nl = this.buf.indexOf('\n', i);
        if (nl === -1) return ''; // wait for the end of the fence line
        i = this.buf.slice(nl + 1).search(/\S/);
        if (i === -1) return '';
        i += nl + 1;
      }
      const rest = this.buf.slice(i);
      if (rest.startsWith('<')) {
        if (OPEN.startsWith(rest) || (rest.length < 8 && couldBeTag(rest) && !rest.includes('>'))) return '';
        this.state = rest.startsWith(OPEN) ? 'say' : 'seek';
        if (this.state === 'say') this.spokenUpTo = i + OPEN.length;
      } else {
        this.state = 'untagged';
        this.spokenUpTo = i;
      }
    }
    if (this.state === 'seek') {
      const open = this.buf.indexOf(OPEN, this.spokenUpTo);
      if (open === -1) return '';
      this.state = 'say';
      this.spokenUpTo = open + OPEN.length;
    }
    if (this.state === 'say' || this.state === 'untagged') return this.speakUntilTag(false);
    return '';
  }

  end(): Reply {
    // Whatever spoken text was held back (unclosed <say>, trailing partial) is still part of say.
    if (this.state === 'say' || this.state === 'untagged') this.speakUntilTag(true);
    const tag = (name: string) => this.buf.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1]?.trim() ?? '';
    const fillMatch = this.buf.match(/<fill(?:\s+mode="(insert|replace)")?>([\s\S]*?)<\/fill>/);
    return {
      say: this.said.trim() || tag('say'),
      show: tag('show'),
      kind: tag('kind') === 'ui' ? 'ui' : 'content',
      target: parseTarget(tag('target')),
      fill: fillMatch ? { text: fillMatch[2]!.trim(), mode: fillMatch[1] === 'insert' ? 'insert' : 'replace' } : null,
      done: /<done\s*\/>/.test(this.buf),
    };
  }

  /** Returns spoken text up to the next tag; at the end of the stream, flushes a held-back partial. */
  private speakUntilTag(final: boolean): string {
    const rest = this.buf.slice(this.spokenUpTo);
    const tag = rest.search(ANY_TAG);
    if (tag !== -1) {
      this.state = 'after';
      return this.emit(this.spokenUpTo + tag);
    }
    let upTo = this.buf.length;
    const lt = rest.lastIndexOf('<');
    if (lt !== -1 && !final && couldBeTag(rest.slice(lt))) upTo = this.spokenUpTo + lt; // might be a tag split across chunks
    const fence = this.buf.lastIndexOf('```');
    if (fence >= this.spokenUpTo && fence < upTo) upTo = fence; // trailing code fence
    return this.emit(upTo);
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
