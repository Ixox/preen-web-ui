import { WebMidi, Input, Output } from 'webmidi';
import { MIDI_CC, NRPNMessage, NRPN_COMMANDS } from '../preenFM3MidiMap';
import { debugLog } from '../../utils/debug';
import { NrpnDecoder } from '../nrpn/decode';
import { formatTimbreMfxNrpnDetail } from '../../params/preenFmConstants';

interface ControlChangeEvent {
  controller: { number: number };
  rawValue?: number;
  value?: number | boolean;
  message: { channel?: number };
}


let midiInput: Input | null = null;
let midiOutput: Output | null = null;
let midiForwardInput: Input | null = null;
let midiForwardHandler: ((e: unknown) => void) | null = null;
let currentChannel = 1; // MIDI channel 1-16
let suppressMidiOutputDepth = 0;

function isForwardedMidiMessage(data: Uint8Array): boolean {
  if (data.length === 0) return false;
  const status = data[0];
  if (status === 0xF8) return true; // MIDI clock
  const type = status & 0xF0;
  return type === 0x80 || type === 0x90 || type === 0xB0;
}

/**
 * Execute `fn` while suppressing all outgoing CC and NRPN messages.
 * Used as a defense-in-depth guard when applying incoming MIDI updates.
 */
export function runWithoutMidiOutput<T>(fn: () => T): T {
  suppressMidiOutputDepth += 1;
  try {
    return fn();
  } finally {
    suppressMidiOutputDepth -= 1;
  }
}

type DevicesChangedCallback = (devices: { inputs: Input[]; outputs: Output[] }) => void;
const devicesChangedListeners = new Set<DevicesChangedCallback>();

/**
 * Register a callback to be notified when MIDI devices are added or removed.
 * Returns an unsubscribe function.
 */
export function onDevicesChanged(callback: DevicesChangedCallback): () => void {
  devicesChangedListeners.add(callback);
  return () => devicesChangedListeners.delete(callback);
}

function notifyDevicesChanged() {
  const devices = { inputs: WebMidi.inputs, outputs: WebMidi.outputs };
  devicesChangedListeners.forEach(cb => cb(devices));
}

/**
 * Initialize Web MIDI and get available devices
 */
export async function initializeMidi(): Promise<{ inputs: Input[]; outputs: Output[] }> {
  try {
    await WebMidi.enable();
    debugLog('Web MIDI enabled');
    debugLog('Inputs:', WebMidi.inputs.map(i => i.name));
    debugLog('Outputs:', WebMidi.outputs.map(o => o.name));

    WebMidi.addListener('connected', () => {
      debugLog('🔌 MIDI device connected:', WebMidi.inputs.map(i => i.name), WebMidi.outputs.map(o => o.name));
      notifyDevicesChanged();
    });
    WebMidi.addListener('disconnected', () => {
      debugLog('🔌 MIDI device disconnected');
      notifyDevicesChanged();
    });

    return {
      inputs: WebMidi.inputs,
      outputs: WebMidi.outputs,
    };
  } catch (err) {
    console.error('Failed to enable Web MIDI:', err);
    throw err;
  }
}

/**
 * Get the current MIDI input (for scoped listeners).
 */
export function getMidiInput(): Input | null {
  return midiInput;
}

/**
 * Set the active MIDI input device
 */
export function setMidiInput(input: Input | null) {
  if (midiInput) {
    midiInput.removeListener();
  }
  midiInput = input;
}

/**
 * Set the active MIDI output device
 */
export function setMidiOutput(output: Output | null) {
  midiOutput = output;
}

export function getMidiForwardInput(): Input | null {
  return midiForwardInput;
}

/**
 * Select a second MIDI input whose notes/CC/clock are forwarded to the
 * PreenFM3 output. Pass null to stop forwarding.
 */
