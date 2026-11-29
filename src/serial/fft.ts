/**
 * In-place iterative radix-2 Cooley–Tukey FFT.
 * `re`/`im` must have the same power-of-two length (>= 2).
 * `inverse` applies the inverse transform (including 1/N scaling).
 */
export function fft(re: number[], im: number[], inverse = false): void {
  const n = re.length;
  if (n !== im.length) throw new Error('fft: re/im length mismatch');
  if (n < 2 || (n & (n - 1)) !== 0) throw new Error('fft: length must be a power of two >= 2');

  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wRe = Math.cos(ang);
    const wIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let curRe = 1;
      let curIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const aRe = re[i + k];
        const aIm = im[i + k];
        const bRe = re[i + k + len / 2];
        const bIm = im[i + k + len / 2];
        const tRe = bRe * curRe - bIm * curIm;
        const tIm = bRe * curIm + bIm * curRe;
        re[i + k] = aRe + tRe;
        im[i + k] = aIm + tIm;
        re[i + k + len / 2] = aRe - tRe;
        im[i + k + len / 2] = aIm - tIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

/**
 * Magnitude spectrum in dB (normalized to the max bin, floored at `floorDb`).
 * Returns `n/2` bins (DC excluded from the normalization reference is not; DC included).
 */
export function magnitudeSpectrumDb(samples: number[], floorDb = -80): number[] {
  const n = samples.length;
  if (n < 2 || (n & (n - 1)) !== 0) return [];
  const re = samples.slice();
  const im = new Array<number>(n).fill(0);
  fft(re, im, false);

  const half = n / 2;
  const mags = new Array<number>(half);
  let max = 0;
  for (let i = 0; i < half; i++) {
    const m = Math.hypot(re[i], im[i]);
    mags[i] = m;
    if (m > max) max = m;
  }

  const out = new Array<number>(half);
  const ref = max > 0 ? max : 1;
  for (let i = 0; i < half; i++) {
    const db = 20 * Math.log10(mags[i] / ref);
    out[i] = Math.max(floorDb, Number.isFinite(db) ? db : floorDb);
  }
  return out;
}
