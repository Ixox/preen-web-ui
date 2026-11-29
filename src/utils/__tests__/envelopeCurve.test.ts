import { describe, expect, it } from 'vitest';
import { generateCurvePoints } from '../envelopeCurve';

describe('generateCurvePoints with a user table', () => {
  it('samples the user table across the segment', () => {
    // 5-point table: 0, 0.25, 0.5, 0.75, 1
    const table = [0, 0.25, 0.5, 0.75, 1];
    const start = { x: 0, y: 0 };
    const end = { x: 1, y: 1 };
    const pts = generateCurvePoints(start, end, 'user1', 4, table);
    // First and last points are the segment endpoints (factor 0 and 1).
    expect(pts[0]).toEqual({ x: 0, y: 0 });
    expect(pts[pts.length - 1]).toEqual({ x: 1, y: 1 });
    // Intermediate y follows the table (monotonic here).
    const ys = pts.map((p) => p.y);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1]);
  });

  it('falls back to the approximation when no table is provided', () => {
    const a = generateCurvePoints({ x: 0, y: 0 }, { x: 1, y: 1 }, 'user1', 4, null);
    expect(a).toHaveLength(5);
    expect(a[a.length - 1].y).toBeCloseTo(1, 6);
  });
});
