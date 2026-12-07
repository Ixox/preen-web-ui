import { describe, expect, it } from 'vitest';
import { parseWav } from '../wavParse';
import { encodeMonoWav } from '../sampleOps';

const WAVE_FORMAT_PCM = 1;
const WAVE_FORMAT_IEEE_FLOAT = 3;

interface MakeWavOptions {
  format: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  /** Interleaved raw sample bytes (already encoded). */
  data: Uint8Array;
  /** Put `data` chunk before `fmt ` to test chunk-order independence. */
  dataFirst?: boolean;
}

function ascii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

function makeWav(opts: MakeWavOptions): ArrayBuffer {
  const bytesPerSample = opts.bitsPerSample >> 3;
  const fmtSize = 16;
  const dataSize = opts.data.length;
  const dataPad = dataSize & 1;
  const fmtChunk = 8 + fmtSize;
  const dataChunk = 8 + dataSize + dataPad;
  const total = 12 + fmtChunk + dataChunk;
  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);

  ascii(view, 0, 'RIFF');
  view.setUint32(4, total - 8, true);
  ascii(view, 8, 'WAVE');

  let offset = 12;

  const writeFmt = () => {
    ascii(view, offset, 'fmt ');
    view.setUint32(offset + 4, fmtSize, true);
    view.setUint16(offset + 8, opts.format, true);
    view.setUint16(offset + 10, opts.channels, true);
    view.setUint32(offset + 12, opts.sampleRate, true);
    view.setUint32(offset + 16, opts.sampleRate * opts.channels * bytesPerSample, true);
    view.setUint16(offset + 20, opts.channels * bytesPerSample, true);
    view.setUint16(offset + 22, opts.bitsPerSample, true);
    offset += fmtChunk;
  };

  const writeData = () => {
    ascii(view, offset, 'data');
    view.setUint32(offset + 4, dataSize, true);
    new Uint8Array(buffer, offset + 8, dataSize).set(opts.data);
    offset += dataChunk;
  };

  if (opts.dataFirst) {
    writeData();
    writeFmt();
  } else {
    writeFmt();
    writeData();
  }

  return buffer;
}

function pcm16(...samples: number[]): Uint8Array {
  const out = new Uint8Array(samples.length * 2);
  const view = new DataView(out.buffer);
  samples.forEach((s, i) => view.setInt16(i * 2, s, true));
  return out;
}

describe('parseWav', () => {
  it('round-trips a 32 kHz mono 16-bit WAV without resampling', () => {
    const { wav } = encodeMonoWav([-1, -0.5, 0, 0.5, 1], 32000);
    const parsed = parseWav(wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength));
    expect(parsed.supported).toBe(true);
    expect(parsed.sampleRate).toBe(32000);
    expect(parsed.channels).toBe(1);
    expect(parsed.bitsPerSample).toBe(16);
    expect(parsed.data[0]).toHaveLength(5);
    expect(parsed.data[0][0]).toBeCloseTo(-1, 3);
    expect(parsed.data[0][2]).toBe(0);
    expect(parsed.data[0][4]).toBeCloseTo(1, 3);
  });

  it('deinterleaves stereo channels', () => {
    const buffer = makeWav({
      format: WAVE_FORMAT_PCM,
      channels: 2,
      sampleRate: 44100,
      bitsPerSample: 16,
      data: pcm16(1000, -1000, 2000, -2000),
    });
    const parsed = parseWav(buffer);
    expect(parsed.channels).toBe(2);
    expect(parsed.sampleRate).toBe(44100);
    expect(parsed.data[0]).toHaveLength(2);
    expect(parsed.data[1]).toHaveLength(2);
    expect(parsed.data[0][0]).toBeCloseTo(1000 / 32768, 6);
    expect(parsed.data[1][0]).toBeCloseTo(-1000 / 32768, 6);
    expect(parsed.data[0][1]).toBeCloseTo(2000 / 32768, 6);
  });

  it('decodes 8-bit unsigned PCM', () => {
    const buffer = makeWav({
      format: WAVE_FORMAT_PCM,
      channels: 1,
      sampleRate: 22050,
      bitsPerSample: 8,
      data: Uint8Array.from([128, 255, 0]),
    });
    const parsed = parseWav(buffer);
    expect(parsed.supported).toBe(true);
    expect(parsed.data[0][0]).toBeCloseTo(0, 6);
    expect(parsed.data[0][1]).toBeCloseTo(127 / 128, 6);
    expect(parsed.data[0][2]).toBeCloseTo(-1, 6);
  });

  it('decodes 24-bit signed PCM', () => {
    const data = new Uint8Array(6);
    const view = new DataView(data.buffer);
    view.setUint8(0, 0x00);
    view.setUint8(1, 0x00);
    view.setUint8(2, 0x40); // 0x400000 = half scale
    view.setUint8(3, 0x00);
    view.setUint8(4, 0x00);
    view.setUint8(5, 0xc0); // 0xc00000 = negative half scale
    const buffer = makeWav({
      format: WAVE_FORMAT_PCM,
      channels: 1,
      sampleRate: 48000,
      bitsPerSample: 24,
      data,
    });
    const parsed = parseWav(buffer);
    expect(parsed.supported).toBe(true);
    expect(parsed.data[0][0]).toBeCloseTo(0.5, 6);
    expect(parsed.data[0][1]).toBeCloseTo(-0.5, 6);
  });

  it('decodes IEEE float32 PCM', () => {
    const data = new Uint8Array(8);
    const view = new DataView(data.buffer);
    view.setFloat32(0, 0.25, true);
    view.setFloat32(4, -0.75, true);
    const buffer = makeWav({
      format: WAVE_FORMAT_IEEE_FLOAT,
      channels: 1,
      sampleRate: 96000,
      bitsPerSample: 32,
      data,
    });
    const parsed = parseWav(buffer);
    expect(parsed.supported).toBe(true);
    expect(parsed.sampleRate).toBe(96000);
    expect(parsed.data[0][0]).toBeCloseTo(0.25, 6);
    expect(parsed.data[0][1]).toBeCloseTo(-0.75, 6);
  });

  it('finds chunks regardless of order', () => {
    const buffer = makeWav({
      format: WAVE_FORMAT_PCM,
      channels: 1,
      sampleRate: 32000,
      bitsPerSample: 16,
      data: pcm16(1234),
      dataFirst: true,
    });
    const parsed = parseWav(buffer);
    expect(parsed.supported).toBe(true);
    expect(parsed.sampleRate).toBe(32000);
    expect(parsed.data[0][0]).toBeCloseTo(1234 / 32768, 6);
  });

  it('rejects non-RIFF input', () => {
    const buffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).buffer;
    expect(parseWav(buffer).supported).toBe(false);
  });

  it('rejects unsupported bit depths but keeps header info', () => {
    const buffer = makeWav({
      format: WAVE_FORMAT_PCM,
      channels: 1,
      sampleRate: 44100,
      bitsPerSample: 12,
      data: new Uint8Array(4),
    });
    const parsed = parseWav(buffer);
    expect(parsed.supported).toBe(false);
    expect(parsed.sampleRate).toBe(44100);
  });
});
