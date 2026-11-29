import type { AdsrState } from '../types/adsr';
import type { NoteCurve, Patch } from '../types/patch';
import { BaseSynthClient } from '../synth/SynthClient';
import type { ProtocolCodec } from '../synth/ProtocolCodec';
import type {
  ConnectOptions,
  EncodedMessage,
  EnvSegment,
  LfoEnvelope2Shape,
  LfoEnvelopeShape,
  LfoParam,
  PushOptions,
  SynthCommand,
  SynthPort,
  SynthState,
  UserPatternIndex,
} from '../synth/types';
import {
  initializeMidi,
  getMidiInput,
  getMidiOutput,
  setMidiInput,
  setMidiOutput,
  setMidiChannel,
  getMidiChannel,
  drainNRPNQueue,
  clearNRPNQueue,
  sendNRPN,
  sendProgramChange,
  onNRPNScoped,
  onDevicesChanged,
} from './transport/webMidi';
import * as encode from './nrpn/encode';
import { patchToNRPNMessages } from './nrpn/patchEncode';
import { PreenFM3Parser } from './nrpn/patchDecode';
import { CAPABILITY_NRPNS, FULL_CAPABILITIES } from '../params/preenFmConstants';

const noopCodec: ProtocolCodec = {
  encode: () => [],
  decode: () => [],
  encodePatch: () => [],
  decodePatch: () => {
    throw new Error('decodePatch is not supported by the MIDI client');
  },
};

export class MidiNrpnClient extends BaseSynthClient {
  private capabilities = { ...FULL_CAPABILITIES };
  private connection: SynthState['connection'] = 'disconnected';
  private error: string | null = null;

  constructor() {
    super(noopCodec);
    onDevicesChanged(() => this.refreshState());
  }

  async listPorts(): Promise<SynthPort[]> {
    const { inputs, outputs } = await initializeMidi();
    return [
      ...inputs.map((input) => ({ id: input.id, name: input.name ?? input.id, direction: 'in' as const })),
      ...outputs.map((output) => ({ id: output.id, name: output.name ?? output.id, direction: 'out' as const })),
    ];
  }