export function setMidiForwardInput(input: Input | null) {
  if (midiForwardInput && midiForwardHandler) {
    midiForwardInput.removeListener('midimessage', midiForwardHandler);
  }
  midiForwardInput = input;
  midiForwardHandler = null;

  if (!input || input === midiInput) return;

  const handler = (e: unknown) => {
    if (!midiOutput || midiForwardInput !== input) return;
    const event = e as { message?: { data?: Uint8Array }; data?: Uint8Array };
    const data = event.message?.data ?? event.data;
    if (!data || !isForwardedMidiMessage(data)) return;
    midiOutput.send(data);
  };

  midiForwardHandler = handler;
  input.addListener('midimessage', handler);
}

/**
 * Set the MIDI channel (1-16)
 */
export function setMidiChannel(channel: number) {
  if (channel >= 1 && channel <= 16) {
    currentChannel = channel;
  }
}

/**
 * Send a Program Change message (0xC0) — used for bank/preset navigation.
 *
 * Sequence to select a preset on the PreenFM3:
 *   1. sendCC(MIDI_CC.BANK_SELECT,     bankMSB, ch)  — CC 0  (usually 0)
 *   2. sendCC(MIDI_CC.BANK_SELECT_LSB, bankLSB, ch)  — CC 32 (bank 0-9)
 *   3. sendProgramChange(slot, ch)                    — 0xC0 (slot 0-127)
 */
export function sendProgramChange(program: number, channel: number = currentChannel) {
  if (!midiOutput) {
    console.warn('No MIDI output selected for program change');
    return;
  }
  const statusByte = 0xC0 + ((channel - 1) & 0x0F);
  midiOutput.send([statusByte, program & 0x7F]);
  debugLog(`📤 Program Change: program=${program} ch=${channel}`);
}

/**
 * Send a Control Change message
 */
export function sendCCImmediate(controller: number, value: number, channel: number = currentChannel) {
  if (suppressMidiOutputDepth > 0) return;
  if (controller === MIDI_CC.HOLD_PEDAL) return;
  if (!midiOutput) return;

  const statusByte = 0xB0 + (channel - 1);
  const midiMessage = [statusByte, controller & 0x7F, value & 0x7F];
  debugLog('🎵 MIDI bytes:', midiMessage.map(b => '0x' + b.toString(16).padStart(2, '0')).join(' '));
  debugLog('🔌 Output object:', { id: midiOutput.id, name: midiOutput.name, manufacturer: midiOutput.manufacturer });
  debugLog('🔌 Output state:', { state: midiOutput.state, connection: midiOutput.connection, type: midiOutput.type });

  try {
    const result = midiOutput.send(midiMessage);
    debugLog('📬 send() returned:', result);
    debugLog(`✅ Sent CC ${controller} = ${value} on channel ${channel} to ${midiOutput.name}`);
  } catch (sendError) {
    console.error('💥 send() threw error:', sendError);
    throw sendError;
  }
}

/**
 * Send a Control Change message.
 * Continuous controls go through the coalescing queue; pass immediate=true
 * for discrete/selection changes that must not wait.
 */
export function sendCC(controller: number, value: number, channel: number = currentChannel, immediate = false) {
  if (suppressMidiOutputDepth > 0) return;
  // Block sustain pedal (CC 64 = hold pedal).  This app never needs to send
  // it; an accidental CC 64 would lock notes in sustain on the PreenFM3.
  if (controller === MIDI_CC.HOLD_PEDAL) {
    console.warn('🚫 Blocked CC 64 (hold pedal) — never sent from the editor');
    return;
  }

  if (!midiOutput) {
    console.warn('❌ No MIDI output selected - cannot send CC');
    return;
  }

  debugLog('📨 sendCC called:', { controller, value, channel, hasOutput: !!midiOutput, outputName: midiOutput?.name });

  if (immediate) {
    sendCCImmediate(controller, value, channel);
  } else {
    enqueueCC(controller, value, channel);
  }
}

/**
 * ── Shared MIDI Send Queue ──────────────────────────────────────────────────
 *
 * NRPN and CC messages are coalesced through a latest-value map and sent in
 * 50 ms flush cycles. Real sends are paced by MIDI_SEND_GAP_MS (10 ms) so the
 * PreenFM3 firmware can process each NRPN before the next arrives.
 *
 * - The map keeps only the latest value per address.
 * - The queue may contain stale entries; they are skipped without a MIDI send.
 * - drainNRPNQueue() resolves once everything has been sent.
 */

