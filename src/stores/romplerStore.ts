import { create } from 'zustand';

export const MAX_SAMPLE_NAME = 8;

export interface RomplerSample {
  name: string;
  /** Per-channel normalized samples ([-1, 1]). One array for mono, two for stereo. */
  channels: number[][];
  sampleRate: number;
}

interface RomplerState {
  sample: RomplerSample | null;
  setSample: (sample: RomplerSample) => void;
  setChannels: (channels: number[][]) => void;
  setName: (name: string) => void;
  clear: () => void;
}

const clampName = (name: string): string => name.slice(0, MAX_SAMPLE_NAME);

export const useRomplerStore = create<RomplerState>((set) => ({
  sample: null,
  setSample: (sample) =>
    set({ sample: { ...sample, name: clampName(sample.name) } }),
  setChannels: (channels) =>
    set((state) =>
      state.sample
        ? { sample: { ...state.sample, channels: channels.map((c) => c.slice()) } }
        : state,
    ),
  setName: (name) =>
    set((state) =>
      state.sample ? { sample: { ...state.sample, name: clampName(name) } } : state,
    ),
  clear: () => set({ sample: null }),
}));
