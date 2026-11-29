/**
 * Backend selection.
 *
 * Exactly one of these must be `true`. Flip them to switch the whole editor
 * between the MIDI/NRPN backend and the USB-console (serial) backend.
 *
 * Both are kept visible on purpose: the MIDI implementation stays available
 * while the console backend is being adopted.
 */
export const USE_MIDI_DEVICE = false;
export const USE_CONSOLE_DEVICE = true;

const enabledBackends: boolean[] = [USE_MIDI_DEVICE, USE_CONSOLE_DEVICE];
if (enabledBackends.filter(Boolean).length !== 1) {
  throw new Error(
    'Invalid backend configuration: exactly one of USE_MIDI_DEVICE or USE_CONSOLE_DEVICE must be true',
  );
}
