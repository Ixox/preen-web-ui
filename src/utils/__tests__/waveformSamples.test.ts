import { describe, expect, it } from 'vitest';
import { builtinWaveformSamples, isUserWaveform, oscSamplesFor } from '../waveformSamples';

describe('builtinWaveformSamples', () => {
  it('produces the requested length', () => {
    expect(builtinWaveformSamples('SINE', 256)).toHaveLength(256);
  });

  it('OFF is all zeros', () => {
    expect(builtinWaveformSamples('OFF', 16).every((v) => v === 0)).toBe(true);
  });

  it('SINE starts at 0 and peaks near 1', () => {
    const s = builtinWaveformSamples('SINE', 64);
    expect(s[0]).toBeCloseTo(0, 6);
    expect(Math.max(...s)).toBeCloseTo(1, 2);
    expect(Math.min(...s)).toBeCloseTo(-1, 2);
  });

  it('SAW is monotonically decreasing', () => {
    const s = builtinWaveformSamples('SAW', 32);
    for (let i = 1; i < s.length; i++) expect(s[i]).toBeLessThan(s[i - 1]);
  });
});

describe('oscSamplesFor', () => {
  it('resolves USERn to the user table', () => {
    const table = new Array(1024).fill(0.3);
    const userOsc = [null, table, null, null, null, null];
    expect(oscSamplesFor('USER2', userOsc)).toBe(table);
  });

  it('returns null for a USERn table that is not loaded', () => {
    expect(oscSamplesFor('USER3', [null, null, null, null, null, null])).toBeNull();
  });

  it('uses built-ins for non-user waveforms', () => {
    const s = oscSamplesFor('SQUARE', []);
    expect(s).not.toBeNull();
    expect(s![0]).toBe(1);
  });
});

describe('isUserWaveform', () => {
  it('detects USER1..6', () => {
    expect(isUserWaveform('USER1')).toBe(true);
    expect(isUserWaveform('USER6')).toBe(true);
    expect(isUserWaveform('SINE')).toBe(false);
    expect(isUserWaveform(undefined)).toBe(false);
  });
});
