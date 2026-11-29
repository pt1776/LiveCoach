/** Collects Float32 audio blocks and returns 16-bit PCM frames of a fixed length (as Porcupine needs). */
export class FrameAssembler {
  private buf: Int16Array;
  private filled = 0;

  constructor(private frameLength: number) {
    this.buf = new Int16Array(frameLength);
  }

  push(block: Float32Array): Int16Array[] {
    const out: Int16Array[] = [];
    for (let i = 0; i < block.length; i++) {
      const s = Math.max(-1, Math.min(1, block[i]!));
      this.buf[this.filled++] = s < 0 ? Math.round(s * 32768) : Math.round(s * 32767);
      if (this.filled === this.frameLength) {
        out.push(this.buf);
        this.buf = new Int16Array(this.frameLength);
        this.filled = 0;
      }
    }
    return out;
  }
}
