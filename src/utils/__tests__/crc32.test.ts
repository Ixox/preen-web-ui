import { describe, expect, it } from 'vitest';
import { crc32, crc32Hex } from '../crc32';

const enc = new TextEncoder();

describe('crc32', () => {
  it('matches the standard check vector for "123456789"', () => {
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    expect(crc32Hex(enc.encode('123456789'))).toBe('CBF43926');
  });

  it('returns 0 for empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32Hex(new Uint8Array(0))).toBe('00000000');
  });

  it('is always 8 uppercase hex digits', () => {
    expect(crc32Hex(enc.encode('a'))).toMatch(/^[0-9A-F]{8}$/);
  });
});
