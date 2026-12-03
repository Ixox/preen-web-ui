import { describe, expect, it } from 'vitest';
import {
  PFM3_PARAMS,
  PFM3_PARAM_COUNT,
  PFM3_COMMON_BASE,
  PFM3_COMMON_PARAMS,
  stepToValue,
  valueToStep,
} from '../pfm3Params';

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

  it('has 164 common parameters from PFM3_COMMON_BASE', () => {
    expect(PFM3_COMMON_BASE).toBe(1000);
    expect(PFM3_COMMON_PARAMS).toHaveLength(164);
    // Arp1 Clock / BPM
    expect(PFM3_COMMON_PARAMS[0]).toMatchObject({ ordinal: 1000, name: 'Clock', block: 'Arp1' });
    expect(PFM3_COMMON_PARAMS[1]).toMatchObject({ ordinal: 1001, name: 'BPM', block: 'Arp1' });
    // FX1 type / param1
    expect(PFM3_COMMON_PARAMS[144]).toMatchObject({ ordinal: 1144, name: 'Type', block: 'Effect1' });
    expect(PFM3_COMMON_PARAMS[145]).toMatchObject({ ordinal: 1145, block: 'Effect1', step: 0.01 });
  });

  it('resolves common ordinals through valueToStep / stepToValue', () => {
    // FX1 param1 (1145): 0..1 step 0.01
    expect(valueToStep(1145, 0.5)).toBe(50);
    expect(stepToValue(1145, 50)).toBeCloseTo(0.5, 6);
    // Arp BPM (1001): min 10, step 1 -> value 140 is step 130
    expect(valueToStep(1001, 140)).toBe(130);
    expect(stepToValue(1001, 130)).toBe(140);
  });
});
