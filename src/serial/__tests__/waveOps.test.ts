import { describe, expect, it } from 'vitest';
import {
  bandLimitLoop,
  loopByAmount,
  softLowpass,
  softenByAmount,
  spectralTilt,
  tiltByAmount,
} from '../waveOps';
import { fft } from '../fft';

function highEnergy(s: number[]): number {
  // Simple high-frequency energy proxy: sum of squared second differences.
  let e = 0;
  for (let i = 1; i < s.length - 1; i++) {
    const d = s[i + 1] - 2 * s[i] + s[i - 1];
    e += d * d;
  }
  return e;
}

/** Energy in bins strictly above `keep` (positive side), via FFT. */
function energyAbove(s: number[], keep: number): number {
  const n = s.length;
  const re = s.slice();
  const im = new Array<number>(n).fill(0);
  fft(re, im, false);
  let e = 0;
  for (let k = keep + 1; k < n / 2; k++) e += re[k] * re[k] + im[k] * im[k];
  return e;
}

function sawtooth(n: number): number[] {
  return new Array(n).fill(0).map((_, i) => (2 * i) / n - 1);
}

describe('bandLimitLoop', () => {
  it('preserves length and clamps to [-1, 1]', () => {
    const out = bandLimitLoop(sawtooth(1024), 100);
    expect(out).toHaveLength(1024);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
  });

  it('removes energy above the kept harmonic range', () => {
    const src = sawtooth(1024);
    const out = bandLimitLoop(src, 128);
    // Above the cutoff the spectrum should be negligible compared to input.
    expect(energyAbove(out, 128)).toBeLessThan(energyAbove(src, 128) * 1e-6);
  });

  it('stronger band-limiting removes more high-frequency energy', () => {
    const src = sawtooth(1024);
    const light = bandLimitLoop(src, 461);
    const strong = bandLimitLoop(src, 128);
    expect(highEnergy(strong)).toBeLessThan(highEnergy(light));
  });

  it('keeps a pure sine essentially intact', () => {
    const n = 64;
    const src = new Array(n).fill(0).map((_, i) => Math.sin((2 * Math.PI * 3 * i) / n));
    const out = bandLimitLoop(src, 20);
    for (let i = 0; i < n; i++) expect(out[i]).toBeCloseTo(src[i], 5);
  });

  it('produces a band-limited, periodic table (equal at both ends of the period)', () => {
    // A signal built from a few low harmonics is periodic and must round-trip
    // through band-limiting unchanged at the seam.
    const n = 1024;
    const src = new Array(n).fill(0).map(
      (_, i) => 0.4 * Math.sin((2 * Math.PI * 2 * i) / n) + 0.3 * Math.cos((2 * Math.PI * 5 * i) / n),
    );
    const out = bandLimitLoop(src, 100);
    expect(Math.abs(out[0] - out[n - 1])).toBeLessThan(0.02);
  });

  it('guards non power-of-two input', () => {
    const src = [0, 1, 0];
    expect(bandLimitLoop(src, 1)).toEqual(src);
  });
});

describe('loopByAmount', () => {
  it('light changes less than strong', () => {
    const src = sawtooth(1024);
    const light = loopByAmount(src, 'light');
    const strong = loopByAmount(src, 'strong');
    expect(highEnergy(strong)).toBeLessThan(highEnergy(light));
  });
});

describe('softLowpass', () => {
  const n = 1024;
  const src = sawtooth(n);

  it('attenuates highs while keeping lows', () => {
    const out = softLowpass(src, 0.25, 0.15);
    // Energy above 40% of Nyquist should be much lower than the input.
    expect(energyAbove(out, Math.floor(0.4 * n / 2))).toBeLessThan(
      energyAbove(src, Math.floor(0.4 * n / 2)) * 0.05,
    );
    // Low-frequency energy (below 10% of Nyquist) is largely preserved.
    expect(energyAbove(out, 0)).toBeGreaterThan(0);
  });

  it('gentle keeps more highs than dark', () => {
    const gentle = softenByAmount(src, 'gentle');
    const dark = softenByAmount(src, 'dark');
    const cut = Math.floor(0.3 * n / 2);
    expect(energyAbove(dark, cut)).toBeLessThan(energyAbove(gentle, cut));
  });

  it('preserves length and stays within [-1, 1]', () => {
    const out = softenByAmount(src, 'warm');
    expect(out).toHaveLength(n);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(-1);
  });
});

describe('spectralTilt', () => {
  it('rolls off highs with a negative slope', () => {
    const n = 1024;
    const src = new Array(n).fill(0).map(
      (_, i) =>
        Math.sin((2 * Math.PI * 2 * i) / n) + 0.5 * Math.sin((2 * Math.PI * 100 * i) / n),
    );
    const out = spectralTilt(src, -12);
    const binMag = (sig: number[], k: number) => {
      const re = sig.slice();
      const im = new Array<number>(n).fill(0);
      fft(re, im, false);
      return Math.hypot(re[k], im[k]);
    };
    const lowRatio = binMag(out, 2) / binMag(src, 2);
    const highRatio = binMag(out, 100) / binMag(src, 100);
    // The high harmonic is attenuated much more than the low one.
    expect(highRatio).toBeLessThan(lowRatio);
    expect(highRatio).toBeLessThan(0.01);
  });

  it('keeps a pure fundamental essentially unchanged', () => {
    const n = 64;
    const src = new Array(n).fill(0).map((_, i) => Math.sin((2 * Math.PI * i) / n));
    const out = spectralTilt(src, -12);
    for (let i = 0; i < n; i++) expect(out[i]).toBeCloseTo(src[i], 2);
  });
});

describe('softenByAmount extra', () => {
  it('extra removes more high energy than warm and dark', () => {
    const n = 1024;
    const src = sawtooth(n);
    const cut = Math.floor(0.2 * n / 2);
    const warm = softenByAmount(src, 'warm');
    const dark = softenByAmount(src, 'dark');
    const extra = softenByAmount(src, 'extra');
    expect(energyAbove(extra, cut)).toBeLessThan(energyAbove(warm, cut));
    expect(energyAbove(extra, cut)).toBeLessThan(energyAbove(dark, cut));
  });
});

describe('tiltByAmount', () => {
  it('stronger tilt attenuates highs more', () => {
    const n = 1024;
    const src = new Array(n).fill(0).map(
      (_, i) =>
        Math.sin((2 * Math.PI * 2 * i) / n) + 0.5 * Math.sin((2 * Math.PI * 120 * i) / n),
    );
    const binMag = (sig: number[], k: number) => {
      const re = sig.slice();
      const im = new Array<number>(n).fill(0);
      fft(re, im, false);
      return Math.hypot(re[k], im[k]);
    };
    const gentle = tiltByAmount(src, 'gentle');
    const strong = tiltByAmount(src, 'strong');
    expect(binMag(strong, 120) / binMag(src, 120)).toBeLessThan(
      binMag(gentle, 120) / binMag(src, 120),
    );
  });
});
