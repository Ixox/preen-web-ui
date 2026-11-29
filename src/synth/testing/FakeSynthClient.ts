import type { Patch } from '../../types/patch';
import type { IncomingEvent } from '../events';
import { BaseSynthClient } from '../SynthClient';
import type {
  ConnectOptions,
  EncodedMessage,
  SynthCommand,
  SynthPort,
  SynthState,
} from '../types';
import { LoopbackCodec } from './LoopbackCodec';

const INPUT_PORT: SynthPort = { id: 'fake-in', name: 'Fake Synth In', direction: 'in' };
const OUTPUT_PORT: SynthPort = { id: 'fake-out', name: 'Fake Synth Out', direction: 'out' };

const INITIAL_CAPABILITIES = { featureBits: 0, lfoShapeMax: 7, protocolVersion: 1 };

/**
 * In-memory `SynthClient` used to drive the application without any hardware or
 * WebMIDI. It records every command and encoded message, and lets tests inject
 * device-originated events and configure the response to a patch pull.
 */
export class FakeSynthClient extends BaseSynthClient {
  readonly commands: SynthCommand[] = [];
  readonly messages: EncodedMessage[] = [];
  private pullResponse: Patch | null = null;
  private state: SynthState = {
    connection: 'disconnected',
    input: null,
    output: null,
    channel: 1,
    capabilities: { ...INITIAL_CAPABILITIES },
    error: null,
  };

  constructor() {
    super(new LoopbackCodec());
  }

  async listPorts(): Promise<SynthPort[]> {
    return [INPUT_PORT, OUTPUT_PORT];
  }

  async connect(options: ConnectOptions): Promise<void> {
    this.state = {
      ...this.state,
      connection: 'connected',
      input: INPUT_PORT,
      output: OUTPUT_PORT,
      channel: options.channel ?? this.state.channel,
      error: null,
    };
  }

  disconnect(): void {
    this.state = { ...this.state, connection: 'disconnected', input: null, output: null };
  }

  getState(): SynthState {
    return this.state;
  }

  protected transmit(message: EncodedMessage): void {
    this.messages.push(message);
  }

  protected override sendCommand(command: SynthCommand): void {
    this.commands.push(command);
    if (command.type === 'patch.pull' && this.pullResponse) {
      this.emit({ type: 'patch', patch: this.pullResponse });
      return;
    }
    super.sendCommand(command);
  }

  override pullPatch(): Promise<Patch> {
    if (!this.pullResponse) {
      return Promise.reject(new Error('FakeSynthClient: no pull response configured'));
    }
    return super.pullPatch();
  }

  /** Configure the patch returned by the next `pullPatch()`. */
  setPullResponse(patch: Patch | null): void {
    this.pullResponse = patch;
  }

  /** Simulate an event coming from the device (live edit, capabilities, …). */
  inject(event: IncomingEvent): void {
    if (event.type === 'capabilities') {
      this.state = {
        ...this.state,
        capabilities: { ...this.state.capabilities, ...event.partial },
      };
    }
    this.emit(event);
  }
}
