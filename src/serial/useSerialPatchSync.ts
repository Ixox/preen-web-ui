import { useEffect, useState } from 'react';
import { getSynthClient } from '../synth/createSynthClient';
import { getPreenfm3Serial } from './Preenfm3Serial';
import { useSynthStore } from '../stores/synthStore';
import { usePatchStore } from '../stores/patchStore';
import { useUserTablesStore } from '../stores/userTablesStore';
import type { SerialSynthClient } from './SerialSynthClient';

/**
 * Find the preset name for a timbre from the `dump 10` list, if available.
 */
function presetNameForTimbre(timbre: number): string | null {
  const presets = getPreenfm3Serial().getSnapshot().presets;
  const entry = presets.find((p) => Number(p.num) === timbre);
  const name = entry?.name?.trim();
  return name ? name : null;
}

/**
 * Keeps the editor in sync with the USB-console backend:
 * - applies incoming `E` parameter events to the current patch;
 * - on connect and whenever the selected timbre changes, sets the client
 *   timbre and loads a fresh `dump <timbre>` dump into the store;
 * - mirrors the timbre's preset name (from `dump 10`) into the patch name.
 *
 * Safe to call in MIDI mode too: the serial connection is not open, so the
 * timbre effect never runs and `setTimbre` is absent on the MIDI client.
 */
export function useSerialPatchSync(): void {
  const selectedTimbre = useSynthStore((s) => s.selectedTimbre);
  const [connected, setConnected] = useState(() => getPreenfm3Serial().isConnected);

  useEffect(() => {
    const serial = getPreenfm3Serial();
    setConnected(serial.isConnected);
    return serial.on('connection', ({ level }) => setConnected(level === 'ok'));
  }, []);

  // Apply incoming device edits to the current patch.
  useEffect(() => {
    const client = getSynthClient();
    return client.onEvent((event) => {
      if (event.type === 'patch.update') {
        usePatchStore.getState().applyIncomingPatchUpdate(event.apply);
      }
    });
  }, []);

  // Mirror the selected timbre's preset name into the patch name.
  useEffect(() => {
    const apply = () => {
      const name = presetNameForTimbre(selectedTimbre);
      if (name) usePatchStore.getState().applyDevicePatchName(name);
    };
    apply();
    return getPreenfm3Serial().on('presets', apply);
  }, [selectedTimbre]);

  // Load the selected timbre on connect / timbre change.
  useEffect(() => {
    if (!connected) return;
    const client = getSynthClient() as Partial<SerialSynthClient>;
    if (typeof client.setTimbre !== 'function' || typeof client.pullPatch !== 'function') {
      return;
    }
    client.setTimbre(selectedTimbre);
    let cancelled = false;
    client
      .pullPatch()
      .then((patch) => {
        if (cancelled) return;
        usePatchStore.getState().loadPatch(patch);
        // The preset dump carries engine params but not the name; take it from
        // the `dump 10` list when available.
        const name = presetNameForTimbre(selectedTimbre);
        if (name) usePatchStore.getState().applyDevicePatchName(name);
      })
      .catch((e: unknown) => {
        if (!cancelled) console.warn('[serial] timbre dump failed', e);
      });
    return () => {
      cancelled = true;
    };
  }, [connected, selectedTimbre]);

  // Prewarm the user osc/env tables (names + samples) once on connect so the
  // Global page's selectors can list names without extra latency.
  useEffect(() => {
    if (!connected) return;
    useUserTablesStore.getState().requestAll();
  }, [connected]);
}
