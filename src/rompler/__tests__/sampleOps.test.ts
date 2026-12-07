import { describe, expect, it } from 'vitest';
import {
  applyRamp,
  convertForPush,
  cutRange,
  downmixChannels,
  encodeMonoWav,
  encodeWav,
  encodeWav16,
  isPushReady,
  keepRange,
  lowpassSinc,
  normalizeChannels,
  quantize16,
  resampleRate,
  sanitizeSampleFileName,
} from '../sampleOps';

describe('downmixChannels', () => {
  it('averages stereo channels', () => {
    expect(downmixChannels([[1, 0.5], [0, 0.5]])).toEqual([0.5, 0.5]);
  });

  it('copies a mono channel', () => {
    const out = downmixChannels([[1, 2, 3]]);
    expect(out).toEqual([1, 2, 3]);
    expect(out).not.toBe(downmixChannels([[1, 2, 3]])[0]);
  });

  it('returns an empty array for no channels', () => {
    expect(downmixChannels([])).toEqual([]);
  });
});

describe('resampleRate', () => {
  it('halves the length when halving the rate', () => {
    const out = resampleRate(new Array(64).fill(1), 64000, 32000);
    expect(out).toHaveLength(32);
  });

  it('doubles the length when doubling the rate', () => {
    const out = resampleRate(new Array(32).fill(1), 32000, 64000);
    expect(out).toHaveLength(64);
  });

  it('returns a copy at the same rate', () => {
    const input = [0, 1, 0, -1];
    const out = resampleRate(input, 32000, 32000);
    expect(out).toEqual(input);
    expect(out).not.toBe(input);
  });

  it('returns an empty array for empty input', () => {
    expect(resampleRate([], 44100, 32000)).toEqual([]);
  });
});

describe('lowpassSinc', () => {
  it('preserves DC (a constant signal)', () => {
    const out = lowpassSinc(new Array(64).fill(0.5), 14400, 48000);
    expect(out[32]).toBeCloseTo(0.5, 2);
  });

  it('attenuates a high-frequency signal above the cutoff', () => {
    // 20 kHz sine at 48 kHz is above the 14.4 kHz cutoff.
    const n = 256;
    const src = Array.from({ length: n }, (_, i) => Math.sin((2 * Math.PI * 20000 * i) / 48000));
    const out = lowpassSinc(src, 14400, 48000);
    const energy = out.slice(64, 192).reduce((a, v) => a + v * v, 0);
    expect(energy).toBeLessThan(1);
  });

  it('returns a copy when the cutoff is at/above Nyquist', () => {
    const input = [0, 1, 0, -1];
    const out = lowpassSinc(input, 24000, 48000);
    expect(out).toEqual(input);
    expect(out).not.toBe(input);
  });
});

describe('quantize16', () => {
  it('maps [-1, 1] to the 16-bit range', () => {
    const out = quantize16([-1, 0, 1]);
    expect(out[0]).toBe(-32767);
    expect(out[1]).toBe(0);
    expect(out[2]).toBe(32767);
  });

  it('clamps out-of-range values', () => {
    const out = quantize16([-2, 2]);
    expect(out[0]).toBe(-32767);
    expect(out[1]).toBe(32767);
  });
});

