export type RampDirection = 'up' | 'down';

/**
 * Normalize per-channel samples while preserving the stereo image.
 *
 * DC is removed from each channel independently, then a single shared gain
 * (based on the loudest channel peak) is applied to every channel so the
 * relative L/R balance is kept. Values are clamped to [-1, 1].
 */
export function normalizeChannels(channels: number[][]): number[][] {
  if (channels.length === 0) return [];

  const dcRemoved = channels.map((samples) => {
    const n = samples.length;
    if (n === 0) return [];
    let sum = 0;
    for (let i = 0; i < n; i++) sum += samples[i];
    const dc = sum / n;
    const out = new Array<number>(n);
    for (let i = 0; i < n; i++) out[i] = samples[i] - dc;
    return out;
  });

  let peak = 0;
  for (const samples of dcRemoved) {
    for (let i = 0; i < samples.length; i++) {
      const v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
  }
  const gain = peak > 1e-9 ? 1 / peak : 0;

  return dcRemoved.map((samples) =>
    samples.map((v) => Math.max(-1, Math.min(1, v * gain))),
  );
}

/** Average all channels into a single mono array of the shortest length. */
export function downmixChannels(channels: number[][]): number[] {
  if (channels.length === 0) return [];
  if (channels.length === 1) return channels[0].slice();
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

/**
 * Resample a signal from one sample rate to another using linear interpolation.
 * The output length is `round(samples.length * toRate / fromRate)`.
 */
export function resampleRate(
  samples: number[],
  fromRate: number,
  toRate: number,
): number[] {
  if (samples.length === 0 || fromRate <= 0 || toRate <= 0) return [];
  if (fromRate === toRate) return samples.slice();

  const outLen = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Array<number>(outLen);
  const ratio = fromRate / toRate;
  const last = samples.length - 1;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const lo = Math.min(last, Math.floor(pos));
    const hi = Math.min(last, lo + 1);
    const t = pos - lo;
    out[i] = samples[lo] * (1 - t) + samples[hi] * t;
  }
  return out;
}

export const PUSH_SAMPLE_RATE = 32000;
const TARGET_RATE = PUSH_SAMPLE_RATE;

function blackman(i: number, n: number): number {
  if (n <= 1) return 1;
  const x = (2 * Math.PI * i) / (n - 1);
  return 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
}

/**
 * Windowed-sinc lowpass filter (Blackman window). Used as an anti-alias filter
 * before downsampling so frequencies above the target Nyquist are removed
 * rather than folded back into the audible band.
 */
export function lowpassSinc(
  samples: number[],
  cutoffHz: number,
  sampleRate: number,
  taps = 63,
): number[] {
  if (samples.length === 0 || sampleRate <= 0) return [];
  const fc = cutoffHz / sampleRate; // normalized, 0..0.5
  if (fc >= 0.5) return samples.slice();

  const half = Math.floor(taps / 2);
  const kernel = new Array<number>(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const m = i - half;
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    const w = blackman(i, taps);
    kernel[i] = sinc * w;
    sum += kernel[i];
  }
  if (Math.abs(sum) > 1e-12) {
    for (let i = 0; i < taps; i++) kernel[i] /= sum;
  }

  const n = samples.length;
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let k = 0; k < taps; k++) {
      const idx = i + k - half;
      if (idx >= 0 && idx < n) acc += samples[idx] * kernel[k];
    }
    out[i] = acc;
  }
  return out;
}

/** Quantize float samples in [-1, 1] to 16-bit signed PCM. */
export function quantize16(samples: number[]): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    out[i] = Math.round(v * 32767);
  }
  return out;
}

/** Encode 16-bit signed PCM as a plain RIFF/WAVE file (format = 1, mono). */
export function encodeWav16(pcm: Int16Array, sampleRate: number): Uint8Array {
  return encodeWavChannels([pcm], sampleRate);
}

/**
 * Encode one or two channels of 16-bit signed PCM as a plain RIFF/WAVE file
 * (format = 1). One channel = mono, two = interleaved stereo.
 */
