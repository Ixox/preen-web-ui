import type { AdsrState } from '../types/adsr';
import type { NoteCurve, Patch } from '../types/patch';

export type Unsub = () => void;

export interface SynthPort {
  id: string;
  name: string;
  direction: 'in' | 'out';
}

export interface ConnectOptions {
  inputId?: string;
  outputId?: string;
  channel?: number;
}

export interface PushOptions {
  exclude?: Set<string>;
  lfoMidiClockSupported?: boolean;
}

export interface SynthCapabilities {
  featureBits: number;
  lfoShapeMax: number;
  protocolVersion: number;
}

export interface EncodedMessage {
  bytes: Uint8Array;
  dedupeKey?: string;
  immediate?: boolean;
  gapMs?: number;
}

export type SynthConnectionState = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface SynthState {
  connection: SynthConnectionState;
  input: SynthPort | null;
  output: SynthPort | null;
  channel: number;
  capabilities: SynthCapabilities;
  error: string | null;
}

export type LfoParam = 'shape' | 'frequency' | 'bias' | 'keysync' | 'phase';
export type EnvSegment = 'attack' | 'decay' | 'sustain' | 'release';
export type EnvCurveSegment = 'attack' | 'release';
export type UserPatternIndex = 0 | 1 | 2 | 3;

export interface LfoEnvelopeShape {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

export interface LfoEnvelope2Shape {
  silence: number;
  attack: number;
  release: number;
  loopMode: number;
}

export type SynthCommand =
  | { type: 'patch.push'; patch: Patch; options?: PushOptions }
  | { type: 'patch.pull' }
  | { type: 'capabilities.query' }
  | { type: 'operator.envCurve'; operator: number; segment: EnvSegment; curve: string }
  | { type: 'filter.set'; filter: 1 | 2; param: 'type' | 'param1' | 'param2' | 'gain'; value: string | number }
  | { type: 'stepSeq.clockMode'; index: 0 | 1; mode: string }
  | { type: 'stepSeq.bpm'; index: 0 | 1; bpm: number; clockMode?: string }
  | { type: 'stepSeq.gate'; index: 0 | 1; value: number }
  | { type: 'stepSeq.step'; index: 0 | 1; step: number; value: number; mode?: string }
  | { type: 'stepSeq.mode'; index: 0 | 1; step: number; mode: string }
  | { type: 'stepSeq.loopLength'; index: 0 | 1; length: number }
  | { type: 'lfo.param'; lfo: 0 | 1 | 2; param: LfoParam; value: number }
  | { type: 'lfo.env'; index: 0 | 1; envelope: LfoEnvelopeShape }
  | { type: 'lfo.env2'; envelope: LfoEnvelope2Shape }
  | { type: 'lfo.envCurve'; index: 0 | 1; segment: EnvCurveSegment; curve: string }
  | { type: 'arp.clock'; source: string }
  | { type: 'arp.bpm'; bpm: number }
  | { type: 'arp.direction'; direction: string }
  | { type: 'arp.octave'; octave: number }
  | { type: 'arp.pattern'; pattern: string }
  | { type: 'arp.division'; division: string }
  | { type: 'arp.duration'; duration: string }
  | { type: 'arp.latch'; latch: string }
  | { type: 'arp.euclideanSeed'; seed: number }
  | { type: 'arp.userPatternLength'; pattern: UserPatternIndex; length: number }
  | { type: 'arp.userStepState'; pattern: UserPatternIndex; step: number; value: number }
  | { type: 'arp.userStepAction'; pattern: UserPatternIndex; step: number; mode: string }
  | { type: 'matrix.param'; rowIndex: number; paramType: 'source' | 'amount' | 'destination1' | 'destination2'; value: number | string }
  | { type: 'program.change'; program: number }
  | { type: 'global.velocitySensitivity'; value: number }
  | { type: 'patch.name'; name: string }
  | { type: 'playMode'; polyphony: number }
  | { type: 'playModeCC'; mode: number }
  | { type: 'glide.time'; value: number }
  | { type: 'glide.speed'; value: number }
  | { type: 'timbre.dryWet'; value: number }
  | { type: 'timbre.dynamics'; value: number }
  | { type: 'engine.decimation'; value: number }
  | { type: 'voice.priority'; value: number }
  | { type: 'mfx.return'; value: number }
  | { type: 'mfx.preset'; value: number }
  | { type: 'mixer.volume'; value: number }
  | { type: 'mixer.pan'; value: number }
  | { type: 'mixer.send'; value: number }
  | { type: 'noteCurve'; index: 0 | 1; curve: NoteCurve }
  | { type: 'algorithm'; id: number | string }
  | { type: 'im'; index: number; value: number }
  | { type: 'operator.mix'; operator: number; value: number }
  | { type: 'operator.pan'; operator: number; value: number }
  | { type: 'operator.frequency'; operator: number; value: number }
  | { type: 'operator.detune'; operator: number; value: number }
  | { type: 'operator.phase'; operator: number; degrees: number }
  | { type: 'operator.warp'; operator: number; value: number }
  | { type: 'operator.keyboardTracking'; operator: number; value: number }
  | { type: 'operator.waveform'; operator: number; waveform: number }
  | { type: 'operator.adsr'; operator: number; adsr: AdsrState }
  | { type: 'modulation.im'; index: number; value: number; feedback?: boolean }
  | { type: 'modulation.velocity'; index: number; value: number; feedback?: boolean }
  | { type: 'modulation.matrix'; patch: Patch; sourceId: number; targetId: number; value: number };
