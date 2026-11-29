import { describe, expect, it } from 'vitest';
import { NrpnDecoder } from '../decode';

describe('NrpnDecoder', () => {
  it('assembles a complete NRPN message', () => {
    const decoder = new NrpnDecoder();
    expect(decoder.push(99, 1, 1)).toBeNull();
    expect(decoder.push(98, 64, 1)).toBeNull();
    expect(decoder.push(6, 0, 1)).toBeNull();
    expect(decoder.push(38, 5, 1)).toEqual({
      paramMSB: 1,
      paramLSB: 64,
      valueMSB: 0,
      valueLSB: 5,
    });
  });

  it('resets the buffer after a complete message', () => {
    const decoder = new NrpnDecoder();
    decoder.push(99, 1, 1);
    decoder.push(98, 64, 1);
    decoder.push(6, 0, 1);
    decoder.push(38, 5, 1);
    expect(decoder.push(38, 6, 1)).toBeNull();
  });

  it('keeps channels isolated', () => {
    const decoder = new NrpnDecoder();
    decoder.push(99, 1, 1);
    decoder.push(99, 2, 2);
    decoder.push(98, 64, 1);
    decoder.push(98, 65, 2);
    decoder.push(6, 0, 1);
    decoder.push(6, 0, 2);
    expect(decoder.push(38, 5, 1)).toEqual({
      paramMSB: 1,
      paramLSB: 64,
      valueMSB: 0,
      valueLSB: 5,
    });
    expect(decoder.push(38, 6, 2)).toEqual({
      paramMSB: 2,
      paramLSB: 65,
      valueMSB: 0,
      valueLSB: 6,
    });
  });

  it('ignores non-NRPN controllers', () => {
    const decoder = new NrpnDecoder();
    expect(decoder.push(1, 64, 1)).toBeNull();
    expect(decoder.push(7, 100, 1)).toBeNull();
  });

  it('reset clears pending state', () => {
    const decoder = new NrpnDecoder();
    decoder.push(99, 1, 1);
    decoder.reset();
    expect(decoder.push(38, 5, 1)).toBeNull();
  });
});
