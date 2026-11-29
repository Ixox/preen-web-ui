import { describe, expect, it } from 'vitest';
import { anchorEnds, gaussianSmooth, isAnchored, linearRamp } from '../envOps';

function roughness(s: number[]): number {
  let e = 0;
  for (let i = 1; i < s.length - 1; i++) {
    const d = s[i + 1] - 2 * s[i] + s[i - 1];
    e += d * d;
  }
  return e;
}

describe('linearRamp', () => {
  it('goes from 0 to 1', () => {
    const r = linearRamp(64);
    expect(r).toHaveLength(64);
    expect(r[0]).toBe(0);
    expect(r[63]).toBe(1);
  });

  it('is monotonic', () => {
    const r = linearRamp(10);
    for (let i = 1; i < r.length; i++) expect(r[i]).toBeGreaterThan(r[i - 1]);
  });
});

describe('gaussianSmooth', () => {
  it('leaves endpoints untouched', () => {
    const src: number[] = linearRamp(64).map((_v, i) => (i === 0 ? 0 : i === 63 ? 1 : 0.5));
    const out = gaussianSmooth(src, 2);
    expect(out[0]).toBe(src[0]);
    expect(out[63]).toBe(src[63]);
  });

  it('reduces roughness', () => {
    const src: number[] = linearRamp(64).map((_v, i) => (i % 2 === 0 ? 0.4 : 0.6));
    src[0] = 0;
    src[63] = 1;
    const out = gaussianSmooth(src, 2);
    expect(roughness(out)).toBeLessThan(roughness(src));
  });

  it('keeps values within [0, 1]', () => {
    const src = linearRamp(64).map((_, i) => (i === 32 ? 2 : 0.5));
    const out = gaussianSmooth(src, 3);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
  });
});

describe('anchorEnds', () => {
  it('maps first to 0 and last to 1', () => {
    const src = new Array(64).fill(0).map((_, i) => 0.3 + (i / 63) * 0.4);
    const out = anchorEnds(src);
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[63]).toBeCloseTo(1, 6);
  });

  it('keeps the interior amplitude (no full rescale)', () => {
    // A curve sitting around 0.5 should stay near 0.5 in the middle.
    const src = new Array(64).fill(0).map((_, i) => 0.45 + (i / 63) * 0.1);
    const out = anchorEnds(src);
    expect(out[32]).toBeCloseTo(src[32], 1);
  });

  it('anchors a descending curve without flattening it', () => {
    const src = new Array(64).fill(0).map((_, i) => 1 - i / 63);
    const out = anchorEnds(src);
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[63]).toBeCloseTo(1, 6);
    expect(isAnchored(out)).toBe(true);
  });

  it('turns a flat curve into a ramp', () => {
    const out = anchorEnds(new Array(64).fill(0.5));
    expect(out[0]).toBeCloseTo(0, 6);
    expect(out[63]).toBeCloseTo(1, 6);
  });

  it('clamps to [0, 1]', () => {
    const src = new Array(64).fill(0).map((_, i) => -1 + (i / 63) * 3);
    const out = anchorEnds(src);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
  });
});

describe('isAnchored', () => {
  it('is true for a ramp', () => {
    expect(isAnchored(linearRamp(64))).toBe(true);
  });

  it('is false when the start is not 0', () => {
    const s = linearRamp(64);
    s[0] = 0.2;
    expect(isAnchored(s)).toBe(false);
  });

  it('is false when the end is not 1', () => {
    const s = linearRamp(64);
    s[63] = 0.8;
    expect(isAnchored(s)).toBe(false);
  });
});
