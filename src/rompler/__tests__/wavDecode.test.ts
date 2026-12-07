import { describe, expect, it } from 'vitest';
import { decodeWavBytes } from '../wavDecode';
import { encodeMonoWav } from '../sampleOps';

describe('decodeWavBytes', () => {
  it('preserves the true sample rate of a 32 kHz WAV (no 48 kHz resampling)', async () => {
    const { wav } = encodeMonoWav([0, 0.5, -0.5, 1], 32000);
    const buffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);

    const sample = await decodeWavBytes(buffer, 'KICK.wav');

    expect(sample.sampleRate).toBe(32000);
    expect(sample.channels).toHaveLength(1);
    expect(sample.channels[0]).toHaveLength(4);
    expect(sample.name).toBe('KICK');
  });

  it('derives the sample name from the file name', async () => {
    const { wav } = encodeMonoWav([0, 0], 32000);
    const buffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
    const sample = await decodeWavBytes(buffer, 'my-long-sample.wav');
    expect(sample.name).toBe('my-long-');
  });
});