describe('encodeWav16', () => {
  it('writes a plain PCM RIFF/WAVE header', () => {
    const wav = encodeWav16(new Int16Array([0, 1, -1]), 32000);
    const view = new DataView(wav.buffer);
    const str = (offset: number, len: number) =>
      String.fromCharCode(...wav.slice(offset, offset + len));
    expect(str(0, 4)).toBe('RIFF');
    expect(str(8, 4)).toBe('WAVE');
    expect(str(12, 4)).toBe('fmt ');
    expect(str(36, 4)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(32000);
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
    expect(wav.length).toBe(44 + 3 * 2);
  });
});

describe('convertForPush', () => {
  it('produces mono 32 kHz 16-bit output', () => {
    const frames = 256;
    const left = new Array(frames).fill(1);
    const right = new Array(frames).fill(0);
    const out = convertForPush([left, right], 64000);
    expect(out.samples).toHaveLength(frames / 2);
    expect(out.pcm).toHaveLength(frames / 2);
    expect(out.wav.length).toBe(44 + (frames / 2) * 2);
    // Averages L+R to ~0.5 (edge effects of the anti-alias filter allowed).
    const mid = out.samples[Math.floor(out.samples.length / 2)];
    expect(Math.abs(mid - 0.5)).toBeLessThan(0.05);
  });

  it('keeps mono input at the target rate unchanged in length', () => {
    const out = convertForPush([new Array(320).fill(0.25)], 32000);
    expect(out.samples).toHaveLength(320);
  });
});

describe('normalizeChannels', () => {
  it('returns an empty array for no channels', () => {
    expect(normalizeChannels([])).toEqual([]);
  });

  it('removes DC per channel', () => {
    const out = normalizeChannels([[0.2, 0.4, 0.6]]);
    const mean = out[0].reduce((a, b) => a + b, 0) / out[0].length;
    expect(mean).toBeCloseTo(0, 10);
  });

  it('applies one shared gain to preserve the L/R balance', () => {
    const out = normalizeChannels([
      [0, 1, 0, -1],
      [0, 0.5, 0, -0.5],
    ]);
    // Loudest channel peaks at 1, the quieter channel keeps half its amplitude.
    expect(Math.max(...out[0])).toBeCloseTo(1, 10);
    expect(Math.max(...out[1])).toBeCloseTo(0.5, 10);
  });

  it('clamps to [-1, 1]', () => {
    const out = normalizeChannels([[0, 5, -5]]);
    expect(Math.min(...out[0])).toBeGreaterThanOrEqual(-1);
    expect(Math.max(...out[0])).toBeLessThanOrEqual(1);
  });

  it('leaves silence as silence', () => {
    expect(normalizeChannels([[0, 0, 0]])).toEqual([[0, 0, 0]]);
  });
});

describe('cutRange', () => {
  it('removes the range and joins the surrounding parts', () => {
    expect(cutRange([0, 1, 2, 3, 4], 1, 3)).toEqual([0, 3, 4]);
  });

  it('removes from the start', () => {
    expect(cutRange([0, 1, 2, 3], 0, 2)).toEqual([2, 3]);
  });

  it('removes to the end', () => {
    expect(cutRange([0, 1, 2, 3], 2, 4)).toEqual([0, 1]);
  });

  it('returns an empty array when the whole range is cut', () => {
    expect(cutRange([0, 1, 2], 0, 3)).toEqual([]);
  });

  it('clamps an out-of-range window', () => {
    expect(cutRange([0, 1, 2], -5, 99)).toEqual([]);
  });
});

describe('keepRange', () => {
  it('keeps only the range', () => {
    expect(keepRange([0, 1, 2, 3, 4], 1, 3)).toEqual([1, 2]);
  });

  it('returns an empty array for an empty range', () => {
    expect(keepRange([0, 1, 2], 2, 2)).toEqual([]);
  });

  it('clamps an out-of-range window', () => {
    expect(keepRange([0, 1, 2], -5, 99)).toEqual([0, 1, 2]);
  });

  it('does not mutate the input', () => {
    const input = [0, 1, 2, 3];
    const out = keepRange(input, 1, 3);
    expect(input).toEqual([0, 1, 2, 3]);
    expect(out).not.toBe(input);
  });
});

describe('applyRamp', () => {
  it('leaves samples outside the range untouched', () => {
    const out = applyRamp([1, 1, 1, 1, 1], 1, 4, 'up');
    expect(out[0]).toBe(1);
    expect(out[4]).toBe(1);
  });

  it('starts at silence and ends at full gain for a ramp up', () => {
    const out = applyRamp([1, 1, 1, 1], 0, 4, 'up');
    expect(out[0]).toBeCloseTo(0, 10);
    expect(out[3]).toBeCloseTo(1, 10);
  });

  it('starts at full gain and ends at silence for a ramp down', () => {
    const out = applyRamp([1, 1, 1, 1], 0, 4, 'down');
    expect(out[0]).toBeCloseTo(1, 10);
    expect(out[3]).toBeCloseTo(0, 10);
  });

  it('is monotonically increasing for a ramp up', () => {
    const out = applyRamp(new Array(16).fill(1), 0, 16, 'up');
    for (let i = 1; i < out.length; i++) {
      expect(out[i]).toBeGreaterThanOrEqual(out[i - 1]);
    }
  });

  it('is monotonically decreasing for a ramp down', () => {
    const out = applyRamp(new Array(16).fill(1), 0, 16, 'down');
    for (let i = 1; i < out.length; i++) {
      expect(out[i]).toBeLessThanOrEqual(out[i - 1]);
    }
  });

  it('applies an exponential (convex) shape, not a straight line', () => {
    const out = applyRamp(new Array(11).fill(1), 0, 11, 'up');
    // A linear ramp at the midpoint would be 0.5; the exponential is below it.
    expect(out[5]).toBeLessThan(0.5);
  });

  it('does not mutate the input array', () => {
    const input = [1, 1, 1, 1];
    const out = applyRamp(input, 0, 4, 'up');
    expect(input).toEqual([1, 1, 1, 1]);
    expect(out).not.toBe(input);
  });

  it('returns a copy for an empty range', () => {
    const input = [1, 2, 3];
    const out = applyRamp(input, 2, 2, 'up');
    expect(out).toEqual(input);
    expect(out).not.toBe(input);
  });

  it('clamps an out-of-range window', () => {
    const out = applyRamp([1, 1, 1], -5, 99, 'up');
    expect(out[0]).toBeCloseTo(0, 10);
    expect(out[2]).toBeCloseTo(1, 10);
  });
});

describe('isPushReady', () => {
  it('accepts mono at 32 kHz', () => {
    expect(isPushReady([[0, 1]], 32000)).toBe(true);
  });

  it('rejects stereo', () => {
    expect(isPushReady([[0], [0]], 32000)).toBe(false);
  });

  it('rejects a non-32 kHz rate', () => {
    expect(isPushReady([[0, 1]], 44100)).toBe(false);
  });
});

describe('sanitizeSampleFileName', () => {
  it('uppercases and truncates to 8 characters', () => {
    expect(sanitizeSampleFileName('kickdrum')).toBe('KICKDRUM');
  });

  it('replaces invalid characters with underscores', () => {
    expect(sanitizeSampleFileName('my hit!')).toBe('MY_HIT_');
    expect(sanitizeSampleFileName('a b c d e')).toBe('A_B_C_D_');
  });

  it('keeps allowed characters', () => {
    expect(sanitizeSampleFileName('snare-1')).toBe('SNARE-1');
  });

  it('falls back to SAMPLE when empty', () => {
    expect(sanitizeSampleFileName('')).toBe('SAMPLE');
    expect(sanitizeSampleFileName('   ')).toBe('SAMPLE');
  });
});

describe('encodeMonoWav', () => {
  it('encodes mono samples as a plain 16-bit WAV', () => {
    const { pcm, wav } = encodeMonoWav([-1, 0, 1], 32000);
    expect(pcm).toHaveLength(3);
    expect(wav.length).toBe(44 + 3 * 2);
    const view = new DataView(wav.buffer);
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(32000);
  });
});

describe('encodeWav', () => {
  it('encodes mono float channels at the given rate', () => {
    const wav = encodeWav([[-1, 0, 1]], 32000);
    const view = new DataView(wav.buffer);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(32000);
    expect(wav.length).toBe(44 + 3 * 2);
  });

  it('interleaves two channels for stereo', () => {
    const wav = encodeWav([[1, 1], [-1, -1]], 48000);
    const view = new DataView(wav.buffer);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint16(32, true)).toBe(4); // block align
    expect(wav.length).toBe(44 + 2 * 4);
    // Frame 0: L then R.
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32767);
  });
});
