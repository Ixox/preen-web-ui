import { normalizeChannels } from './sampleOps';
import { parseWav } from './wavParse';
import { MAX_SAMPLE_NAME, type RomplerSample } from '../stores/romplerStore';

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}

function isWavFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith('.wav') || file.type === 'audio/wav' || file.type === 'audio/x-wav';
}

/**
 * Decode a WAV file into normalized per-channel samples ready for the Rompler
 * editor. Only mono and stereo files are supported. The sample name is the
 * first 8 characters of the file basename.
 */
export async function decodeWav(file: File): Promise<RomplerSample> {
  if (!isWavFile(file)) {
    throw new Error('Only .wav files are supported');
  }
  return decodeWavBytes(await file.arrayBuffer(), file.name);
}

/**
 * Decode WAV bytes into normalized per-channel samples. `name` is the source
 * file name used to derive the sample name.
 *
 * Uncompressed PCM/float WAVs are decoded directly from the RIFF header so the
 * original sample rate is preserved. Anything else (compressed formats, …)
 * falls back to Web Audio, pinned to the declared rate when it is known.
 */
export async function decodeWavBytes(
  data: ArrayBuffer,
  name: string,
): Promise<RomplerSample> {
  const parsed = parseWav(data);
  let channels: number[][];
  let sampleRate: number;

  if (parsed.supported) {
    channels = parsed.data;
    sampleRate = parsed.sampleRate;
  } else {
    ({ channels, sampleRate } = await decodeWithWebAudio(data, parsed.sampleRate));
  }

  if (channels.length > 2) {
    throw new Error('Only mono or stereo files are supported');
  }
  if (channels.length === 0) {
    throw new Error('No audio data found in WAV file');
  }

  return {
    name: baseName(name).slice(0, MAX_SAMPLE_NAME),
    channels: normalizeChannels(channels),
    sampleRate,
  };
}

/**
 * Fallback decoder for WAVs the manual parser cannot handle. When the header's
 * sample rate is known, the context is created at that rate so Web Audio does
 * not silently resample the audio to the hardware rate.
 */
async function decodeWithWebAudio(
  data: ArrayBuffer,
  declaredRate: number,
): Promise<{ channels: number[][]; sampleRate: number }> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('Unsupported WAV format');

  const ctx = declaredRate > 0 ? new AudioCtx({ sampleRate: declaredRate }) : new AudioCtx();
  let audio: AudioBuffer;
  try {
    audio = await ctx.decodeAudioData(data.slice(0));
  } finally {
    void ctx.close();
  }

  const channels: number[][] = [];
  for (let c = 0; c < audio.numberOfChannels; c++) {
    channels.push(Array.from(audio.getChannelData(c)));
  }
  return { channels, sampleRate: declaredRate > 0 ? declaredRate : audio.sampleRate };
}
