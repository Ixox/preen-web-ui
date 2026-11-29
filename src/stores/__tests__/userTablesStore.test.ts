import { describe, expect, it, vi, beforeEach } from 'vitest';

const dumpUserTable = vi.fn();

vi.mock('../../serial/Preenfm3Serial', () => ({
  getPreenfm3Serial: () => ({
    isConnected: true,
    dumpUserTable,
  }),
}));

import { useUserTablesStore } from '../userTablesStore';

function oscSamples(len: number, v: number): number[] {
  return new Array(len).fill(v);
}

describe('userTablesStore', () => {
  beforeEach(() => {
    dumpUserTable.mockReset();
    useUserTablesStore.getState().clear();
  });

  it('dumps an oscillator table lazily and caches it', async () => {
    dumpUserTable.mockResolvedValue({ target: 21, kind: 'wave', name: 'EQ', samples: oscSamples(1024, 0.5) });

    useUserTablesStore.getState().requestOsc(0);
    await vi.waitFor(() => expect(useUserTablesStore.getState().osc[0]).not.toBeNull());

    expect(dumpUserTable).toHaveBeenCalledWith(21);
    expect(useUserTablesStore.getState().osc[0]).toHaveLength(1024);
    expect(useUserTablesStore.getState().names.osc[0]).toBe('EQ');

    // Cached: a second request does not dump again.
    useUserTablesStore.getState().requestOsc(0);
    await Promise.resolve();
    expect(dumpUserTable).toHaveBeenCalledTimes(1);
  });

  it('dedupes concurrent requests for the same table', async () => {
    let resolve: (v: unknown) => void = () => {};
    dumpUserTable.mockReturnValue(new Promise((r) => { resolve = r; }));

    useUserTablesStore.getState().requestOsc(2);
    useUserTablesStore.getState().requestOsc(2);
    expect(dumpUserTable).toHaveBeenCalledTimes(1);

    resolve({ target: 23, kind: 'wave', name: 'X', samples: oscSamples(1024, 0) });
    await vi.waitFor(() => expect(useUserTablesStore.getState().osc[2]).not.toBeNull());
  });

  it('maps envelope indices to targets 31..34', async () => {
    dumpUserTable.mockResolvedValue({ target: 33, kind: 'env', name: 'ENV', samples: oscSamples(64, 0.2) });
    useUserTablesStore.getState().requestEnv(2);
    await vi.waitFor(() => expect(useUserTablesStore.getState().env[2]).not.toBeNull());
    expect(dumpUserTable).toHaveBeenCalledWith(33);
    expect(useUserTablesStore.getState().env[2]).toHaveLength(64);
  });

  it('keeps the table unloaded when the dump fails', async () => {
    dumpUserTable.mockRejectedValue(new Error('boom'));
    useUserTablesStore.getState().requestOsc(1);
    await vi.waitFor(() => expect(useUserTablesStore.getState().loading).toHaveLength(0));
    expect(useUserTablesStore.getState().osc[1]).toBeNull();
  });
});