/** Idle delay before starting a new flush cycle (ms). */
const MIDI_FLUSH_INTERVAL_MS = 50;
/** Minimum gap between two real MIDI sends (ms). */
const MIDI_SEND_GAP_MS = 10;

interface PendingNRPN {
  kind: 'nrpn';
  key: string;
  valueKey: number;
  nrpn: NRPNMessage;
  channel: number;
}

interface PendingCC {
  kind: 'cc';
  key: string;
  valueKey: number;
  controller: number;
  value: number;
  channel: number;
}

type PendingMidi = PendingNRPN | PendingCC;

const midiQueue: PendingMidi[] = [];
const latest = new Map<string, PendingMidi>();
let queueTimer: ReturnType<typeof setTimeout> | null = null;
/** Pending drain-resolve callbacks. */
let drainResolvers: (() => void)[] = [];

function nrpnKey(nrpn: NRPNMessage, channel: number): string {
  return `nrpn:${channel}:${nrpn.paramMSB}:${nrpn.paramLSB}`;
}

function nrpnValueKey(nrpn: NRPNMessage): number {
  return ((nrpn.valueMSB & 0x7F) << 7) | (nrpn.valueLSB & 0x7F);
}

function ccKey(controller: number, channel: number): string {
  return `cc:${channel}:${controller}`;
}

function resolveDrainIfIdle() {
  if (midiQueue.length === 0 && latest.size === 0 && !queueTimer) {
    const resolvers = drainResolvers;
    drainResolvers = [];
    resolvers.forEach((r) => r());
  }
}

function scheduleFlush(delay = MIDI_FLUSH_INTERVAL_MS) {
  if (queueTimer) return;
  queueTimer = setTimeout(processMidiQueue, delay);
}

/**
 * Send 4 CCs for one NRPN as a **single** send() call so that the
 * 12 bytes travel in one USB transfer (same approach as the official
 * PreenFM controller's sendBlockOfMessagesNow).
 * This prevents USB-level interleaving that could corrupt the NRPN
 * state machine on the synth — which was causing a phantom CC 64
 * (sustain / hold pedal) to be perceived by the firmware.
 */
export function sendNRPNImmediate(nrpn: NRPNMessage, channel: number) {
  if (!midiOutput) return;
  if (nrpn.paramMSB === 4 && nrpn.paramLSB >= 0 && nrpn.paramLSB <= 3) {
    const value = ((nrpn.valueMSB & 0x7F) << 7) | (nrpn.valueLSB & 0x7F);
    debugLog(`📤 [sendNRPNImmediate] Timbre & Master FX ch=${channel}: ${formatTimbreMfxNrpnDetail(nrpn.paramLSB, value)}`);
  }
  const s = 0xB0 + (channel - 1);
  midiOutput.send([
    s, 99, nrpn.paramMSB & 0x7F,   // CC 99 = NRPN param MSB
    s, 98, nrpn.paramLSB & 0x7F,   // CC 98 = NRPN param LSB
    s, 6, nrpn.valueMSB & 0x7F,   // CC 6  = Data Entry MSB
    s, 38, nrpn.valueLSB & 0x7F,   // CC 38 = Data Entry LSB
  ]);
}

function processMidiQueue() {
  queueTimer = null;

  // Skip stale entries without waiting. Stop at the first fresh entry.
  while (midiQueue.length > 0) {
    const item = midiQueue.shift()!;
    const current = latest.get(item.key);
    if (!current || current.valueKey !== item.valueKey) {
      continue;
    }

    try {
      if (item.kind === 'nrpn') {
        sendNRPNImmediate(item.nrpn, item.channel);
      } else {
        sendCCImmediate(item.controller, item.value, item.channel);
      }
    } catch (err) {
      console.error('Failed to send MIDI:', err);
    }

    latest.delete(item.key);

    // Schedule the next real send 10 ms later; do not block the UI thread.
    if (midiQueue.length > 0 || latest.size > 0) {
      queueTimer = setTimeout(processMidiQueue, MIDI_SEND_GAP_MS);
    } else {
      resolveDrainIfIdle();
    }
    return;
  }

  resolveDrainIfIdle();
}

