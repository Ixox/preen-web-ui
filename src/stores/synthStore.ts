import { create } from 'zustand';
import {
  DEFAULT_CAPABILITIES,
  mergeCapabilities,
  type Capabilities,
} from '../params/capabilities';

interface SynthState {
  pfm3Version: number | null;
  midiConnectionType: 'none' | 'usb' | 'din' | 'webmidi' | 'unknown';
  capabilities: Capabilities;
  /** Selected instrument/timbre (1..6) edited by the Patch/Modulation/Arp tabs. */
  selectedTimbre: number;
  setPfm3Version: (version: number | null) => void;
  setMidiConnectionType: (type: SynthState['midiConnectionType']) => void;
  setCapabilities: (capabilities: Capabilities) => void;
  mergeCapabilities: (partial: Partial<Capabilities>) => void;
  resetCapabilities: () => void;
  setSelectedTimbre: (timbre: number) => void;
}

export const useSynthStore = create<SynthState>((set) => ({
  pfm3Version: null,
  midiConnectionType: 'none',
  capabilities: { ...DEFAULT_CAPABILITIES },
  selectedTimbre: 1,
  setPfm3Version: (version) => set({ pfm3Version: version }),
  setMidiConnectionType: (type) => set({ midiConnectionType: type }),
  setCapabilities: (capabilities) => set({ capabilities }),
  mergeCapabilities: (partial) =>
    set((state) => ({ capabilities: mergeCapabilities(state.capabilities, partial) })),
  resetCapabilities: () => set({ capabilities: { ...DEFAULT_CAPABILITIES } }),
  setSelectedTimbre: (timbre) =>
    set({ selectedTimbre: Math.min(6, Math.max(1, Math.round(timbre))) }),
}));
