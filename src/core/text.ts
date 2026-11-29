/** Removes common markdown so text reads and sounds natural. */
export function stripMarkdown(s: string): string {
  return s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1') // [text](url) -> text
    .replace(/`([^`]*)`/g, '$1') // inline code
    .replace(/\*\*([^*]+)\*\*/g, '$1') // bold
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '') // headings
    .replace(/^\s*[-*+]\s+/gm, '') // bullets
    .replace(/^\s*\d+\.\s+/gm, '') // numbered lists
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2') // *italic*
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1$2'); // _italic_
}

const ABBREVIATIONS = ['e.g.', 'i.e.', 'etc.', 'vs.', 'mr.', 'mrs.', 'ms.', 'dr.', 'st.'];

/** Accumulates streamed text and returns sentences as soon as they are complete. */
export class SentenceChunker {
  private buf = '';

  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    let start = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const ch = this.buf[i];
      if (ch !== '.' && ch !== '?' && ch !== '!') continue;
      const next = this.buf[i + 1];
      if (next === undefined || !/\s/.test(next)) continue; // need following whitespace
      if (ch === '.') {
        const before = this.buf.slice(start, i + 1).toLowerCase();
        if (ABBREVIATIONS.some((a) => before.endsWith(' ' + a) || before === a)) continue;
      }
      const sentence = this.buf.slice(start, i + 1).trim();
      if (sentence) out.push(sentence);
      start = i + 1;
    }
    this.buf = this.buf.slice(start);
    return out;
  }

  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = '';
    return rest ? [rest] : [];
  }
}
