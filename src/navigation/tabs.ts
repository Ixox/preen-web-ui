export type AppScreen =
  | 'preenfm3'
  | 'banks'
  | 'user'
  | 'patch'
  | 'modulations'
  | 'arp'
  | 'samples'
  | 'rompler'
  | 'effects'
  | 'tools'
  | 'community';

export type EngineId = 'PFM3' | 'PSAM';

/** Engine assumed when no preset field is available (e.g. MIDI mode). */
export const DEFAULT_ENGINE: EngineId = 'PFM3';

export interface TabMeta {
  id: AppScreen;
  labelKey: string;
  /** Always visible, regardless of engine (the Preenfm3 console). */
  always?: boolean;
  /** Only available in MIDI mode (hidden in console mode). */
  midiOnly?: boolean;
  /** Only available in console mode once connected (hidden in MIDI mode). */
  consoleOnly?: boolean;
  /** Uses the starfield "plunge" movement. */
  plunge?: boolean;
  /** Stays mounted across tab switches to preserve state. */
  keepMounted?: boolean;
}

/** Order in which tabs are displayed. */
export const TAB_ORDER: AppScreen[] = [
  'preenfm3',
  'banks',
  'user',
  'patch',
  'modulations',
  'arp',
  'samples',
  'rompler',
  'tools',
  'community',
];

export const TAB_META: Record<AppScreen, TabMeta> = {
  preenfm3: { id: 'preenfm3', labelKey: 'nav.preenfm3', always: true },
  banks: { id: 'banks', labelKey: 'nav.banks', consoleOnly: true },
  user: { id: 'user', labelKey: 'nav.user' },
  patch: { id: 'patch', labelKey: 'nav.patch', plunge: true },
  modulations: { id: 'modulations', labelKey: 'nav.modulations', plunge: true },
  arp: { id: 'arp', labelKey: 'nav.arp', plunge: true },
  samples: { id: 'samples', labelKey: 'nav.manage' },
  rompler: { id: 'rompler', labelKey: 'nav.edit' },
  effects: { id: 'effects', labelKey: 'nav.effects' },
  tools: { id: 'tools', labelKey: 'nav.tools', midiOnly: true, keepMounted: true },
  community: { id: 'community', labelKey: 'nav.community', midiOnly: true },
};

/**
 * Engine → tabs association. This is the single place to edit which tabs are
 * shown for each instrument engine. Add a new engine by adding an entry here
 * (and an `EngineId` above). Add a new tab by adding it to `TAB_ORDER` and
 * `TAB_META`, then referencing it in the relevant engine arrays.
 */
export const ENGINE_TABS: Record<EngineId, AppScreen[]> = {
  PFM3: ['user', 'patch', 'modulations', 'arp'],
  PSAM: ['samples', 'rompler'],
};

/**
 * Legacy engine names still reported by older firmware builds. They map onto
 * the current engine id so the tabs keep working after a rename.
 */
const ENGINE_ALIASES: Record<string, EngineId> = {
  ROMP: 'PSAM',
};

/** Normalize a preset `field` value into a known engine id, or `null`. */
export function normalizeEngine(field?: string | null): EngineId | null {
  const engine = field?.trim().toUpperCase();
  if (!engine) return null;
  if (engine in ENGINE_TABS) return engine as EngineId;
  return ENGINE_ALIASES[engine] ?? null;
}