  async connect(options: ConnectOptions): Promise<void> {
    this.connection = 'connecting';
    try {
      const { inputs, outputs } = await initializeMidi();
      const input = options.inputId ? inputs.find((i) => i.id === options.inputId) ?? null : null;
      const output = options.outputId ? outputs.find((o) => o.id === options.outputId) ?? null : null;
      setMidiInput(input);
      setMidiOutput(output);
      if (options.channel) setMidiChannel(options.channel);
      this.connection = 'connected';
      this.error = null;
    } catch (err) {
      this.connection = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  disconnect(): void {
    setMidiInput(null);
    setMidiOutput(null);
    this.connection = 'disconnected';
  }

  getState(): SynthState {
    const input = getMidiInput();
    const output = getMidiOutput();
    return {
      connection: this.connection,
      input: input ? { id: input.id, name: input.name ?? input.id, direction: 'in' } : null,
      output: output ? { id: output.id, name: output.name ?? output.id, direction: 'out' } : null,
      channel: getMidiChannel(),
      capabilities: this.capabilities,
      error: this.error,
    };
  }

  protected transmit(message: EncodedMessage): void {
    const output = getMidiOutput();
    if (!output) return;
    output.send(Array.from(message.bytes));
  }

  override pushPatch(patch: Patch, options?: PushOptions): Promise<void> {
    clearNRPNQueue();
    const messages = patchToNRPNMessages(patch, options);
    for (const message of messages) {
      sendNRPN(message, getMidiChannel());
    }
    return drainNRPNQueue();
  }

  override pullPatch(): Promise<Patch> {
    return new Promise<Patch>((resolve, reject) => {
      const parser = new PreenFM3Parser();
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      let safetyTimer: ReturnType<typeof setTimeout> | null = null;
      let unsubscribe: (() => void) | null = null;

      const finish = (error?: Error) => {
        if (idleTimer) clearTimeout(idleTimer);
        if (safetyTimer) clearTimeout(safetyTimer);
        if (unsubscribe) unsubscribe();
        if (error) {
          reject(error);
          return;
        }
        resolve(parser.toPatch());
      };

      const check = () => {
        if (parser.getValue(0, 0) === undefined) {
          finish(new Error('Algorithm not received from the device'));
          return;
        }
        finish();
      };

      const listener = (nrpn: Parameters<typeof parser.addNRPN>[0]) => {
        parser.addNRPN(nrpn);
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(check, 500);
      };

      unsubscribe = onNRPNScoped(listener);
      if (!unsubscribe) {
        finish(new Error('No MIDI input selected'));
        return;
      }

      const channel = getMidiChannel();
      sendNRPN(
        { ...{ paramMSB: 127, paramLSB: 127 }, valueMSB: 0, valueLSB: 0 },
        channel,
      );

      safetyTimer = setTimeout(() => {
        if (parser.getValue(0, 0) === undefined) {
          finish(new Error('Timed out waiting for the device'));
        } else {
          check();
        }
      }, 10000);
    });
  }

  override queryCapabilities(): void {
    sendNRPN(
      { paramMSB: 127, paramLSB: CAPABILITY_NRPNS.FEATURES, valueMSB: 0, valueLSB: 0 },
      getMidiChannel(),
    );
  }

  private refreshState(): void {
    this.emit({ type: 'capabilities', partial: {} });
  }

  protected override sendCommand(command: SynthCommand): void {
    switch (command.type) {
      case 'patch.push':
        void this.pushPatch(command.patch, command.options);
        return;
      case 'patch.pull':
        void this.pullPatch();
        return;
      case 'capabilities.query':
        this.queryCapabilities();
        return;
      case 'operator.envCurve':
        encode.sendOperatorEnvCurve(command.operator, command.segment, command.curve);
        return;
      case 'filter.set':
        if (command.filter === 1) {
          if (command.param === 'type') encode.sendFilterType(String(command.value));
          else if (command.param === 'param1') encode.sendFilterParam1(Number(command.value));
          else if (command.param === 'param2') encode.sendFilterParam2(Number(command.value));
          else encode.sendFilterGain(Number(command.value));
        } else {
          if (command.param === 'type') encode.sendFilter2Type(String(command.value));
          else if (command.param === 'param1') encode.sendFilter2Param1(Number(command.value));
          else if (command.param === 'param2') encode.sendFilter2Param2(Number(command.value));
          else encode.sendFilter2Gain(Number(command.value));
        }
        return;
      case 'stepSeq.clockMode':
        encode.sendStepSequencerMidiClockMode(command.index, command.mode);
        return;
      case 'stepSeq.bpm':
        encode.sendStepSequencerBpm(command.index, command.bpm, command.clockMode);
        return;
      case 'stepSeq.gate':
        encode.sendStepSequencerGate(command.index, command.value);
        return;
      case 'stepSeq.step':
        encode.sendStepSequencerStep(command.index, command.step, command.value);
        return;
      case 'stepSeq.mode':
        encode.sendStepSequencerMode(command.index, command.step, command.mode as never);
        return;
      case 'stepSeq.loopLength':
        encode.sendStepSequencerLoopLength(command.index, command.length);
        return;
      case 'lfo.param':
        encode.sendLfoParamNRPN(command.lfo, command.param, command.value);
        return;
      case 'lfo.env':
        encode.sendLfoEnvelope(command.index, command.envelope);
        return;
      case 'lfo.env2':
        encode.sendLfoEnvelope2(command.envelope);
        return;
      case 'lfo.envCurve':
        encode.sendLfoEnvelopeCurve(command.index, command.segment, command.curve);
        return;
      case 'arp.clock':
        encode.sendArpeggiatorClock(command.source);
        return;
      case 'arp.bpm':
        encode.sendArpeggiatorBpm(command.bpm);
        return;
      case 'arp.direction':
        encode.sendArpeggiatorDirection(command.direction);
        return;
      case 'arp.octave':
        encode.sendArpeggiatorOctave(command.octave);
        return;
      case 'arp.pattern':
        encode.sendArpeggiatorPattern(command.pattern);
        return;
      case 'arp.division':
        encode.sendArpeggiatorDivision(command.division);
        return;
      case 'arp.duration':
        encode.sendArpeggiatorDuration(command.duration);
        return;
      case 'arp.latch':
        encode.sendArpeggiatorLatch(command.latch);
        return;
      case 'arp.euclideanSeed':
        encode.sendArpeggiatorEuclideanSeed(command.seed);
        return;
      case 'arp.userPatternLength':
        encode.sendArpeggiatorUserPatternLength(command.pattern, command.length);
        return;
      case 'arp.userStepState':
        encode.sendArpeggiatorUserStepState(command.pattern, command.step, command.value as 0 | 1 | 2);
        return;
      case 'arp.userStepAction':
        encode.sendArpeggiatorUserStepAction(command.pattern, command.step, command.mode as never);
        return;
      case 'program.change':
        sendProgramChange(command.program);
        return;
      case 'global.velocitySensitivity':
        encode.sendGlobalVelocitySensitivity(command.value);
        return;
      case 'patch.name':
        encode.sendPatchName(command.name);
        return;
      case 'playMode':
        encode.sendPlayMode(command.polyphony);
        return;
      case 'playModeCC':
        encode.sendPlayModeCC(command.mode);
        return;
      case 'glide.time':
        encode.sendGlideTime(command.value);
        return;
      case 'glide.speed':
        encode.sendGlideSpeedCC(command.value);
        return;
      case 'timbre.dryWet':
        encode.sendTimbreDryWet(command.value);
        return;
      case 'timbre.dynamics':
        encode.sendTimbreDynamics(command.value);
        return;
      case 'engine.decimation':
        encode.sendEngineDecimation(command.value);
        return;
      case 'voice.priority':
        encode.sendVoicePriority(command.value);
        return;
      case 'mfx.return':
        encode.sendMfxReturnLevel(command.value);
        return;
      case 'mfx.preset':
        encode.sendMfxPreset(command.value);
        return;
      case 'mixer.volume':
        encode.sendMixerVolume(command.value);
        return;
      case 'mixer.pan':
        encode.sendMixerPan(command.value);
        return;
      case 'mixer.send':
        encode.sendMixerSend(command.value);
        return;
      case 'noteCurve':
        encode.sendNoteCurve(command.index, command.curve);
        return;
      case 'algorithm':
        encode.sendAlgorithmChange(command.id);
        return;
      case 'im':
        encode.sendIMChange(command.index, command.value);
        return;
      case 'operator.mix':
        encode.sendOperatorMix(command.operator, command.value);
        return;
      case 'operator.pan':
        encode.sendOperatorPan(command.operator, command.value);
        return;
      case 'operator.frequency':
        encode.sendOperatorFrequency(command.operator, command.value);
        return;
      case 'operator.detune':
        encode.sendOperatorDetune(command.operator, command.value);
        return;
      case 'operator.phase':
        encode.sendOperatorPhase(command.operator, command.degrees);
        return;
      case 'operator.warp':
        encode.sendOperatorWarp(command.operator, command.value);
        return;
      case 'operator.keyboardTracking':
        encode.sendOperatorKeyboardTracking(command.operator, command.value);
        return;
      case 'operator.waveform':
        encode.sendOperatorWaveform(command.operator, command.waveform);
        return;
      case 'operator.adsr':
        encode.sendOperatorADSR(command.operator, command.adsr);
        return;
      case 'modulation.im':
        encode.sendModulationIM(command.index, command.value, command.feedback);
        return;
      case 'modulation.velocity':
        encode.sendModulationVelo(command.index, command.value, command.feedback);
        return;
      default:
        console.warn('Unsupported synth command:', command);
    }
  }

  // ── Sender-shaped helpers (transitional: same names as the legacy senders) ──
  sendOperatorEnvCurve(operator: number, segment: EnvSegment, curve: string) { this.sendCommand({ type: 'operator.envCurve', operator, segment, curve }); }
  sendFilterType(value: string) { this.sendCommand({ type: 'filter.set', filter: 1, param: 'type', value }); }
  sendFilterParam1(value: number) { this.sendCommand({ type: 'filter.set', filter: 1, param: 'param1', value }); }
  sendFilterParam2(value: number) { this.sendCommand({ type: 'filter.set', filter: 1, param: 'param2', value }); }
  sendFilterGain(value: number) { this.sendCommand({ type: 'filter.set', filter: 1, param: 'gain', value }); }
  sendFilter2Type(value: string) { this.sendCommand({ type: 'filter.set', filter: 2, param: 'type', value }); }
  sendFilter2Param1(value: number) { this.sendCommand({ type: 'filter.set', filter: 2, param: 'param1', value }); }
  sendFilter2Param2(value: number) { this.sendCommand({ type: 'filter.set', filter: 2, param: 'param2', value }); }
  sendFilter2Gain(value: number) { this.sendCommand({ type: 'filter.set', filter: 2, param: 'gain', value }); }
  sendStepSequencerStep(index: 0 | 1, step: number, value: number) { this.sendCommand({ type: 'stepSeq.step', index, step, value }); }
  sendStepSequencerMode(index: 0 | 1, step: number, mode: string) { this.sendCommand({ type: 'stepSeq.mode', index, step, mode }); }
  sendStepSequencerLoopLength(index: 0 | 1, length: number) { this.sendCommand({ type: 'stepSeq.loopLength', index, length }); }
  sendStepSequencerBpm(index: 0 | 1, bpm: number, clockMode?: string) { this.sendCommand({ type: 'stepSeq.bpm', index, bpm, clockMode }); }
  sendStepSequencerGate(index: 0 | 1, value: number) { this.sendCommand({ type: 'stepSeq.gate', index, value }); }
  sendLfoParamNRPN(lfo: 0 | 1 | 2, param: LfoParam, value: number) { this.sendCommand({ type: 'lfo.param', lfo, param, value }); }
  sendLfoEnvelope(index: 0 | 1, envelope: LfoEnvelopeShape) { this.sendCommand({ type: 'lfo.env', index, envelope }); }
  sendLfoEnvelope2(envelope: LfoEnvelope2Shape) { this.sendCommand({ type: 'lfo.env2', envelope }); }
  sendLfoEnvelopeCurve(index: 0 | 1, segment: 'attack' | 'release', curve: string) { this.sendCommand({ type: 'lfo.envCurve', index, segment, curve }); }
  sendArpeggiatorClock(source: string) { this.sendCommand({ type: 'arp.clock', source }); }
  sendArpeggiatorBpm(bpm: number) { this.sendCommand({ type: 'arp.bpm', bpm }); }
  sendArpeggiatorDirection(direction: string) { this.sendCommand({ type: 'arp.direction', direction }); }
  sendArpeggiatorOctave(octave: number) { this.sendCommand({ type: 'arp.octave', octave }); }
  sendArpeggiatorPattern(pattern: string) { this.sendCommand({ type: 'arp.pattern', pattern }); }
  sendArpeggiatorDivision(division: string) { this.sendCommand({ type: 'arp.division', division }); }
  sendArpeggiatorDuration(duration: string) { this.sendCommand({ type: 'arp.duration', duration }); }
  sendArpeggiatorLatch(latch: string) { this.sendCommand({ type: 'arp.latch', latch }); }
  sendArpeggiatorEuclideanSeed(seed: number) { this.sendCommand({ type: 'arp.euclideanSeed', seed }); }
  sendArpeggiatorUserPatternLength(pattern: UserPatternIndex, length: number) { this.sendCommand({ type: 'arp.userPatternLength', pattern, length }); }
  sendArpeggiatorUserStepState(pattern: UserPatternIndex, step: number, value: number) { this.sendCommand({ type: 'arp.userStepState', pattern, step, value }); }
  sendArpeggiatorUserStepAction(pattern: UserPatternIndex, step: number, mode: string) { this.sendCommand({ type: 'arp.userStepAction', pattern, step, mode }); }
  sendGlobalVelocitySensitivity(value: number) { this.sendCommand({ type: 'global.velocitySensitivity', value }); }
  sendPatchName(name: string) { this.sendCommand({ type: 'patch.name', name }); }
  sendPlayMode(polyphony: number) { this.sendCommand({ type: 'playMode', polyphony }); }
  sendPlayModeCC(mode: number) { this.sendCommand({ type: 'playModeCC', mode }); }
  sendGlideTime(value: number) { this.sendCommand({ type: 'glide.time', value }); }
  sendGlideSpeedCC(value: number) { this.sendCommand({ type: 'glide.speed', value }); }
  sendTimbreDryWet(value: number) { this.sendCommand({ type: 'timbre.dryWet', value }); }
  sendTimbreDynamics(value: number) { this.sendCommand({ type: 'timbre.dynamics', value }); }
  sendEngineDecimation(value: number) { this.sendCommand({ type: 'engine.decimation', value }); }
  sendVoicePriority(value: number) { this.sendCommand({ type: 'voice.priority', value }); }
  sendMfxReturnLevel(value: number) { this.sendCommand({ type: 'mfx.return', value }); }
  sendMfxPreset(value: number) { this.sendCommand({ type: 'mfx.preset', value }); }
  sendMixerVolume(value: number) { this.sendCommand({ type: 'mixer.volume', value }); }
  sendMixerPan(value: number) { this.sendCommand({ type: 'mixer.pan', value }); }
  sendMixerSend(value: number) { this.sendCommand({ type: 'mixer.send', value }); }
  sendNoteCurve(index: 0 | 1, curve: NoteCurve) { this.sendCommand({ type: 'noteCurve', index, curve }); }
  sendAlgorithmChange(id: number | string) { this.sendCommand({ type: 'algorithm', id }); }
  sendIMChange(index: number, value: number) { this.sendCommand({ type: 'im', index, value }); }
  sendOperatorMix(operator: number, value: number) { this.sendCommand({ type: 'operator.mix', operator, value }); }
  sendOperatorPan(operator: number, value: number) { this.sendCommand({ type: 'operator.pan', operator, value }); }
  sendOperatorFrequency(operator: number, value: number) { this.sendCommand({ type: 'operator.frequency', operator, value }); }
  sendOperatorDetune(operator: number, value: number) { this.sendCommand({ type: 'operator.detune', operator, value }); }
  sendOperatorPhase(operator: number, degrees: number) { this.sendCommand({ type: 'operator.phase', operator, degrees }); }
  sendOperatorWarp(operator: number, value: number) { this.sendCommand({ type: 'operator.warp', operator, value }); }
  sendOperatorKeyboardTracking(operator: number, value: number) { this.sendCommand({ type: 'operator.keyboardTracking', operator, value }); }
  sendOperatorWaveform(operator: number, waveform: number) { this.sendCommand({ type: 'operator.waveform', operator, waveform }); }
  sendOperatorADSR(operator: number, adsr: AdsrState) { this.sendCommand({ type: 'operator.adsr', operator, adsr }); }
  sendModulationIM(index: number, value: number, feedback = false) { this.sendCommand({ type: 'modulation.im', index, value, feedback }); }
  sendModulationVelo(index: number, value: number, feedback = false) { this.sendCommand({ type: 'modulation.velocity', index, value, feedback }); }
  sendModulationMatrixParam(rowIndex: number, paramType: 'source' | 'amount' | 'destination1' | 'destination2', value: number | string) {
    this.sendCommand({ type: 'matrix.param', rowIndex, paramType, value });
  }
}
