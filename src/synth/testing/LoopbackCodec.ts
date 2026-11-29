import type { Patch } from '../../types/patch';
import type { IncomingEvent } from '../events';
import type { ProtocolCodec } from '../ProtocolCodec';
import type { EncodedMessage, PushOptions, SynthCommand } from '../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Frame =
  | { kind: 'command'; command: SynthCommand }
  | { kind: 'event'; event: IncomingEvent }
  | { kind: 'patch'; patch: Patch };

function encodeFrame(frame: Frame): EncodedMessage {
  return {
    bytes: encoder.encode(JSON.stringify(frame)),
    immediate: true,
  };
}

function decodeFrame(message: EncodedMessage): Frame {
  return JSON.parse(decoder.decode(message.bytes)) as Frame;
}

/**
 * A protocol codec that frames commands/events as JSON over a byte array.
 *
 * It exists to prove the seam: an application can drive a `SynthClient` with a
 * non-MIDI encoding. It is intentionally simple (no pacing, no addressing) and
 * is meant for tests and as a reference for new protocols.
 */
export class LoopbackCodec implements ProtocolCodec {
  encode(command: SynthCommand): EncodedMessage[] {
    return [encodeFrame({ kind: 'command', command })];
  }

  decode(message: EncodedMessage): IncomingEvent[] {
    const frame = decodeFrame(message);
    return frame.kind === 'event' ? [frame.event] : [];
  }

  encodePatch(patch: Patch, options?: PushOptions): EncodedMessage[] {
    void options;
    return [encodeFrame({ kind: 'patch', patch })];
  }

  decodePatch(messages: EncodedMessage[]): Patch {
    for (const message of messages) {
      const frame = decodeFrame(message);
      if (frame.kind === 'patch') return frame.patch;
    }
    throw new Error('LoopbackCodec: no patch frame in messages');
  }

  /** Build an incoming frame from a device-originated event (test helper). */
  static eventMessage(event: IncomingEvent): EncodedMessage {
    return encodeFrame({ kind: 'event', event });
  }
}
