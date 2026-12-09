import { describe, it, expect } from 'vitest';
import {
  BANKS_KIND,
  DX7_KIND,
  FIRMWARE_KIND,
  MAX_BASE_LEN,
  SCALA_KIND,
  SD_KINDS,
  checkPushName,
  filterKindFiles,
  is83Name,
  isKindName,
  kindPath,
  splitName,
  validateBaseName,
  validateKindName,
} from '../sdCardHelpers';

const entry = (name: string, isDir = false) => ({ name, size: 10, isDir });

describe('kind descriptors', () => {
  it('describes every SD-card section', () => {
    expect(BANKS_KIND).toEqual({
      id: 'banks',
      dir: '0:/pfm3',
      ext: '.bnk',
      labelKey: 'sdcard.tabBanks',
    });
    expect(FIRMWARE_KIND).toEqual({
      id: 'firmware',
      dir: '0:/',
      ext: '.bin',
      labelKey: 'sdcard.tabFirmware',
    });
    expect(DX7_KIND).toEqual({
      id: 'dx7',
      dir: '0:/pfm3/DX7',
      ext: '.syx',
      labelKey: 'sdcard.tabDx7',
    });
    expect(SCALA_KIND).toEqual({
      id: 'scala',
      dir: '0:/pfm3/scala',
      ext: '.scl',
      labelKey: 'sdcard.tabScala',
    });
  });

  it('lists the sections in tab order', () => {
    expect(SD_KINDS.map((k) => k.id)).toEqual(['banks', 'firmware', 'dx7', 'scala']);
  });
});

describe('isKindName', () => {
  it('matches the extension in any case', () => {
    expect(isKindName('Piano.BNK', '.bnk')).toBe(true);
    expect(isKindName('piano.bnk', '.bnk')).toBe(true);
    expect(isKindName('  spaced.Bnk  ', '.bnk')).toBe(true);
    expect(isKindName('p3_1_04.BIN', '.bin')).toBe(true);
  });

  it('rejects other extensions and bare names', () => {
    expect(isKindName('piano.wav', '.bnk')).toBe(false);
    expect(isKindName('piano', '.bnk')).toBe(false);
    expect(isKindName('piano.bnk.bak', '.bnk')).toBe(false);
    expect(isKindName('Piano.BNK', '.bin')).toBe(false);
  });
});

describe('filterKindFiles', () => {
  const entries = [
    entry('zeta.BNK'),
    entry('firmware', true),
    entry('alpha.bnk'),
    entry('notes.txt'),
    entry('p3_1_04.bin'),
    entry('DX7_BANK.SYX'),
    entry('just.scl'),
  ];

  it('keeps only .bnk files, sorted by name', () => {
    expect(filterKindFiles(entries, '.bnk').map((e) => e.name)).toEqual([
      'alpha.bnk',
      'zeta.BNK',
    ]);
  });

  it('keeps only .bin files, sorted by name', () => {
    expect(filterKindFiles(entries, '.bin').map((e) => e.name)).toEqual(['p3_1_04.bin']);
  });

  it('keeps only .syx files, sorted by name', () => {
    expect(filterKindFiles(entries, '.syx').map((e) => e.name)).toEqual(['DX7_BANK.SYX']);
  });

  it('keeps only .scl files, sorted by name', () => {
    expect(filterKindFiles(entries, '.scl').map((e) => e.name)).toEqual(['just.scl']);
  });
});

describe('kindPath', () => {
  it('builds an absolute device path', () => {
    expect(kindPath(BANKS_KIND, 'Piano.BNK')).toBe('0:/pfm3/Piano.BNK');
    expect(kindPath(BANKS_KIND, '  Piano.BNK  ')).toBe('0:/pfm3/Piano.BNK');
    expect(kindPath(FIRMWARE_KIND, 'p3_1_04.bin')).toBe('0:/p3_1_04.bin');
    expect(kindPath(DX7_KIND, 'DX7_BANK.SYX')).toBe('0:/pfm3/DX7/DX7_BANK.SYX');
    expect(kindPath(SCALA_KIND, 'just.scl')).toBe('0:/pfm3/scala/just.scl');
  });
});

describe('is83Name', () => {
  it('accepts names that fit 8.3', () => {
    expect(is83Name('JT8000.BNK')).toBe(true);
    expect(is83Name('p3_1_04.bin')).toBe(true);
    expect(is83Name('DX7.SYX')).toBe(true);
    expect(is83Name('just.scl')).toBe(true);
    expect(is83Name('ABCDEFGH.ABC')).toBe(true);
  });

  it('rejects a base longer than 8 characters', () => {
    expect(is83Name('Roland_JX3P.syx')).toBe(false);
    expect(is83Name('ABCDEFGHI.BNK')).toBe(false);
  });

  it('rejects an extension longer than 3 characters', () => {
    expect(is83Name('BANK.SYSEX')).toBe(false);
  });

  it('rejects spaces and missing parts', () => {
    expect(is83Name('MY BANK.BNK')).toBe(false);
    expect(is83Name('nodot')).toBe(false);
    expect(is83Name('.BNK')).toBe(false);
    expect(is83Name('BANK.')).toBe(false);
  });

  it('documents the base limit', () => {
    expect(MAX_BASE_LEN).toBe(8);
  });
});

