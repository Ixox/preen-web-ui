import { describe, expect, it } from 'vitest';
import { fft, magnitudeSpectrumDb } from '../fft';

describe('fft', () => {
  it('round-trips to the original signal', () => {
    const n = 16;
    const src = new Array(n).fill(0).map((_, i) => Math.sin((2 * Math.PI * i) / n) + 0.3);
    const re = src.slice();
    const im = new Array<number>(n).fill(0);
    fft(re, im, false);
    fft(re, im, true);
    for (let i = 0; i < n; i++) expect(re[i]).toBeCloseTo(src[i], 9);
    for (let i = 0; i < n; i++) expect(im[i]).toBeCloseTo(0, 9);
  });

  it('detects a single sine bin', () => {
    const n = 64;
    const k = 5;
    const src = new Array(n).fill(0).map((_, i) => Math.sin((2 * Math.PI * k * i) / n));
    const re = src.slice();
    const im = new Array<number>(n).fill(0);
    fft(re, im, false);
    const mags = new Array(n).fill(0).map((_, i) => Math.hypot(re[i], im[i]));
    let peak = 0;
    for (let i = 1; i < n / 2; i++) if (mags[i] > mags[peak]) peak = i;
    expect(peak).toBe(k);
  });

  it('rejects non power-of-two lengths', () => {
    expect(() => fft([0, 0, 0], [0, 0, 0])).toThrow();
  });
});

describe('magnitudeSpectrumDb', () => {
  it('returns half-length bins, peak near 0 dB', () => {
    const n = 64;
    const src = new Array(n).fill(0).map((_, i) => Math.sin((2 * Math.PI * 4 * i) / n));
    const db = magnitudeSpectrumDb(src, -80);
    expect(db).toHaveLength(n / 2);
    expect(Math.max(...db)).toBeCloseTo(0, 5);
  });

  it('returns [] for invalid lengths', () => {
    expect(magnitudeSpectrumDb([1, 2, 3])).toEqual([]);
  });
});
