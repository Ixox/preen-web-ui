import { describe, expect, it } from 'vitest';
import { samplePeaks } from '../samplePlot';

describe('samplePeaks', () => {
  it('returns one peak per bucket', () => {
    const out = samplePeaks([0, 1, -1, 0], 2);
    expect(out).toHaveLength(2);
  });

  it('computes min/max per bucket', () => {
    const out = samplePeaks([0, 1, -1, 0.5], 2);
    expect(out[0]).toEqual({ min: 0, max: 1 });
    expect(out[1]).toEqual({ min: -1, max: 0.5 });
  });

  it('returns an empty array for empty input', () => {
    expect(samplePeaks([], 8)).toEqual([]);
  });

  it('returns an empty array for zero buckets', () => {
    expect(samplePeaks([1, 2, 3], 0)).toEqual([]);
  });

  it('replicates samples when there are fewer than buckets', () => {
    const out = samplePeaks([0.5], 3);
    expect(out).toHaveLength(3);
    expect(out.every((p) => p.min === 0.5 && p.max === 0.5)).toBe(true);
  });

  it('restricts peaks to the [start, end) range', () => {
    const out = samplePeaks([9, 0, 1, -1, 0, 9], 2, 1, 5);
    expect(out[0]).toEqual({ min: 0, max: 1 });
    expect(out[1]).toEqual({ min: -1, max: 0 });
  });

  it('clamps an out-of-range window', () => {
    const out = samplePeaks([1, -1], 2, -5, 999);
    expect(out).toEqual([{ min: 1, max: 1 }, { min: -1, max: -1 }]);
  });

  it('returns an empty array for an empty window', () => {
    expect(samplePeaks([1, 2, 3], 4, 2, 2)).toEqual([]);
  });
});
