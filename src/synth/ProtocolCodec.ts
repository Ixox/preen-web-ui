import type { Patch } from '../types/patch';
import type { IncomingEvent } from './events';
import type { EncodedMessage, PushOptions, SynthCommand } from './types';

export interface ProtocolCodec {
  encode(command: SynthCommand): EncodedMessage[];
  decode(message: EncodedMessage): IncomingEvent[];
  encodePatch(patch: Patch, options?: PushOptions): EncodedMessage[];
  decodePatch(messages: EncodedMessage[]): Patch;
}
