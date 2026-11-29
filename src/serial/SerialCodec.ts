import type { Patch } from '../types/patch';
import type { IncomingEvent } from '../synth/events';
import type { ProtocolCodec } from '../synth/ProtocolCodec';
import type { EncodedMessage, PushOptions, SynthCapabilities, SynthCommand } from '../synth/types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Minimal line-delimited JSON codec for a hypothetical proprietary serial
 * protocol over USB (WebSerial).
 *
 * This is a reference stub: it demonstrates that a second protocol only needs to
 * implement `ProtocolCodec`. Wire it with `WebSerialTransport` and register a
 * `SerialSynthClient`; no UI or store changes are required.
 *
 * Frame format (one JSON object per line):
 *   {"cmd":"operator.pan","args":[1,0.5]}
 *   {"event":"capabilities","partial":{"featureBits":3}}
 */
export class SerialCodec implements ProtocolCodec {
  encode(command: SynthCommand): EncodedMessage[] {
    const frame = JSON.stringify({ cmd: command.type, args: command });
    return [{ bytes: encoder.encode(`${frame}\n`), immediate: true }];
  }

  decode(message: EncodedMessage): IncomingEvent[] {
    const text = decoder.decode(message.bytes).trim();
    if (!text) return [];
    const parsed = JSON.parse(text) as {
      event?: string;
      partial?: Partial<SynthCapabilities>;
      patch?: Patch;
    };
    if (parsed.event === 'capabilities') {
      return [{ type: 'capabilities', partial: parsed.partial ?? {} }];
    }
    if (parsed.event === 'patch' && parsed.patch) {
      return [{ type: 'patch', patch: parsed.patch }];
    }
    return [];
  }

  encodePatch(patch: Patch, options?: PushOptions): EncodedMessage[] {
    void options;
    return [{ bytes: encoder.encode(`${JSON.stringify({ cmd: 'patch.push', patch })}\n`), immediate: true }];
  }

  decodePatch(messages: EncodedMessage[]): Patch {
    for (const message of messages) {
      const parsed = JSON.parse(decoder.decode(message.bytes).trim()) as { patch?: Patch };
      if (parsed.patch) return parsed.patch;
    }
    throw new Error('SerialCodec: no patch in messages');
  }
}