function enqueueMidi(entry: PendingMidi) {
  const current = latest.get(entry.key);
  if (current && current.valueKey === entry.valueKey) return;
  latest.set(entry.key, entry);
  midiQueue.push(entry);
  scheduleFlush();
}

function enqueueCC(controller: number, value: number, channel: number) {
  enqueueMidi({
    kind: 'cc',
    key: ccKey(controller, channel),
    valueKey: value,
    controller,
    value,
    channel,
  });
}

function enqueueNRPN(nrpn: NRPNMessage, channel: number) {
  enqueueMidi({
    kind: 'nrpn',
    key: nrpnKey(nrpn, channel),
    valueKey: nrpnValueKey(nrpn),
    nrpn,
    channel,
  });
}

/**
 * Send an NRPN message (4 CC messages) via the rate-limited queue.
 *
 * If a message with the same NRPN address is already pending, its value is
 * updated in place (latest-value-wins deduplication).
 */
export function sendNRPN(nrpn: NRPNMessage, channel: number = currentChannel, immediate = false) {
  if (suppressMidiOutputDepth > 0) return;
  if (!midiOutput) {
    console.warn('No MIDI output selected');
    return;
  }

  if (immediate) {
    sendNRPNImmediate(nrpn, channel);
    return;
  }

  enqueueNRPN(nrpn, channel);
}

/**
 * Returns a Promise that resolves once all currently-queued NRPN messages
 * have been sent.  Useful after a batch push (sendPatch) to know when the
 * hardware has received everything.
 */
export function drainNRPNQueue(): Promise<void> {
  if (midiQueue.length === 0 && latest.size === 0 && !queueTimer) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    drainResolvers.push(resolve);
  });
}

/**
 * Clear any pending NRPN messages (e.g. when switching patches while a push
 * is still in progress).
 */
export function clearNRPNQueue() {
  midiQueue.length = 0;
  latest.clear();
  if (queueTimer) {
    clearTimeout(queueTimer);
    queueTimer = null;
  }
  const resolvers = drainResolvers;
  drainResolvers = [];
  resolvers.forEach((r) => r());
}

/**
 * Request full patch dump via NRPN
 */
export function requestPatchDump(timbre: number = 0, channel: number = currentChannel) {
  debugLog('📥 requestPatchDump called:', { timbre, channel, hasOutput: !!midiOutput, outputName: midiOutput?.name });
  debugLog('🔌 Output object:', { id: midiOutput?.id, name: midiOutput?.name, manufacturer: midiOutput?.manufacturer });

  const nrpn = {
    ...NRPN_COMMANDS.REQUEST_PATCH_DUMP,
    valueMSB: 0,
    valueLSB: timbre,
  };
  sendNRPN(nrpn, channel);
}

/**
 * Send global velocity sensitivity via NRPN
 */
export function onControlChange(callback: (controller: number, value: number, channel: number) => void) {
  if (!midiInput) {
    console.warn('No MIDI input selected');
    return;
  }

  midiInput.addListener('controlchange', (e) => {
    const controller = e.controller.number;
    const value = typeof e.value === 'number' ? e.value : 0;
    const channel = e.message.channel || 1;
    callback(controller, value, channel);
  });
}

/**
 * Listen to incoming CC messages (raw 0-127 value) — scoped version.
 * Returns an unsubscribe function that removes ONLY this listener.
 */
export function onControlChangeScoped(
  callback: (controller: number, rawValue: number, channel: number) => void,
  targetInput?: Input | null,
): (() => void) | null {
  const input = targetInput ?? midiInput;
  if (!input) {
    console.warn('No MIDI input selected');
    return null;
  }
  const handler = (e: ControlChangeEvent) => {
    const controller = e.controller.number;
    const rawValue =
      typeof e.rawValue === 'number'
        ? e.rawValue
        : typeof e.value === 'number'
          ? Math.round(e.value * 127)
          : 0;
    const channel = e.message.channel || 1;
    callback(controller, rawValue, channel);
  };

  input.addListener('controlchange', handler);

  return () => {
    input.removeListener('controlchange', handler);
  };
}

