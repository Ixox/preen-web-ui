import { fft } from './fft';

export const LOOP_STEPS = { light: 0.9, medium: 0.5, strong: 0.25 } as const;
export type LoopAmount = keyof typeof LOOP_STEPS;

/**
 * Make a sample table loop seamlessly by band-limiting it with a circular FFT:
 * keep only the lowest `keepHarmonics` positive-frequency bins (and their
 * negative mirrors), zero the rest, and transform back. The result is periodic
 * by construction (continuous value and slope at the seam) and band-limited.
 *
 * `samples` length must be a power of two (>= 2). The output has the same length
 * and is clamped to [-1, 1].
 */
export function bandLimitLoop(samples: number[], keepHarmonics: number): number[] {
  const n = samples.length;
  if (n < 2 || (n & (n - 1)) !== 0) return samples.slice();

  const half = n / 2;
  const keep = Math.max(1, Math.min(half - 1, Math.round(keepHarmonics)));

  const re = samples.slice();
  const im = new Array<number>(n).fill(0);
  fft(re, im, false);

  // Keep DC (0), low positive bins [1..keep] and their negative mirrors.
  for (let k = keep + 1; k < n - keep; k++) {
    re[k] = 0;
    im[k] = 0;
  }

  fft(re, im, true);

  // Scaling is linear, so it preserves the band-limited spectrum. Hard clamping
  // would reintroduce harmonics, so instead normalize only if we overshoot ±1.
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(re[i]);
    if (v > peak) peak = v;
  }
  const gain = peak > 1 ? 1 / peak : 1;

  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    out[i] = re[i] * gain;
  }
  return out;
}

/**
 * Band-limit using a named amount: fraction of the available harmonics.
 * Light = 90%, Medium = 50%, Strong = 25% (of n/2 bins).
 */
export function loopByAmount(samples: number[], amount: LoopAmount): number[] {
  const keep = (samples.length / 2) * LOOP_STEPS[amount];
  return bandLimitLoop(samples, keep);
}

export const SOFTEN_PRESETS = {
  gentle: { cornerFrac: 0.75, transitionFrac: 0.25 },
  warm: { cornerFrac: 0.5, transitionFrac: 0.2 },
  dark: { cornerFrac: 0.25, transitionFrac: 0.15 },
  extra: { cornerFrac: 0.12, transitionFrac: 0.1 },
} as const;
export type SoftenAmount = keyof typeof SOFTEN_PRESETS;

/**
 * Apply a per-bin gain to the positive-frequency half (0..n/2-1) and mirror it
 * onto the negative half, then transform back. Gain is a pure function of the
 * normalized bin position `u = k / (n/2)`.
 */
function applySpectralGain(
  samples: number[],
  gainAt: (u: number) => number,
): number[] {
  const n = samples.length;
  if (n < 2 || (n & (n - 1)) !== 0) return samples.slice();

  const re = samples.slice();
  const im = new Array<number>(n).fill(0);
  fft(re, im, false);

  const half = n / 2;
  for (let k = 1; k < half; k++) {
    const g = gainAt(k / half);
    re[k] *= g;
    im[k] *= g;
    re[n - k] *= g;
    im[n - k] *= g;
  }

  fft(re, im, true);

  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(re[i]);
    if (v > peak) peak = v;
  }
  const scale = peak > 1 ? 1 / peak : 1;

  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = re[i] * scale;
  return out;
}

/**
 * Soft low-pass: unity below `cornerFrac` of Nyquist, a raised-cosine fade over
 * `transitionFrac`, then silence. Unlike a brickwall, the smooth transition
 * avoids time-domain ringing.
 */
export function softLowpass(
  samples: number[],
  cornerFrac: number,
  transitionFrac: number,
): number[] {
  const corner = Math.max(0.01, Math.min(0.99, cornerFrac));
  const transition = Math.max(0.01, Math.min(1, transitionFrac));
  const start = Math.max(0, corner - transition / 2);
  const end = Math.min(1, corner + transition / 2);
  const width = Math.max(1e-6, end - start);

  return applySpectralGain(samples, (u) => {
    if (u <= start) return 1;
    if (u >= end) return 0;
    const t = (u - start) / width;
    return 0.5 * (1 + Math.cos(Math.PI * t));
  });
}

/** Soft low-pass using a named strength (Gentle / Warm / Dark / Extra). */
export function softenByAmount(samples: number[], amount: SoftenAmount): number[] {
  const preset = SOFTEN_PRESETS[amount];
  return softLowpass(samples, preset.cornerFrac, preset.transitionFrac);
}

export const TILT_PRESETS = {
  gentle: -3,
  medium: -6,
  strong: -12,
} as const;
export type TiltAmount = keyof typeof TILT_PRESETS;

/** Spectral tilt using a named strength (Gentle -3 / Medium -6 / Strong -12 dB/oct). */
export function tiltByAmount(samples: number[], amount: TiltAmount): number[] {
  return spectralTilt(samples, TILT_PRESETS[amount]);
}

/**
 * Spectral tilt: a constant slope in dB per octave across the whole spectrum.
 * `dbPerOctave` is negative to roll off highs (e.g. -6), positive to brighten.
 * The fundamental (first bin) is the 0 dB reference.
 */
export function spectralTilt(samples: number[], dbPerOctave: number): number[] {
  const n = samples.length;
  if (n < 4) return samples.slice();
  const half = n / 2;
  return applySpectralGain(samples, (u) => {
    if (u <= 0) return 1;
    const octaves = Math.log2(Math.max(1, u * half) / 1);
    return Math.pow(10, (dbPerOctave * octaves) / 20);
  });
}
