import { create } from 'zustand';
import { getPreenfm3Serial } from '../serial/Preenfm3Serial';
import { ENV_LEN, OSC_LEN, resampleToLength } from '../serial/wavImport';

/** Base target numbers on the USB console. */
const OSC_TARGET_BASE = 21; // 21..26 → osc user 1..6
const ENV_TARGET_BASE = 31; // 31..34 → env user 1..4

export const OSC_USER_COUNT = 6;
export const ENV_USER_COUNT = 4;

interface UserTablesState {
  /** 1024-sample oscillator tables (index 0..5), or null if not loaded. */
  osc: (number[] | null)[];
  /** 64-sample envelope curves (index 0..3), or null if not loaded. */
  env: (number[] | null)[];
  names: { osc: (string | null)[]; env: (string | null)[] };
  /** Target numbers currently being dumped. */
  loading: number[];

  /** Lazily dump oscillator table `index` (0-based) if not cached/in flight. */
  requestOsc: (index: number) => void;
  /** Lazily dump envelope table `index` (0-based) if not cached/in flight. */
  requestEnv: (index: number) => void;
  /** Dump every oscillator and envelope table (used on connect). */
  requestAll: () => void;
  /** Store an oscillator table (used by the Global editor after edits). */
  setOsc: (index: number, samples: number[], name?: string | null) => void;
  /** Store an envelope table (used by the Global editor after edits). */
  setEnv: (index: number, samples: number[], name?: string | null) => void;
  /** Drop all cached tables (e.g. on disconnect). */
  clear: () => void;
}

function emptySamples(n: number): (number[] | null)[] {
  return new Array<number[] | null>(n).fill(null);
}

function emptyNames(n: number): (string | null)[] {
  return new Array<string | null>(n).fill(null);
}

function sameTarget(loading: number[], target: number): boolean {
  return loading.includes(target);
}

export const useUserTablesStore = create<UserTablesState>((set, get) => {
  const fetchTable = async (
    kind: 'osc' | 'env',
    index: number,
  ): Promise<void> => {
    const target = (kind === 'osc' ? OSC_TARGET_BASE : ENV_TARGET_BASE) + index;
    const state = get();
    const cached = kind === 'osc' ? state.osc[index] : state.env[index];
    if (cached || sameTarget(state.loading, target)) return;

    const serial = getPreenfm3Serial();
    if (!serial.isConnected) return;

    set((s) => ({ loading: [...s.loading, target] }));
    try {
      const dump = await serial.dumpUserTable(target);
      const len = kind === 'osc' ? OSC_LEN : ENV_LEN;
      const samples = resampleToLength(dump.samples, len);
      if (kind === 'osc') {
        set((s) => {
          const osc = [...s.osc];
          const names = { ...s.names, osc: [...s.names.osc] };
          osc[index] = samples;
          names.osc[index] = dump.name || null;
          return { osc, names };
        });
      } else {
        set((s) => {
          const env = [...s.env];
          const names = { ...s.names, env: [...s.names.env] };
          env[index] = samples;
          names.env[index] = dump.name || null;
          return { env, names };
        });
      }
    } catch (e) {
      // Keep it unloaded; the caller shows a "not loaded" state and can retry.
      console.warn(`[userTables] dump ${kind} ${index + 1} failed`, e);
    } finally {
      set((s) => ({ loading: s.loading.filter((t) => t !== target) }));
    }
  };

  return {
    osc: emptySamples(OSC_USER_COUNT),
    env: emptySamples(ENV_USER_COUNT),
    names: { osc: emptyNames(OSC_USER_COUNT), env: emptyNames(ENV_USER_COUNT) },
    loading: [],

    requestOsc: (index) => {
      if (index < 0 || index >= OSC_USER_COUNT) return;
      void fetchTable('osc', index);
    },
    requestEnv: (index) => {
      if (index < 0 || index >= ENV_USER_COUNT) return;
      void fetchTable('env', index);
    },
    requestAll: () => {
      // Sequential: the console client handles one dump at a time, so firing
      // them in parallel would race the busy flag and drop most requests.
      // `fetchTable` swallows per-table errors, so one failure won't stop the
      // remaining tables from loading.
      void (async () => {
        for (let i = 0; i < OSC_USER_COUNT; i++) await fetchTable('osc', i);
        for (let i = 0; i < ENV_USER_COUNT; i++) await fetchTable('env', i);
      })();
    },
    setOsc: (index, samples, name = null) =>
      set((s) => {
        const osc = [...s.osc];
        const names = { ...s.names, osc: [...s.names.osc] };
        osc[index] = samples.slice();
        names.osc[index] = name;
        return { osc, names };
      }),
    setEnv: (index, samples, name = null) =>
      set((s) => {
        const env = [...s.env];
        const names = { ...s.names, env: [...s.names.env] };
        env[index] = samples.slice();
        names.env[index] = name;
        return { env, names };
      }),
    clear: () =>
      set({
        osc: emptySamples(OSC_USER_COUNT),
        env: emptySamples(ENV_USER_COUNT),
        names: { osc: emptyNames(OSC_USER_COUNT), env: emptyNames(ENV_USER_COUNT) },
        loading: [],
      }),
  };
});
