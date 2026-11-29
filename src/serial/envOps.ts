/**
 * Envelope helper operations. Envelopes are 64 samples with values in [0, 1]
 * and are expected to start at 0 and end at 1.
 */

/** A clean linear ramp from 0 to 1 (the "Clear" baseline for envelopes). */
export function linearRamp(n: number): number[] {
  if (n <= 0) return [];
  if (n === 1) return [0];
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = i / (n - 1);
  return out;
}

function gaussianKernel(sigma: number): number[] {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const size = radius * 2 + 1;
  const kernel = new Array<number>(size);
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const x = i - radius;
    const v = Math.exp(-(x * x) / (2 * sigma * sigma));
    kernel[i] = v;
    sum += v;
  }
  for (let i = 0; i < size; i++) kernel[i] /= sum;
  return kernel;
}

/**
 * Gaussian blur of the interior samples. The first and last samples are left
 * untouched so smoothing never changes whether the envelope is anchored.
 */
export function gaussianSmooth(samples: number[], sigma: number): number[] {
  const n = samples.length;
  if (n < 3 || sigma <= 0) return samples.slice();

  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length - 1) / 2;
  const out = samples.slice();

  for (let i = 1; i < n - 1; i++) {
    let acc = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = Math.min(n - 1, Math.max(0, i + k));
      acc += samples[j] * kernel[k + radius];
    }
    out[i] = Math.max(0, Math.min(1, acc));
  }
  return out;
}

/**
 * Nudge the curve so its first sample is 0 and its last sample is 1 by adding a
 * linear correction ramp, without rescaling the whole curve. The interior keeps
 * its amplitude; the endpoints are pulled exactly onto 0 and 1, then clamped.
 * A flat curve naturally becomes a linear ramp.
 */
export function anchorEnds(samples: number[]): number[] {
  const n = samples.length;
  if (n === 0) return [];
  if (n === 1) return [0];

  const first = samples[0];
  const last = samples[n - 1];
  const deltaStart = 0 - first;
  const deltaEnd = 1 - last;

  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const v = samples[i] + deltaStart * (1 - t) + deltaEnd * t;
    out[i] = Math.max(0, Math.min(1, v));
  }
  return out;
}

/** True when the envelope starts at 0 and ends at 1 within `eps`. */
export function isAnchored(samples: number[], eps = 1e-3): boolean {
  if (samples.length < 2) return false;
  return Math.abs(samples[0]) <= eps && Math.abs(samples[samples.length - 1] - 1) <= eps;
}
