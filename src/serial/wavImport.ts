export const OSC_LEN = 1024;
export const ENV_LEN = 64;

/** Max sample count for each built-in waveform target (41..46). */
export const BUILTIN_WAVE_MAX: Record<number, number> = {
  41: 2048,
  42: 2048,
  43: 2048,
  44: 1024,
  45: 1024,
  46: 1024,
};

/** Display names for the built-in waveform targets. */
export const BUILTIN_WAVE_NAMES: Record<number, string> = {
  41: 'sin',
  42: 'saw',
  43: 'square',
  44: 'sin²',
  45: 'sin-zero',
  46: 'sin-pos',
};

export function isBuiltinWaveTarget(target: number): boolean {
  return target >= 41 && target <= 46;
}

/**
 * Resample a sample array to an exact length.
 * - longer source: average consecutive buckets (anti-aliased downmix)
 * - shorter source: linear interpolation
 * - equal length: returned as-is
 */
export function resampleToLength(samples: number[], n: number): number[] {
  if (n <= 0) return [];
  const src = samples.length;
  if (src === 0) return new Array(n).fill(0);
  if (src === n) return samples.slice();

  const out = new Array<number>(n);
  if (src > n) {
    // Average buckets: sample i covers [i*src/n, (i+1)*src/n)
    for (let i = 0; i < n; i++) {
      const start = Math.floor((i * src) / n);
      let end = Math.floor(((i + 1) * src) / n);
      if (end <= start) end = start + 1;
      let sum = 0;
      for (let j = start; j < end; j++) sum += samples[j];
      out[i] = sum / (end - start);
    }
    return out;
  }

  // Linear interpolation up to n points.
  const ratio = (src - 1) / (n - 1);
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const lo = Math.floor(pos);
    const hi = Math.min(src - 1, lo + 1);
    const t = pos - lo;
    out[i] = samples[lo] * (1 - t) + samples[hi] * t;
  }
  return out;
}

/**
 * Remove DC offset, peak-normalize to ±1 and clamp to [-1, 1].
 * A silent signal is returned unchanged.
 */
export function normalize(samples: number[]): number[] {
  const n = samples.length;
  if (n === 0) return [];

  let sum = 0;
  for (let i = 0; i < n; i++) sum += samples[i];
  const dc = sum / n;

  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.abs(samples[i] - dc);
    if (v > peak) peak = v;
  }
  const gain = peak > 1e-9 ? 1 / peak : 0;

  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const v = (samples[i] - dc) * gain;
    out[i] = Math.max(-1, Math.min(1, v));
  }
  return out;
}

/**
 * Average multiple channels into a single mono array of the shortest length.
 */
export function downmixToMono(channels: ArrayLike<number>[]): number[] {
  if (channels.length === 0) return [];
  if (channels.length === 1) return Array.from(channels[0]);
  let len = Infinity;
  for (const ch of channels) len = Math.min(len, ch.length);
  const out = new Array<number>(len);
  for (let i = 0; i < len; i++) {
    let sum = 0;
    for (const ch of channels) sum += ch[i];
    out[i] = sum / channels.length;
  }
  return out;
}
