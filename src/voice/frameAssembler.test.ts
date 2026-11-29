import { describe, expect, it } from 'vitest';
import { FrameAssembler } from './frameAssembler';

describe('FrameAssembler', () => {
  it('emits Int16 frames of the requested length across block boundaries', () => {
    const a = new FrameAssembler(4);
    expect(a.push(new Float32Array([0, 0.5, 1]))).toEqual([]);
    const frames = a.push(new Float32Array([-1, 2, -2, 0.25, 0, 0]));
    expect(frames).toHaveLength(2);
    expect(Array.from(frames[0]!)).toEqual([0, 16384, 32767, -32768]);
    expect(Array.from(frames[1]!)).toEqual([32767, -32768, 8192, 0]);
    expect(a.push(new Float32Array([0, 0]))).toHaveLength(0); // 1 leftover + 2 = 3
    expect(a.push(new Float32Array([0]))).toHaveLength(1);
  });
});
