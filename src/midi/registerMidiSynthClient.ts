import { registerSynthClient } from '../synth/createSynthClient';
import { MidiNrpnClient } from './MidiNrpnClient';

let registered = false;

/** Register the MIDI/NRPN client as the active synth backend (idempotent). */
export function registerMidiSynthClient(): void {
  if (registered) return;
  registerSynthClient(new MidiNrpnClient());
  registered = true;
}
