let ctx: AudioContext | null = null;
let current: AudioBufferSourceNode | null = null;

function getContext(): AudioContext {
  if (!ctx) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error('Web Audio not supported');
    ctx = new AudioCtx();
  }
  return ctx;
}

export interface PlayRange {
  start: number;
  end: number;
}

/**
 * Play per-channel samples at their native sample rate.
 * One channel = mono, two channels = stereo.
 * When `range` is given, only the `[start, end)` slice is played.
 */
export function playChannels(
  channels: number[][],
  sampleRate: number,
  onEnded?: () => void,
  range?: PlayRange,
): void {
  stopPlayback();
  const fullLength = channels[0]?.length ?? 0;
  if (channels.length === 0 || fullLength === 0) {
    onEnded?.();
    return;
  }

  const start = range ? Math.max(0, Math.min(fullLength, range.start)) : 0;
  const end = range ? Math.max(start, Math.min(fullLength, range.end)) : fullLength;
  const length = end - start;
  if (length === 0) {
    onEnded?.();
    return;
  }

  const context = getContext();
  if (context.state === 'suspended') void context.resume();

  const buffer = context.createBuffer(channels.length, length, sampleRate);
  channels.forEach((channel, i) => {
    buffer.copyToChannel(Float32Array.from(channel.slice(start, end)), i);
  });

  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.onended = () => {
    if (current === source) {
      current = null;
      onEnded?.();
    }
  };
  source.start();
  current = source;
}

/** Stop any sample currently playing. */
export function stopPlayback(): void {
  if (!current) return;
  const source = current;
  current = null;
  try {
    source.stop();
  } catch {
    // already stopped
  }
}
