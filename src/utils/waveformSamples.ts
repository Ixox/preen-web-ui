import type { WaveformType } from '../types/waveform';
import { OSC_LEN } from '../serial/wavImport';

/**
 * Approximate sample arrays for the built-in PreenFM3 oscillator shapes.
 * These are visual approximations (matching the thumbnail formulas in
 * `waveformUtils.ts`), not bit-exact hardware tables.
 */
export function builtinWaveformSamples(type: WaveformType, n = OSC_LEN): number[] {
  const out = new Array<number>(n);

  switch (type) {
    case 'OFF':
      return out.fill(0);

    case 'SINE':
      for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * i) / n);
      return out;

    case 'SAW':
      // Downward ramp from +1 to -1 (as the thumbnail draws it).
      for (let i = 0; i < n; i++) out[i] = 1 - (2 * i) / n;
      return out;

    case 'SQUARE':
      for (let i = 0; i < n; i++) out[i] = i < n / 2 ? 1 : -1;
      return out;

    case 'SIN_SQUARED':
      for (let i = 0; i < n; i++) {
        const s = Math.sin((2 * Math.PI * i) / n);
        out[i] = Math.sign(s) * s * s;
      }
      return out;

    case 'SIN_ZERO':
      for (let i = 0; i < n; i++) {
        const s = Math.sin((2 * Math.PI * i) / n);
        out[i] = Math.abs(s) > 0.5 ? s : 0;
      }
      return out;

    case 'SIN_POS':
      for (let i = 0; i < n; i++) out[i] = Math.abs(Math.sin((2 * Math.PI * i) / n));
      return out;

    case 'RAND': {
      let seed = 1337;
      const rnd = () => {
        seed |= 0;
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      for (let i = 0; i < n; i++) out[i] = rnd() * 2 - 1;
      return out;
    }

    default:
      // USER1..USER6 fall back to a sine; callers should resolve user tables.
      for (let i = 0; i < n; i++) out[i] = Math.sin((2 * Math.PI * i) / n);
      return out;
  }
}

/**
 * Resolve the samples to display for an operator waveform.
 * `USERn` maps to user oscillator table `n-1`; other shapes use built-ins.
 * Returns `null` when a user table is selected but not loaded yet.
 */
export function oscSamplesFor(
  waveform: WaveformType,
  userOsc: (number[] | null)[],
  n = OSC_LEN,
): number[] | null {
  const match = /^USER([1-6])$/.exec(waveform);
  if (match) {
    const idx = Number(match[1]) - 1;
    const table = userOsc[idx];
    if (!table) return null;
    return table.length === n ? table : builtinWaveformSamples('SINE', n);
  }
  return builtinWaveformSamples(waveform, n);
}

/** True when the waveform is a user table (USER1..USER6). */
export function isUserWaveform(waveform: WaveformType | undefined): boolean {
  return !!waveform && /^USER[1-6]$/.test(waveform);
}
