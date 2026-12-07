export interface SamplePeak {
  min: number;
  max: number;
}

/**
 * Downsample a sample array into `buckets` min/max pairs for plotting.
 * Returns one peak per bucket; each bucket covers an equal slice of the
 * `[start, end)` range (defaults to the whole array).
 */
export function samplePeaks(
  samples: number[],
  buckets: number,
  start = 0,
  end = samples.length,
): SamplePeak[] {
  if (buckets <= 0) return [];
  const n = samples.length;
  const from = Math.max(0, Math.min(n, start));
  const to = Math.max(from, Math.min(n, end));
  const len = to - from;
  if (len === 0) return [];

  const out = new Array<SamplePeak>(buckets);
  const perBucket = len / buckets;

  for (let b = 0; b < buckets; b++) {
    const bStart = from + Math.floor(b * perBucket);
    let bEnd = from + Math.floor((b + 1) * perBucket);
    if (bEnd <= bStart) bEnd = bStart + 1;
    if (bStart >= to) {
      out[b] = { min: 0, max: 0 };
      continue;
    }
    const stop = Math.min(bEnd, to);
    let min = samples[bStart];
    let max = samples[bStart];
    for (let i = bStart + 1; i < stop; i++) {
      const v = samples[i];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    out[b] = { min, max };
  }

  return out;
}
