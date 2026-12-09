import { describe, it, expect } from 'vitest';
import { visibleTabsFor } from '../useVisibleTabs';
import type { AppScreen } from '../tabs';

const ids = (tabs: { id: AppScreen }[]): AppScreen[] => tabs.map((t) => t.id);

describe('visibleTabsFor', () => {
  it('shows the PFM3 tabs when connected with a PFM3 instrument', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: true,
          connected: true,
          presetField: 'PFM3',
          midiConnected: false,
        }),
      ),
    ).toEqual(['preenfm3', 'banks', 'user', 'patch', 'modulations', 'arp']);
  });

  it('shows only the console tab when disconnected', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: true,
          connected: false,
          presetField: 'PFM3',
          midiConnected: false,
        }),
      ),
    ).toEqual(['preenfm3']);
  });

  it('shows the console, Banks and PreenSamp tabs for a PSAM instrument', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: true,
          connected: true,
          presetField: 'PSAM',
          midiConnected: false,
        }),
      ),
    ).toEqual(['preenfm3', 'banks', 'samples', 'rompler']);
  });

  it('still recognises the legacy ROMP engine name', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: true,
          connected: true,
          presetField: 'ROMP',
          midiConnected: false,
        }),
      ),
    ).toEqual(['preenfm3', 'banks', 'samples', 'rompler']);
  });

  it('shows the console and Banks tabs for an unknown engine once connected', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: true,
          connected: true,
          presetField: 'UNKNOWN',
          midiConnected: false,
        }),
      ),
    ).toEqual(['preenfm3', 'banks']);
  });

  it('hides Banks in MIDI mode', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: false,
          connected: false,
          presetField: null,
          midiConnected: true,
        }),
      ),
    ).not.toContain('banks');
  });

  it('assumes PFM3 in MIDI mode and adds the MIDI-only tabs', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: false,
          connected: false,
          presetField: null,
          midiConnected: true,
        }),
      ),
    ).toEqual(['preenfm3', 'user', 'patch', 'modulations', 'arp', 'tools', 'community']);
  });

  it('shows the console plus MIDI-only tabs in MIDI mode without an output', () => {
    expect(
      ids(
        visibleTabsFor({
          consoleMode: false,
          connected: false,
          presetField: null,
          midiConnected: false,
        }),
      ),
    ).toEqual(['preenfm3', 'tools', 'community']);
  });
});
