import { describe, it, expect, beforeEach } from 'vitest';
import { usePatchStore } from '../patchStore';

describe('patchStore device name sync', () => {
  beforeEach(() => {
    usePatchStore.getState().loadPatch(usePatchStore.getState().currentPatch);
  });

  it('applyDevicePatchName sets the name without marking the patch modified', () => {
    usePatchStore.getState().markModified(false);
    usePatchStore.getState().applyDevicePatchName('My Preset');
    expect(usePatchStore.getState().currentPatch.name).toBe('My Preset');
    expect(usePatchStore.getState().isModified).toBe(false);
  });

  it('applyDevicePatchName sanitizes to printable ASCII and 12 chars', () => {
    usePatchStore.getState().applyDevicePatchName('ABCDEFGHIJKLMNOP\x01');
    expect(usePatchStore.getState().currentPatch.name).toBe('ABCDEFGHIJKL');
  });
});
