import type { AdsrState } from '../types/adsr';
import type { NoteCurve, Patch } from '../types/patch';
import type { IncomingEvent } from './events';
import type { ProtocolCodec } from './ProtocolCodec';
import { MessageScheduler } from './scheduler';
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
  Unsub,
  UserPatternIndex,
} from './types';

export abstract class BaseSynthClient {
  protected readonly codec: ProtocolCodec;
  protected readonly scheduler: MessageScheduler;
  private listeners = new Set<(event: IncomingEvent) => void>();
  private pullResolver: ((patch: Patch) => void) | null = null;

  constructor(codec: ProtocolCodec) {
    this.codec = codec;
    this.scheduler = new MessageScheduler((message) => this.transmit(message));
  }

  abstract listPorts(): Promise<SynthPort[]>;
  abstract connect(options: ConnectOptions): Promise<void>;
  abstract disconnect(): void;
  abstract getState(): SynthState;

  protected abstract transmit(message: EncodedMessage): void;

  onEvent(listener: (event: IncomingEvent) => void): Unsub {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  pushPatch(patch: Patch, options?: PushOptions): Promise<void> {
    this.sendCommand({ type: 'patch.push', patch, options });
    return this.drain();
  }

  pullPatch(): Promise<Patch> {
    return new Promise<Patch>((resolve) => {
      this.pullResolver = resolve;
      this.sendCommand({ type: 'patch.pull' });
    });
  }

  queryCapabilities(): void {
    this.sendCommand({ type: 'capabilities.query' });
  }

  drain(): Promise<void> {
    return this.scheduler.drain();
  }

  clear(): void {
    this.scheduler.clear();
  }

  protected emit(event: IncomingEvent): void {
    if (event.type === 'patch' && this.pullResolver) {
      const resolve = this.pullResolver;
      this.pullResolver = null;
      resolve(event.patch);
    }
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  protected sendCommand(command: SynthCommand): void {
    for (const message of this.codec.encode(command)) {
      this.scheduler.enqueue(message);
    }
  }

  setOperatorEnvCurve(operator: number, segment: EnvSegment, curve: string): void {
    this.sendCommand({ type: 'operator.envCurve', operator, segment, curve });
  }

  setFilterType(filter: 1 | 2, value: string): void {
    this.sendCommand({ type: 'filter.set', filter, param: 'type', value });
  }

  setFilterParam1(filter: 1 | 2, value: number): void {
    this.sendCommand({ type: 'filter.set', filter, param: 'param1', value });
  }

  setFilterParam2(filter: 1 | 2, value: number): void {
    this.sendCommand({ type: 'filter.set', filter, param: 'param2', value });
  }

  setFilterGain(filter: 1 | 2, value: number): void {
    this.sendCommand({ type: 'filter.set', filter, param: 'gain', value });
  }

  setStepSequencerClockMode(index: 0 | 1, mode: string): void {
    this.sendCommand({ type: 'stepSeq.clockMode', index, mode });
  }

  setStepSequencerBpm(index: 0 | 1, bpm: number, clockMode?: string): void {
    this.sendCommand({ type: 'stepSeq.bpm', index, bpm, clockMode });
  }

  setStepSequencerGate(index: 0 | 1, value: number): void {
    this.sendCommand({ type: 'stepSeq.gate', index, value });
  }

  setStepSequencerStep(index: 0 | 1, step: number, value: number, mode?: string): void {
    this.sendCommand({ type: 'stepSeq.step', index, step, value, mode });
  }

  setStepSequencerMode(index: 0 | 1, step: number, mode: string): void {
    this.sendCommand({ type: 'stepSeq.mode', index, step, mode });
  }

  setStepSequencerLoopLength(index: 0 | 1, length: number): void {
    this.sendCommand({ type: 'stepSeq.loopLength', index, length });
  }

  setLfoParam(lfo: 0 | 1 | 2, param: LfoParam, value: number): void {
    this.sendCommand({ type: 'lfo.param', lfo, param, value });
  }

  setLfoEnvelope(index: 0 | 1, envelope: LfoEnvelopeShape): void {
    this.sendCommand({ type: 'lfo.env', index, envelope });
  }

  setLfoEnvelope2(envelope: LfoEnvelope2Shape): void {
    this.sendCommand({ type: 'lfo.env2', envelope });
  }

  setLfoEnvelopeCurve(index: 0 | 1, segment: 'attack' | 'release', curve: string): void {
    this.sendCommand({ type: 'lfo.envCurve', index, segment, curve });
  }

  setArpeggiatorClock(source: string): void {
    this.sendCommand({ type: 'arp.clock', source });
  }

  setArpeggiatorBpm(bpm: number): void {
    this.sendCommand({ type: 'arp.bpm', bpm });
  }

  setArpeggiatorDirection(direction: string): void {
    this.sendCommand({ type: 'arp.direction', direction });
  }

  setArpeggiatorOctave(octave: number): void {
    this.sendCommand({ type: 'arp.octave', octave });
  }

  setArpeggiatorPattern(pattern: string): void {
    this.sendCommand({ type: 'arp.pattern', pattern });
  }

  setArpeggiatorDivision(division: string): void {
    this.sendCommand({ type: 'arp.division', division });
  }

  setArpeggiatorDuration(duration: string): void {
    this.sendCommand({ type: 'arp.duration', duration });
  }

  setArpeggiatorLatch(latch: string): void {
    this.sendCommand({ type: 'arp.latch', latch });
  }

  setArpeggiatorEuclideanSeed(seed: number): void {
    this.sendCommand({ type: 'arp.euclideanSeed', seed });
  }

  setArpeggiatorUserPatternLength(pattern: UserPatternIndex, length: number): void {
    this.sendCommand({ type: 'arp.userPatternLength', pattern, length });
  }

  setArpeggiatorUserStepState(pattern: UserPatternIndex, step: number, value: number): void {
    this.sendCommand({ type: 'arp.userStepState', pattern, step, value });
  }

  setArpeggiatorUserStepAction(pattern: UserPatternIndex, step: number, mode: string): void {
    this.sendCommand({ type: 'arp.userStepAction', pattern, step, mode });
  }

  setProgram(program: number): void {
    this.sendCommand({ type: 'program.change', program });
  }

  setGlobalVelocitySensitivity(value: number): void {
    this.sendCommand({ type: 'global.velocitySensitivity', value });
  }

  setPatchName(name: string): void {
    this.sendCommand({ type: 'patch.name', name });
  }

  setPlayMode(polyphony: number): void {
    this.sendCommand({ type: 'playMode', polyphony });
  }

  setPlayModeCC(mode: number): void {
    this.sendCommand({ type: 'playModeCC', mode });
  }

  setGlideTime(value: number): void {
    this.sendCommand({ type: 'glide.time', value });
  }

  setGlideSpeed(value: number): void {
    this.sendCommand({ type: 'glide.speed', value });
  }

  setTimbreDryWet(value: number): void {
    this.sendCommand({ type: 'timbre.dryWet', value });
  }

  setTimbreDynamics(value: number): void {
    this.sendCommand({ type: 'timbre.dynamics', value });
  }

  setEngineDecimation(value: number): void {
    this.sendCommand({ type: 'engine.decimation', value });
  }

  setVoicePriority(value: number): void {
    this.sendCommand({ type: 'voice.priority', value });
  }

  setMfxReturnLevel(value: number): void {
    this.sendCommand({ type: 'mfx.return', value });
  }

  setMfxPreset(value: number): void {
    this.sendCommand({ type: 'mfx.preset', value });
  }

  setMixerVolume(value: number): void {
    this.sendCommand({ type: 'mixer.volume', value });
  }

  setMixerPan(value: number): void {
    this.sendCommand({ type: 'mixer.pan', value });
  }

  setMixerSend(value: number): void {
    this.sendCommand({ type: 'mixer.send', value });
  }

  setNoteCurve(index: 0 | 1, curve: NoteCurve): void {
    this.sendCommand({ type: 'noteCurve', index, curve });
  }

  setAlgorithm(id: number | string): void {
    this.sendCommand({ type: 'algorithm', id });
  }

  setIM(index: number, value: number): void {
    this.sendCommand({ type: 'im', index, value });
  }

  setOperatorMix(operator: number, value: number): void {
    this.sendCommand({ type: 'operator.mix', operator, value });
  }

  setOperatorPan(operator: number, value: number): void {
    this.sendCommand({ type: 'operator.pan', operator, value });
  }

  setOperatorFrequency(operator: number, value: number): void {
    this.sendCommand({ type: 'operator.frequency', operator, value });
  }

  setOperatorDetune(operator: number, value: number): void {
    this.sendCommand({ type: 'operator.detune', operator, value });
  }

  setOperatorPhase(operator: number, degrees: number): void {
    this.sendCommand({ type: 'operator.phase', operator, degrees });
  }

  setOperatorWarp(operator: number, value: number): void {
    this.sendCommand({ type: 'operator.warp', operator, value });
  }

  setOperatorKeyboardTracking(operator: number, value: number): void {
    this.sendCommand({ type: 'operator.keyboardTracking', operator, value });
  }

  setOperatorWaveform(operator: number, waveform: number): void {
    this.sendCommand({ type: 'operator.waveform', operator, waveform });
  }

  setOperatorADSR(operator: number, adsr: AdsrState): void {
    this.sendCommand({ type: 'operator.adsr', operator, adsr });
  }

  setModulationIM(index: number, value: number, feedback = false): void {
    this.sendCommand({ type: 'modulation.im', index, value, feedback });
  }

  setModulationVelo(index: number, value: number, feedback = false): void {
    this.sendCommand({ type: 'modulation.velocity', index, value, feedback });
  }

  setMatrixParam(rowIndex: number, paramType: 'source' | 'amount' | 'destination1' | 'destination2', value: number | string): void {
    this.sendCommand({ type: 'matrix.param', rowIndex, paramType, value });
  }

  setModulationMatrixParam(patch: Patch, sourceId: number, targetId: number, value: number): void {
    this.sendCommand({ type: 'modulation.matrix', patch, sourceId, targetId, value });
  }
}
