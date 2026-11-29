import { describe, expect, it } from 'vitest';
import { PFM3_PARAMS, PFM3_PARAM_COUNT, stepToValue, valueToStep } from '../pfm3Params';

describe('pfm3Params (generated)', () => {
  it('has 245 engine parameters', () => {
    expect(PFM3_PARAM_COUNT).toBe(245);
    expect(PFM3_PARAMS).toHaveLength(245);
  });

  it('matches the firmware block layout', () => {
    // Engine1 Algo
    expect(PFM3_PARAMS[0]).toMatchObject({ name: 'Algo', block: 'Engine1' });
    // Mod IM1 (ordinal 8)
    expect(PFM3_PARAMS[8]).toMatchObject({ name: 'IM', block: 'Mod', step: 0.01, min: 0 });
    // Osc field 1 = FTyp (keyboard tracking), ordinal 33
    expect(PFM3_PARAMS[33]).toMatchObject({ name: 'FTyp', block: 'Osc', step: 1 });
    // Osc Freq ordinal 34, step 1/12
    expect(PFM3_PARAMS[34].name).toBe('Freq');
    expect(PFM3_PARAMS[34].step).toBeCloseTo(1 / 12, 6);
    // StepSeq starts at 213
    expect(PFM3_PARAMS[213]).toMatchObject({ block: 'StepSeq', step: 0 });
  });

  it('round-trips value <-> step on the descriptor grid', () => {
    // IM1: 0..16 step 0.01
    expect(valueToStep(8, 4.2)).toBe(420);
    expect(stepToValue(8, 420)).toBeCloseTo(4.2, 6);
    // Osc freq: step 1/12
    expect(valueToStep(34, 1)).toBe(12);
    expect(stepToValue(34, 12)).toBeCloseTo(1, 6);
  });

  it('clamps step indices to the descriptor range', () => {
    expect(valueToStep(8, 100)).toBe(1600);
    expect(valueToStep(8, -5)).toBe(0);
  });
});
