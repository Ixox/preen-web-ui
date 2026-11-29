import { registerSynthClient } from '../synth/createSynthClient';
import { SerialSynthClient } from './SerialSynthClient';

let registered: SerialSynthClient | null = null;

/** Register the USB-console (serial) client as the active synth backend. */
export function registerSerialSynthClient(): SerialSynthClient {
  if (!registered) {
    registered = new SerialSynthClient();
    registerSynthClient(registered);
  }
  return registered;
}
