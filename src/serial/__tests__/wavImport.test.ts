import { describe, expect, it } from 'vitest';
import { downmixToMono, normalize, resampleToLength } from '../wavImport';

describe('resampleToLength', () => {
  it('averages buckets when the source is longer', () => {
    // 10240 samples of constant 0.5 -> 1024 of 0.5
    const src = new Array(10240).fill(0.5);
    const out = resampleToLength(src, 1024);
    expect(out).toHaveLength(1024);
    expect(out.every((v) => Math.abs(v - 0.5) < 1e-9)).toBe(true);
  });

  it('averages 10 samples per bucket (example)', () => {
    // groups of 10: 0..9 -> 0, 10..19 -> 10, ...
    const src = new Array(20).fill(0).map((_, i) => i);
    const out = resampleToLength(src, 2);
    expect(out).toEqual([4.5, 14.5]);
  });

  it('interpolates when the source is shorter', () => {
    const out = resampleToLength([0, 1], 3);
    expect(out).toEqual([0, 0.5, 1]);
  });

  it('returns a copy at equal length', () => {
    const src = [0.1, 0.2, 0.3];
    const out = resampleToLength(src, 3);
    expect(out).toEqual(src);
    expect(out).not.toBe(src);
  });

  it('handles an empty source', () => {
    expect(resampleToLength([], 4)).toEqual([0, 0, 0, 0]);
  });
});

describe('normalize', () => {
  it('removes DC offset and peaks at ±1', () => {
    const out = normalize([0.2, 0.4, 0.6, 0.8]);
    // DC = 0.5 -> [-0.3, -0.1, 0.1, 0.3], peak 0.3 -> normalized
    expect(out[0]).toBeCloseTo(-1, 5);
    expect(out[3]).toBeCloseTo(1, 5);
    const mean = out.reduce((a, b) => a + b, 0) / out.length;
    expect(mean).toBeCloseTo(0, 5);
  });

  it('returns silence unchanged', () => {
    expect(normalize([0, 0, 0])).toEqual([0, 0, 0]);
  });

  it('clamps within [-1, 1]', () => {
    const out = normalize([-2, 0, 2]);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
  });
});

describe('downmixToMono', () => {
  it('averages stereo channels', () => {
    const out = downmixToMono([
      new Float32Array([1, 0.5, -1]),
      new Float32Array([0, 0.5, 1]),
    ]);
    expect(out).toEqual([0.5, 0.5, 0]);
  });

  it('passes mono through', () => {
    const out = downmixToMono([new Float32Array([0.1, 0.2])]);
    expect(out[0]).toBeCloseTo(0.1, 5);
    expect(out[1]).toBeCloseTo(0.2, 5);
  });
});
