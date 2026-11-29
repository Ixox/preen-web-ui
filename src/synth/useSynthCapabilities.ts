import { useEffect, useMemo } from 'react';
import { useSynthStore } from '../stores/synthStore';
import {
  supportsFeature as supportsFeatureFor,
  visibleMatrixDestNames,
  type Capabilities,
} from '../params/capabilities';
import type { CapabilityBit } from '../params';
import { getSynthClient } from './createSynthClient';
import { USE_MIDI_DEVICE } from '../config';

/** Request the firmware capability block over the active synth backend. */
export function requestCapabilities(channel: number): void {
  void channel;
  getSynthClient().queryCapabilities();
}

/**
 * Reset capabilities to the "assume full support" fallback and query the
 * device whenever the selected output or channel changes.
 */
export function useCapabilityQuery(
  selectedOutput: unknown,
  channel: number,
  enabled = USE_MIDI_DEVICE,
): void {
  useEffect(() => {
    if (!enabled) return;
    useSynthStore.getState().resetCapabilities();
    if (!selectedOutput) return;
    requestCapabilities(channel);
  }, [selectedOutput, channel, enabled]);
}

export function useCapabilities(): Capabilities {
  return useSynthStore((state) => state.capabilities);
}

export function useSupportsFeature(bit: CapabilityBit): boolean {
  return useSynthStore((state) => supportsFeatureFor(state.capabilities, bit));
}

export function useLfoShapeMax(): number {
  return useSynthStore((state) => state.capabilities.lfoShapeMax);
}

export function useVisibleMatrixDestinations(): string[] {
  const capabilities = useCapabilities();
  return useMemo(() => visibleMatrixDestNames(capabilities), [capabilities]);
}
