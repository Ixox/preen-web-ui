import { useMemo } from 'react';
import { USE_CONSOLE_DEVICE } from '../config';
import { useMidiStore } from '../midi/usePreenFM3Midi';
import { useSynthStore } from '../stores/synthStore';
import { useConsolePresets } from '../serial/useConsolePresets';
import { useSerialConnection } from '../serial/useSerialConnection';
import {
  DEFAULT_ENGINE,
  ENGINE_TABS,
  TAB_META,
  TAB_ORDER,
  normalizeEngine,
  type AppScreen,
  type EngineId,
  type TabMeta,
} from './tabs';

export interface VisibleTabsOptions {
  consoleMode: boolean;
  connected: boolean;
  /** Preset `field` of the selected timbre, if known. */
  presetField: string | null | undefined;
  /** Whether a MIDI output is selected. */
  midiConnected: boolean;
}

/**
 * Pure visibility resolver: given the connection and engine state, return the
 * ordered list of tabs that should be shown.
 */
export function visibleTabsFor({
  consoleMode,
  connected,
  presetField,
  midiConnected,
}: VisibleTabsOptions): TabMeta[] {
  const engine: EngineId | null = consoleMode
    ? connected
      ? normalizeEngine(presetField)
      : null
    : midiConnected
      ? DEFAULT_ENGINE
      : null;

  const engineTabs = engine ? ENGINE_TABS[engine] : [];
  const visible = new Set<AppScreen>(engineTabs);
  if (engine) visible.add('preenfm3');

  return TAB_ORDER.filter((id) => {
    const meta = TAB_META[id];
    if (meta.always) return true;
    if (meta.midiOnly) return !consoleMode;
    if (meta.consoleOnly) return consoleMode && connected;
    return visible.has(id);
  }).map((id) => TAB_META[id]);
}

/** React hook: the tabs visible for the current backend/connection/engine. */
export function useVisibleTabs(): TabMeta[] {
  const selectedTimbre = useSynthStore((s) => s.selectedTimbre);
  const presets = useConsolePresets();
  const serialConnected = useSerialConnection();
  const midiOutput = useMidiStore((s) => s.selectedOutput);

  const presetField = presets.find((p) => Number(p.num) === selectedTimbre)?.field;

  return useMemo(
    () =>
      visibleTabsFor({
        consoleMode: USE_CONSOLE_DEVICE,
        connected: serialConnected,
        presetField,
        midiConnected: Boolean(midiOutput),
      }),
    [serialConnected, presetField, midiOutput],
  );
}