export function encodeWavChannels(pcmChannels: Int16Array[], sampleRate: number): Uint8Array {
  const channelCount = pcmChannels.length;
  const frames = pcmChannels[0]?.length ?? 0;
  const blockAlign = channelCount * 2;
  const dataBytes = frames * blockAlign;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // format = 1 (PCM)
  view.setUint16(22, channelCount, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true); // byte rate
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let f = 0; f < frames; f++) {
    for (let c = 0; c < channelCount; c++) {
      view.setInt16(offset, pcmChannels[c][f], true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/** Encode per-channel float samples as a 16-bit PCM RIFF/WAVE file. */
export function encodeWav(channels: number[][], sampleRate: number): Uint8Array {
  return encodeWavChannels(
    channels.map((ch) => quantize16(ch)),
    sampleRate,
  );
}

export interface ConvertedForPush {
  /** Anti-aliased mono samples at 32 kHz, dequantized back to float. */
  samples: number[];
  /** 16-bit signed PCM. */
  pcm: Int16Array;
  /** Plain RIFF/WAVE file bytes (format = 1, 16-bit, mono, 32 kHz). */
  wav: Uint8Array;
}

/**
 * Prepare per-channel samples for the preenfm3:
 *  1. Downmix to mono (average all channels).
 *  2. Anti-alias lowpass to the target Nyquist before decimating.
 *  3. Resample to 32 kHz.
 *  4. Quantize to 16-bit signed PCM and wrap in a plain RIFF/WAVE file.
 */
export function convertForPush(
  channels: number[][],
  sampleRate: number,
): ConvertedForPush {
  const mono = downmixChannels(channels);
  const antiAliased =
    sampleRate > TARGET_RATE
      ? lowpassSinc(mono, 0.45 * TARGET_RATE, sampleRate)
      : mono;
  const resampled = resampleRate(antiAliased, sampleRate, TARGET_RATE);
  const { pcm, wav } = encodeMonoWav(resampled, TARGET_RATE);
  const samples = Array.from(pcm, (v) => v / 32768);
  return { samples, pcm, wav };
}

/** True when the buffer is already in the format the preenfm3 expects. */
export function isPushReady(channels: number[][], sampleRate: number): boolean {
  return channels.length === 1 && sampleRate === PUSH_SAMPLE_RATE;
}

/**
 * Sanitize a sample name into a FatFs 8.3-friendly file base name:
 * uppercase, only [A-Z0-9_-], at most 8 characters, never empty.
 */
export function sanitizeSampleFileName(name: string): string {
  const cleaned = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '_')
    .slice(0, 8);
  return cleaned || 'SAMPLE';
}

/** Encode mono float samples as 16-bit PCM + a plain RIFF/WAVE file. */
export function encodeMonoWav(  samples: number[],
  sampleRate: number,
): { pcm: Int16Array; wav: Uint8Array } {
  const pcm = quantize16(samples);
  return { pcm, wav: encodeWav16(pcm, sampleRate) };
}

/** Remove the `[start, end)` range, joining the parts before and after it. */
export function cutRange(samples: number[], start: number, end: number): number[] {
  const from = Math.max(0, Math.min(samples.length, start));
  const to = Math.max(from, Math.min(samples.length, end));
  return [...samples.slice(0, from), ...samples.slice(to)];
}

/** Keep only the `[start, end)` range. */
export function keepRange(samples: number[], start: number, end: number): number[] {
  const from = Math.max(0, Math.min(samples.length, start));
  const to = Math.max(from, Math.min(samples.length, end));
  return samples.slice(from, to);
}

/** Exponential steepness. A larger value makes the perceived (log) fade more linear. */
const RAMP_K = 6;

/**
 * Apply an exponential gain ramp to the `[start, end)` range of `samples`.
 *
 * The gain follows an exponential curve so the *perceived* loudness changes
 * linearly (loudness is logarithmic, so an exponential amplitude is needed).
 * `up` fades in (0 → 1), `down` fades out (1 → 0). Returns a new array; the
 * input is left untouched.
 */
export function applyRamp(
  samples: number[],
  start: number,
  end: number,
  direction: RampDirection,
  k = RAMP_K,
): number[] {
  const from = Math.max(0, Math.min(samples.length, start));
  const to = Math.max(from, Math.min(samples.length, end));
  const len = to - from;
  const out = samples.slice();
  if (len === 0) return out;

  const denom = Math.exp(k) - 1;
  for (let i = 0; i < len; i++) {
    const t = len === 1 ? 1 : i / (len - 1);
    const p = direction === 'up' ? t : 1 - t;
    const gain = (Math.exp(k * p) - 1) / denom;
    out[from + i] = samples[from + i] * gain;
  }
  return out;
}
