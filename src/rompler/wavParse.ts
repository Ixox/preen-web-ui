/**
 * Minimal, dependency-free RIFF/WAVE decoder for uncompressed audio.
 *
 * This deliberately does not use Web Audio's `decodeAudioData`, which always
 * resamples the decoded buffer to the AudioContext sample rate and therefore
 * loses the file's true sample rate. Parsing the header ourselves keeps the
 * original rate and the raw PCM samples intact.
 */

export interface ParsedWav {
  /** True when the file is an uncompressed PCM/float WAV we can decode. */
  supported: boolean;
  /** Sample rate declared in the `fmt ` chunk, in Hz. */
  sampleRate: number;
  /** Number of audio channels. */
  channels: number;
  /** Bits per sample declared in the `fmt ` chunk. */
  bitsPerSample: number;
  /** WAVE format tag (1 = PCM, 3 = IEEE float, 0xFFFE = extensible). */
  format: number;
  /** Deinterleaved samples in [-1, 1]. Empty when `supported` is false. */
  data: number[][];
}

const WAVE_FORMAT_PCM = 0x0001;
const WAVE_FORMAT_IEEE_FLOAT = 0x0003;
const WAVE_FORMAT_EXTENSIBLE = 0xfffe;

function fourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function unsupported(sampleRate = 0, channels = 0, bitsPerSample = 0, format = 0): ParsedWav {
  return { supported: false, sampleRate, channels, bitsPerSample, format, data: [] };
}

/**
 * Resolve the effective format tag of a `fmt ` chunk, unwrapping
 * WAVE_FORMAT_EXTENSIBLE to the first two bytes of its SubFormat GUID.
 */
function resolveFormat(view: DataView, fmtOffset: number, fmtSize: number): number {
  const format = view.getUint16(fmtOffset, true);
  if (format !== WAVE_FORMAT_EXTENSIBLE || fmtSize < 40) return format;
  // cbSize(2) + validBits(2) + channelMask(4) + SubFormat GUID(16).
  return view.getUint16(fmtOffset + 24, true);
}

/** Decode interleaved PCM/float samples into deinterleaved floats in [-1, 1]. */
function decodeSamples(
  view: DataView,
  dataOffset: number,
  dataLength: number,
  channels: number,
  bitsPerSample: number,
  format: number,
): number[][] {
  const bytesPerSample = bitsPerSample >> 3;
  const frameBytes = bytesPerSample * channels;
  if (frameBytes <= 0) return [];
  const frames = Math.floor(dataLength / frameBytes);
  const out: number[][] = Array.from({ length: channels }, () => new Array<number>(frames));

  for (let f = 0; f < frames; f++) {
    const frameStart = dataOffset + f * frameBytes;
    for (let c = 0; c < channels; c++) {
      const p = frameStart + c * bytesPerSample;
      let v = 0;
      if (format === WAVE_FORMAT_IEEE_FLOAT) {
        if (bitsPerSample === 32) v = view.getFloat32(p, true);
        else if (bitsPerSample === 64) v = view.getFloat64(p, true);
      } else if (bitsPerSample === 8) {
        // 8-bit WAV is unsigned, centered at 128.
        v = (view.getUint8(p) - 128) / 128;
      } else if (bitsPerSample === 16) {
        v = view.getInt16(p, true) / 32768;
      } else if (bitsPerSample === 24) {
        let s = view.getUint8(p) | (view.getUint8(p + 1) << 8) | (view.getUint8(p + 2) << 16);
        if (s & 0x800000) s |= 0xff000000;
        v = s / 8388608;
      } else if (bitsPerSample === 32) {
        v = view.getInt32(p, true) / 2147483648;
      }
      out[c][f] = Math.max(-1, Math.min(1, v));
    }
  }
  return out;
}

/**
 * Parse a RIFF/WAVE buffer. Walks the chunk list to find `fmt ` and `data`
 * regardless of their order. Returns `supported: false` for anything that is
 * not a decodable uncompressed WAV (compressed formats, truncated files, …).
 */
export function parseWav(buffer: ArrayBuffer): ParsedWav {
  if (buffer.byteLength < 12) return unsupported();
  const view = new DataView(buffer);
  if (fourCC(view, 0) !== 'RIFF' || fourCC(view, 8) !== 'WAVE') return unsupported();

  let fmtOffset = -1;
  let fmtSize = 0;
  let dataOffset = -1;
  let dataLength = 0;

  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const id = fourCC(view, offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (body + size > buffer.byteLength) {
      // A declared size past the end is truncated; accept the available bytes.
      if (id !== 'data') break;
    }
    if (id === 'fmt ' && fmtOffset < 0) {
      fmtOffset = body;
      fmtSize = size;
    } else if (id === 'data' && dataOffset < 0) {
      dataOffset = body;
      dataLength = Math.min(size, buffer.byteLength - body);
    }
    // Chunks are word-aligned (odd sizes are padded with one byte).
    offset = body + size + (size & 1);
    if (dataOffset >= 0 && fmtOffset >= 0) break;
  }

  if (fmtOffset < 0 || dataOffset < 0 || fmtSize < 16) return unsupported();

  const format = resolveFormat(view, fmtOffset, fmtSize);
  const channels = view.getUint16(fmtOffset + 2, true);
  const sampleRate = view.getUint32(fmtOffset + 4, true);
  const bitsPerSample = view.getUint16(fmtOffset + 14, true);

  const decodable =
    (format === WAVE_FORMAT_PCM && [8, 16, 24, 32].includes(bitsPerSample)) ||
    (format === WAVE_FORMAT_IEEE_FLOAT && [32, 64].includes(bitsPerSample));
  if (!decodable || channels < 1) {
    return unsupported(sampleRate, channels, bitsPerSample, format);
  }

  const data = decodeSamples(view, dataOffset, dataLength, channels, bitsPerSample, format);
  return { supported: true, sampleRate, channels, bitsPerSample, format, data };
}