/**
 * Listen to incoming NRPN messages
 */
export function onNRPN(callback: (nrpn: NRPNMessage, channel: number) => void) {
  if (!midiInput) {
    console.warn('No MIDI input selected');
    return;
  }

  const decoder = new NrpnDecoder();

  midiInput.addListener('controlchange', (e) => {
    const channel = e.message.channel || 1;
    const controller = e.controller.number;
    // Utiliser rawValue pour avoir 0-127 au lieu de 0-1
    const value = typeof e.rawValue === 'number' ? e.rawValue : (typeof e.value === 'number' ? Math.round(e.value * 127) : 0);

    const nrpn = decoder.push(controller, value, channel);
    if (nrpn) {
      callback(nrpn, channel);
    }
  });
}

/**
 * Listen to incoming NRPN messages — scoped version.
 * Returns an unsubscribe function that removes ONLY this listener.
 * Use this when multiple independent consumers need to pull concurrently
 * (e.g. mutation slots) without interfering with each other.
 */
export function onNRPNScoped(
  callback: (nrpn: NRPNMessage, channel: number) => void,
  targetInput?: Input | null,
): (() => void) | null {
  const input = targetInput ?? midiInput;
  if (!input) {
    console.warn('No MIDI input selected');
    return null;
  }

  const decoder = new NrpnDecoder();

  const handler = (e: ControlChangeEvent) => {
    const channel = e.message.channel || 1;
    const controller = e.controller.number;
    const value =
      typeof e.rawValue === 'number'
        ? e.rawValue
        : typeof e.value === 'number'
          ? Math.round(e.value * 127)
          : 0;

    const nrpn = decoder.push(controller, value, channel);
    if (nrpn) {
      callback(nrpn, channel);
    }
  };

  input.addListener('controlchange', handler);

  return () => {
    input.removeListener('controlchange', handler);
  };
}

/**
 * Listen to SysEx messages
 */
export function onSysEx(callback: (data: Uint8Array) => void) {
  if (!midiInput) {
    console.warn('No MIDI input selected');
    return;
  }

  midiInput.addListener('sysex', (e) => {
    callback(e.data);
  });
}

/**
 * Legacy function for compatibility
 */
export const startMidiListener = (onPatchUpdate: (patchData: unknown) => void) => {
  onSysEx((data) => {
    const patchData = parseIncomingSysex(data);
    onPatchUpdate(patchData);
  });
};

/**
 * Parse incoming SysEx data (placeholder - to be implemented)
 */
function parseIncomingSysex(data: Uint8Array): unknown {
  debugLog('Received SysEx:', data);
  // TODO: Implement SysEx parsing based on PreenFM3 format
  return null;
}

/**
 * Get MIDI status
 */
export function getMidiStatus() {
  return {
    enabled: WebMidi.enabled,
    input: midiInput?.name || null,
    output: midiOutput?.name || null,
    channel: currentChannel,
    hasOutput: !!midiOutput,
    hasInput: !!midiInput,
  };
}

/**
 * Debug function to log current MIDI state
 */
export function logMidiStatus() {
  const status = getMidiStatus();
  debugLog('🔍 MIDI Status:', status);
  debugLog('  WebMIDI enabled:', status.enabled);
  debugLog('  Input:', status.input);
  debugLog('  Output:', status.output);
  debugLog('  Channel:', status.channel);
  return status;
}


export function getMidiOutput(): Output | null {
  return midiOutput;
}

export function getMidiChannel(): number {
  return currentChannel;
}


export const PREENFM3_MIDI_NAME = 'PreenFM3';

export function isPreenFM3Device(name: string | null | undefined): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  if (lower.includes('web editor')) return false;
  return lower === 'preenfm3' || lower.startsWith('preenfm3 ');
}
