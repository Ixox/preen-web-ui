import { describe, expect, it } from 'vitest';
import {
  decodeRawShot,
  decodeRleShot,
  parseDirEntries,
  parseKV,
  parsePresets,
  parseNotificationLine,
  parseUserTableBody,
  parseUserTableHeader,
} from '../preenfm3Parse';

describe('parseKV', () => {
  it('parses key/value lines and skips trailers', () => {
    expect(parseKV(['OK', 'ERR bad', 'freq 440', 'mode poly', ''])).toEqual([
      ['freq', '440'],
      ['mode', 'poly'],
    ]);
  });

  it('keeps a bare token as key with empty value', () => {
    expect(parseKV(['standalone'])).toEqual([['standalone', '']]);
  });
});

describe('parsePresets', () => {
  it('parses the d 10 instrument list', () => {
    const lines = [
      'D 10 6 text',
      'T 1 PFM3 Lead Unison',
      'T 2 PFM3 Cheap Rhodes',
      'T 6 PFM3 Drum',
      'OK',
    ];
    expect(parsePresets(lines)).toEqual([
      { num: '1', field: 'PFM3', name: 'Lead Unison' },
      { num: '2', field: 'PFM3', name: 'Cheap Rhodes' },
      { num: '6', field: 'PFM3', name: 'Drum' },
    ]);
  });

  it('ignores non-preset lines', () => {
    expect(parsePresets(['D 10 1 text', 'OK'])).toEqual([]);
  });
});

describe('screenshot decoding', () => {
  it('decodes a raw RGB565 body', () => {
    const width = 2;
    const height = 1;
    // white (0xFFFF), black (0x0000)
    const body = new Uint8Array([0xff, 0xff, 0x00, 0x00]);
    const rgba = decodeRawShot(body, width, height);
    expect(Array.from(rgba.slice(0, 4))).toEqual([255, 255, 255, 255]);
    expect(Array.from(rgba.slice(4, 8))).toEqual([0, 0, 0, 255]);
  });

  it('decodes an RLE RGB565 stream', () => {
    const width = 4;
    const height = 1;
    // 3 white pixels then 1 black pixel
    const packets = new Uint8Array([3, 0xff, 0xff, 1, 0x00, 0x00]);
    const rgba = decodeRleShot(packets, width, height);
    expect(Array.from(rgba.slice(0, 4))).toEqual([255, 255, 255, 255]);
    expect(Array.from(rgba.slice(12, 16))).toEqual([0, 0, 0, 255]);
  });

  it('throws on a zero RLE count', () => {
    expect(() => decodeRleShot(new Uint8Array([0, 0, 0]), 1, 1)).toThrow('bad RLE count');
  });
});

describe('parseUserTableHeader', () => {
  it('parses a wave header', () => {
    expect(parseUserTableHeader('D 21 1024 wave')).toEqual({
      target: 21,
      count: 1024,
      kind: 'wave',
    });
  });

  it('parses an env header', () => {
    expect(parseUserTableHeader('D 31 64 env')).toEqual({
      target: 31,
      count: 64,
      kind: 'env',
    });
  });

  it('rejects non-dump headers', () => {
    expect(parseUserTableHeader('D 10 6 text')).toBeNull();
    expect(parseUserTableHeader('ERR dump target')).toBeNull();
    expect(parseUserTableHeader('')).toBeNull();
  });
});

describe('parseUserTableBody', () => {
  function makeBody(name: string, samples: number[]): Uint8Array {
    const body = new Uint8Array(4 + samples.length * 4);
    for (let i = 0; i < 4; i++) body[i] = i < name.length ? name.charCodeAt(i) : 0;
    const view = new DataView(body.buffer);
    samples.forEach((s, i) => view.setFloat32(4 + i * 4, s, true));
    return body;
  }

  it('reads the name (NUL→space, trimmed) and float32 samples', () => {
    const body = makeBody('EQ', [0, 0.5, -1, 1]);
    const dump = parseUserTableBody(body, 4, 'wave', 21);
    expect(dump.name).toBe('EQ');
    expect(dump.samples).toEqual([0, 0.5, -1, 1]);
    expect(dump.kind).toBe('wave');
    expect(dump.target).toBe(21);
  });

  it('handles a full 4-char name', () => {
    const body = makeBody('ABCD', [0.25]);
    expect(parseUserTableBody(body, 1, 'env', 31).name).toBe('ABCD');
  });
});

import { parseEventLine, parsePresetHeader, parsePresetRecords } from '../preenfm3Parse';

describe('parseEventLine', () => {
  it('parses E <timbre> <ord> <step>', () => {
    expect(parseEventLine('E 1 8 420')).toEqual({ timbre: 1, ordinal: 8, step: 420 });
  });
  it('returns null for non-events', () => {
    expect(parseEventLine('OK')).toBeNull();
    expect(parseEventLine('V 1 8 420')).toBeNull();
  });
});

describe('parseNotificationLine', () => {
  it('parses N <kind> <timbre>', () => {
    expect(parseNotificationLine('N load 1')).toEqual({ kind: 'load', timbre: 1 });
    expect(parseNotificationLine('N engine 2')).toEqual({ kind: 'engine', timbre: 2 });
    expect(parseNotificationLine('N name 3')).toEqual({ kind: 'name', timbre: 3 });
  });
  it('rejects unknown kinds and bad timbres', () => {
    expect(parseNotificationLine('N other 1')).toBeNull();
    expect(parseNotificationLine('N load')).toBeNull();
    expect(parseNotificationLine('N load x')).toBeNull();
    expect(parseNotificationLine('N load 0')).toBeNull();
    expect(parseNotificationLine('N load 1 extra')).toBeNull();
    expect(parseNotificationLine('OK')).toBeNull();
  });
});

describe('parsePresetHeader', () => {  it('parses D <timbre> <count> preset', () => {
    expect(parsePresetHeader('D 1 409 preset')).toEqual({ timbre: 1, count: 409 });
  });
  it('rejects other dump kinds', () => {
    expect(parsePresetHeader('D 21 1024 wave')).toBeNull();
  });
});

describe('parsePresetRecords', () => {
  it('parses u16 ordinal + u16 LE step (4-byte v6 records)', () => {
    // ordinal 8 (0x0008), step 420 (0x01a4); ordinal 1000 (0x03e8), step 16.
    const body = new Uint8Array([8, 0x00, 0xa4, 0x01, 0xe8, 0x03, 0x10, 0x00]);
    expect(parsePresetRecords(body, 2)).toEqual([
      { ordinal: 8, step: 420 },
      { ordinal: 1000, step: 16 },
    ]);
  });
});

describe('parseDirEntries', () => {
  it('parses file and directory lines, skipping trailers', () => {
    expect(
      parseDirEntries(['f KICK.wav 12345', 'd sub/', 'OK', 'ERR x', '']),
    ).toEqual([
      { name: 'KICK.wav', size: 12345, isDir: false },
      { name: 'sub', size: 0, isDir: true },
    ]);
  });
});
