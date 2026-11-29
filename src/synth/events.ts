import type { Patch } from '../types/patch';
import type { SynthCapabilities } from './types';

export type IncomingEvent =
  | { type: 'patch.update'; apply: (patch: Patch) => void }
  | { type: 'capabilities'; partial: Partial<SynthCapabilities> }
  | { type: 'patch'; patch: Patch };
