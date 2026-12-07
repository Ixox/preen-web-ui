import { useEffect, useState } from 'react';
import { getSynthClient } from '../synth/createSynthClient';
import { getPreenfm3Serial } from './Preenfm3Serial';
import { useSynthStore } from '../stores/synthStore';
import { usePatchStore } from '../stores/patchStore';
import { useUserTablesStore } from '../stores/userTablesStore';
import type { SerialSynthClient } from './SerialSynthClient';
import type { StateNotification } from './preenfm3Parse';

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
 * Find the engine (`field`, e.g. `PFM3`) for a timbre from `dump 10`.
 */
function engineForTimbre(timbre: number): string | null {
  const presets = getPreenfm3Serial().getSnapshot().presets;
  const entry = presets.find((p) => Number(p.num) === timbre);
  return entry?.field?.trim() || null;
}

/** A mixer load fires one notification per timbre; coalesce them. */
const NOTIFICATION_DEBOUNCE_MS = 200;

/**
 * Keeps the editor in sync with the USB-console backend:
 * - applies incoming `E` parameter events to the current patch;
 * - reacts to `N load|engine|name` state notifications (debounced);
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

  // React to state notifications: the device changed a preset, an engine or a
  // name without emitting any `E` events.
  useEffect(() => {
    const serial = getPreenfm3Serial();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: StateNotification[] = [];

    const reloadSelectedTimbre = async () => {
      const client = getSynthClient() as Partial<SerialSynthClient>;
      if (typeof client.pullPatch !== 'function') return;
      try {
        const patch = await client.pullPatch();
        usePatchStore.getState().loadPatch(patch);
        const name = presetNameForTimbre(selectedTimbre);
        if (name) usePatchStore.getState().applyDevicePatchName(name);
      } catch (e) {
        console.warn('[serial] notification dump failed', e);
      }
    };

    const flush = () => {
      timer = null;
      const batch = pending;
      pending = [];
      if (batch.length === 0) return;

      // `dump 10` first: it carries the engine and the preset name, and feeds
      // the tab bar. It is needed for every kind.
      void serial.loadPresets('dump 10').then(() => {
        const kinds = new Set(batch.map((n) => n.kind));
        if (!kinds.has('load') && !kinds.has('engine')) return;
        const touchesSelected = batch.some((n) => n.timbre === selectedTimbre);
        if (!touchesSelected) return;

        if (kinds.has('engine') && engineForTimbre(selectedTimbre) !== 'PFM3') {
          // No `E` events follow for a non-PFM3 timbre: drop the cached patch
          // so stale PFM3 values cannot reappear.
          usePatchStore.getState().resetPatch();
          return;
        }
        void reloadSelectedTimbre();
      });
    };

    const off = serial.on('notification', (notification) => {
      pending.push(notification);
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, NOTIFICATION_DEBOUNCE_MS);
    });

    return () => {
      off();
      if (timer !== null) clearTimeout(timer);
      pending = [];
    };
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
