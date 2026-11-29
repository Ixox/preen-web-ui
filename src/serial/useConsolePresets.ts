import { useEffect, useState } from 'react';
import { getPreenfm3Serial } from './Preenfm3Serial';
import type { PresetEntry } from './preenfm3Parse';

/**
 * Read-only view of the preset list held by the shared serial client.
 * Kept in sync via the client's `presets` event so the menu bar can show
 * the selected instrument's preset name / engine even when the console
 * screen is not mounted.
 */
export function useConsolePresets(): PresetEntry[] {
  const client = getPreenfm3Serial();
  const [presets, setPresets] = useState<PresetEntry[]>(() => client.getSnapshot().presets);

  useEffect(() => {
    const off = client.on('presets', (items) => setPresets(items));
    return off;
  }, [client]);

  return presets;
}