describe('checkPushName', () => {
  it('accepts a matching 8.3 name', () => {
    expect(checkPushName('PIANO.BNK', '.bnk')).toEqual({ ok: true });
  });

  it('reports a wrong extension', () => {
    expect(checkPushName('PIANO.BNK', '.bin')).toEqual({ ok: false, error: 'extension' });
  });

  it('reports a name that is too long', () => {
    expect(checkPushName('ROLANDJX3.SYX', '.syx')).toEqual({ ok: false, error: 'name' });
  });
});

describe('splitName', () => {
  it('splits a name into base and extension', () => {
    expect(splitName('JT8000.BNK')).toEqual({ base: 'JT8000', ext: 'BNK' });
    expect(splitName('p3_1_04.bin')).toEqual({ base: 'p3_1_04', ext: 'bin' });
    expect(splitName('  just.scl  ')).toEqual({ base: 'just', ext: 'scl' });
  });

  it('returns no extension when there is no dot', () => {
    expect(splitName('BANK')).toEqual({ base: 'BANK', ext: '' });
    expect(splitName('.BNK')).toEqual({ base: '.BNK', ext: '' });
  });
});

describe('validateBaseName', () => {
  it('accepts a base that fits 8.3', () => {
    expect(validateBaseName('JT8000')).toEqual({ ok: true, name: 'JT8000' });
    expect(validateBaseName('ABCDEFGH')).toEqual({ ok: true, name: 'ABCDEFGH' });
    expect(validateBaseName('  p3_1_04 ')).toEqual({ ok: true, name: 'p3_1_04' });
  });

  it('rejects an empty base', () => {
    expect(validateBaseName('   ')).toEqual({ ok: false, error: 'empty' });
  });

  it('rejects paths', () => {
    expect(validateBaseName('a/b')).toEqual({ ok: false, error: 'path' });
    expect(validateBaseName('a\\b')).toEqual({ ok: false, error: 'path' });
  });

  it('rejects a base longer than 8 characters', () => {
    expect(validateBaseName('ABCDEFGHI')).toEqual({ ok: false, error: 'length' });
  });

  it('rejects dots and spaces', () => {
    expect(validateBaseName('MY.BANK')).toEqual({ ok: false, error: 'chars' });
    expect(validateBaseName('MY BANK')).toEqual({ ok: false, error: 'chars' });
  });
});

describe('validateKindName', () => {
  it('accepts a plain name with the right extension', () => {
    expect(validateKindName('Piano.BNK', '.bnk')).toEqual({ ok: true, name: 'Piano.BNK' });
    expect(validateKindName('p3_1_04.bin', '.bin')).toEqual({
      ok: true,
      name: 'p3_1_04.bin',
    });
    expect(validateKindName('DX7_BANK.SYX', '.syx')).toEqual({
      ok: true,
      name: 'DX7_BANK.SYX',
    });
    expect(validateKindName('just.scl', '.scl')).toEqual({ ok: true, name: 'just.scl' });
  });

  it('trims surrounding whitespace', () => {
    expect(validateKindName('  Piano.BNK ', '.bnk')).toEqual({ ok: true, name: 'Piano.BNK' });
  });

  it('rejects an empty name', () => {
    expect(validateKindName('   ', '.bnk')).toEqual({ ok: false, error: 'empty' });
  });

  it('rejects paths', () => {
    expect(validateKindName('0:/pfm3/Piano.BNK', '.bnk')).toEqual({
      ok: false,
      error: 'path',
    });
    expect(validateKindName('sub/Piano.BNK', '.bnk')).toEqual({ ok: false, error: 'path' });
    expect(validateKindName('sub\\Piano.BNK', '.bnk')).toEqual({ ok: false, error: 'path' });
  });

  it('rejects a missing or wrong extension', () => {
    expect(validateKindName('Piano', '.bnk')).toEqual({ ok: false, error: 'extension' });
    expect(validateKindName('Piano.wav', '.bnk')).toEqual({ ok: false, error: 'extension' });
    expect(validateKindName('Piano.BNK', '.bin')).toEqual({ ok: false, error: 'extension' });
    expect(validateKindName('Piano.BNK', '.syx')).toEqual({ ok: false, error: 'extension' });
    expect(validateKindName('Piano.BNK', '.scl')).toEqual({ ok: false, error: 'extension' });
  });
});
