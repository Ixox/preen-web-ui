import type { AdsrState } from '../types/adsr';
import type { Patch, LFO } from '../types/patch';
import { DEFAULT_ALGORITHMS, NoteCurveType } from '../types/patch';
import { getWaveformId } from '../types/waveform';
import { BaseSynthClient } from '../synth/SynthClient';
import type { IncomingEvent } from '../synth/events';
import type { ProtocolCodec } from '../synth/ProtocolCodec';
import type {
  ConnectOptions,
  EncodedMessage,
  PushOptions,
  SynthCommand,
  SynthPort,
  SynthState,
} from '../synth/types';
import { FULL_CAPABILITIES } from '../params/preenFmConstants';
import {
  LFO_TYPES,
  ENV_CURVE_NAMES,
  MATRIX_SOURCE_NAMES,
  MATRIX_DEST_NAMES,
  NOTE_CURVE_NRPN_MAPPING,
  ARP_CLOCKS,
  ARP_DIRECTIONS,
  ARP_PATTERNS,
  ARP_DIVISIONS,
  ARP_DURATIONS,
  ARP_LATCH,
  ARP_USER_PATTERN_KEYS,
  FILTER1_TYPE_LIST,
  FILTER2_TYPE_LIST,
  nrpnToCurveType,
  nrpnToStepSeqSync,
  nrpnToArpStepAction,
  arpStepActionToNrpn,
  createDefaultArpUserPattern,
} from '../params/preenFmConstants';
import type {
  ArpPatternData,
  ArpStepMode,
  ArpUserPatternKey,
} from '../params/preenFmConstants';
import type { LFOEnvelope, StepSequencer, LfoEnvLoopMode } from '../types/modulation';
import { getPreenfm3Serial } from './Preenfm3Serial';
import type { PresetDumpResult } from './Preenfm3Serial';
import { PFM3_PARAMS, stepToValue, valueToStep } from './pfm3Params';
import { createDefaultPatch } from '../stores/patchStore';
import { ALGO_DIAGRAMS } from '../algo/algorithms.static';
import { debugLog } from '../utils/debug';

const noopCodec: ProtocolCodec = {
  encode: () => [],
  decode: () => [],
  encodePatch: () => [],
  decodePatch: () => {
    throw new Error('decodePatch is not supported by the serial client');
  },
};

// ── Ordinal helpers (block bases from firmware Pfm3ParamTable) ───────────────
const ord = {
  algo: 0,
  velo: 1,
  mode: 2,
  glideSpeed: 3,
  modIM: (op: number) => 8 + op * 2,
  modVelo: (op: number) => 8 + op * 2 + 1,
  mix: (op: number) => 20 + op * 2,
  pan: (op: number) => 20 + op * 2 + 1,
  oscShape: (op: number) => 32 + op * 4,
  oscFTyp: (op: number) => 32 + op * 4 + 1,
  oscFreq: (op: number) => 32 + op * 4 + 2,
  oscDetune: (op: number) => 32 + op * 4 + 3,
  envTime: (op: number, seg: number) => 56 + op * 4 + seg,
  envLevel: (op: number, seg: number) => 80 + op * 4 + seg,
  envCurve: (op: number, seg: number) => 104 + op * 4 + seg,
  matrix: (row: number, field: number) => 128 + row * 4 + field,
  lfoShape: (lfo: number) => 180 + lfo * 4,
  lfoFreq: (lfo: number) => 180 + lfo * 4 + 1,
  lfoBias: (lfo: number) => 180 + lfo * 4 + 2,
  lfoKeysync: (lfo: number) => 180 + lfo * 4 + 3,
  lfoPhase: (lfo: number) => 192 + lfo,
  lfoEnv1: (seg: number) => 195 + seg,
  lfoEnv2: (seg: number) => 199 + seg,
  stepSeqBpm: (seq: number) => 203 + seq * 2,
  stepSeqGate: (seq: number) => 203 + seq * 2 + 1,
  noteCurve: (curve: number, field: number) => 207 + curve * 3 + field,
  stepSeqStep: (seq: number, step: number) => 213 + seq * 16 + step,
};

// ── Common ordinals (firmware PFM3_COMMON_BASE = 1000) ───────────────────────
const common = {
  arpClock: 1000,
  arpBpm: 1001,
  arpDirection: 1002,
  arpOctave: 1003,
  arpPattern: 1004,
  arpDivision: 1005,
  arpDuration: 1006,
  arpLatch: 1007,
  arpUserLength: (p: number) => 1008 + p,
  arpSeed: 1012,
  /** Pattern step state (kind 0) or action (kind 1) ordinal. */
  arpStep: (pattern: number, step: number, kind: 0 | 1) =>
    1016 + pattern * 32 + step * 2 + kind,
  fx1Type: 1144,
  fx2Type: 1148,
  /** FX field: 0=Type, 1=P1, 2=P2, 3=Gain. */
  fx: (filter: 0 | 1, field: 0 | 1 | 2 | 3) =>
    (filter === 0 ? 1144 : 1148) + field,
};

/** Map a UI keyboard-tracking value (0=Fixed,1=Keyboard,2=Kehz) to firmware FTyp. */
function ktToFirmware(ui: number): number {
  if (ui === 0) return 1; // Fixed
  if (ui === 1) return 0; // Keyboard
  return 2; // Keyboard Hertz
}
/** Map firmware FTyp to the UI keyboard-tracking value. */
function firmwareToKt(fw: number): number {
  if (fw === 0) return 1; // Keyboard
  if (fw === 1) return 0; // Fixed
  return 2; // Keyboard Hertz
}

function curveIndex(name: string): number {
  const idx = ENV_CURVE_NAMES.indexOf(name as (typeof ENV_CURVE_NAMES)[number]);
  return idx < 0 ? 1 : idx;
}
function sourceIndex(name: string): number {
  const idx = (MATRIX_SOURCE_NAMES as readonly string[]).indexOf(name);
  return idx < 0 ? 0 : idx;
}
function destIndex(name: string): number {
  const idx = MATRIX_DEST_NAMES.indexOf(name as (typeof MATRIX_DEST_NAMES)[number]);
  return idx < 0 ? 0 : idx;
}
function noteCurveIndex(type: NoteCurveType): number {
  const list = Object.values(NoteCurveType);
  const idx = list.indexOf(type);
  return idx < 0 ? 0 : idx;
}

/**
 * USB-console (serial) backend.
 *
 * Implements `BaseSynthClient` on top of the shared `Preenfm3Serial` connection.
 * Sets map to `s <timbre> <ord> <step>`; the preset dump (`d <timbre>`) is
 * decoded into a `Patch`; `E` events update the live patch.
 */
export class SerialSynthClient extends BaseSynthClient {
  private timbre = 1;
  private capabilities = { ...FULL_CAPABILITIES };
  private connection: SynthState['connection'] = 'disconnected';
  private error: string | null = null;
  private pendingSets = new Map<number, number>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private unsub: (() => void) | null = null;

  constructor() {
    super(noopCodec);
    const serial = getPreenfm3Serial();
    this.unsub = serial.on('paramEvent', (event) => this.onParamEvent(event));
  }

  getTimbre(): number {
    return this.timbre;
  }

  dispose(): void {
    if (this.unsub) {
      this.unsub();
      this.unsub = null;
    }
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }

  async listPorts(): Promise<SynthPort[]> {
    const serial = getPreenfm3Serial();
    if (!serial.isConnected) {
      // The console tab owns port selection; report a single virtual port.
      return [
        { id: 'console-in', name: 'preenfm3 console (in)', direction: 'in' },
        { id: 'console-out', name: 'preenfm3 console (out)', direction: 'out' },
      ];
    }
    return [
      { id: 'console-in', name: 'preenfm3 console (in)', direction: 'in' },
      { id: 'console-out', name: 'preenfm3 console (out)', direction: 'out' },
    ];
  }

  async connect(options: ConnectOptions): Promise<void> {
    void options;
    const serial = getPreenfm3Serial();
    this.connection = serial.isConnected ? 'connected' : 'disconnected';
    this.error = serial.isConnected ? null : 'Connect the console first';
  }

  disconnect(): void {
    this.connection = 'disconnected';
  }

  getState(): SynthState {
    const serial = getPreenfm3Serial();
    return {
      connection: serial.isConnected ? 'connected' : this.connection,
      input: serial.isConnected
        ? { id: 'console-in', name: 'preenfm3 console (in)', direction: 'in' }
        : null,
      output: serial.isConnected
        ? { id: 'console-out', name: 'preenfm3 console (out)', direction: 'out' }
        : null,
      channel: this.timbre,
      capabilities: this.capabilities,
      error: this.error,
    };
  }

  protected transmit(message: EncodedMessage): void {
    void message;
  }

  /** Select the timbre edited by the Patch/Modulation/Arp tabs. */
  setTimbre(timbre: number): void {
    this.timbre = timbre;
  }

  override queryCapabilities(): void {
    // The console protocol has no capability negotiation; assume full support.
    this.emit({ type: 'capabilities', partial: { ...FULL_CAPABILITIES } });
  }

  override pullPatch(): Promise<Patch> {
    return getPreenfm3Serial()
      .dumpPreset(this.timbre)
      .then((result) => this.recordsToPatch(result));
  }

  override pushPatch(patch: Patch, options?: PushOptions): Promise<void> {
    void options;
    void patch;
    return Promise.reject(new Error('Push over the console is not implemented yet'));
  }

  protected override sendCommand(command: SynthCommand): void {
    for (const { ordinal, value } of this.commandToSets(command)) {
      this.queueSet(ordinal, value);
    }
  }

  // ── Set queue (coalesced per ordinal) ───────────────────────────────────────

  private queueSet(ordinal: number, value: number): void {
    this.pendingSets.set(ordinal, value);
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      const serial = getPreenfm3Serial();
      for (const [ordinal2, value2] of this.pendingSets) {
        const step = valueToStep(ordinal2, value2);
        const label = debugParamLabel(ordinal2);
        if (label) {
          debugLog(`📤 CONSOLE SET ${label} ord=${ordinal2} value=${value2} step=${step} (timbre ${this.timbre})`);
        }
        if (!Number.isFinite(step)) {
          debugLog(`⚠️ Skipping non-finite step for ord=${ordinal2} value=${value2}`);
          continue;
        }
        serial.setParam(this.timbre, ordinal2, step);
      }
      this.pendingSets.clear();
    }, 0);
  }

  // ── Command → ordinal mapping ───────────────────────────────────────────────

  private commandToSets(cmd: SynthCommand): { ordinal: number; value: number }[] {
    const out: { ordinal: number; value: number }[] = [];
    const push = (ordinal: number, value: number) => out.push({ ordinal, value });

    switch (cmd.type) {
      case 'algorithm':
        push(ord.algo, algorithmIndex(cmd.id));
        break;
      case 'playMode':
        push(ord.mode, cmd.polyphony);
        break;
      case 'playModeCC':
        push(ord.mode, cmd.mode);
        break;
      case 'glide.speed':
        push(ord.glideSpeed, cmd.value);
        break;
      case 'global.velocitySensitivity':
        push(ord.velo, cmd.value);
        break;
      case 'im':
        push(ord.modIM(cmd.index), cmd.value);
        break;
      case 'modulation.im':
        push(ord.modIM(cmd.index), cmd.value);
        break;
      case 'modulation.velocity':
        push(ord.modVelo(cmd.index), cmd.value);
        break;
      case 'operator.mix':
        push(ord.mix(cmd.operator - 1), cmd.value);
        break;
      case 'operator.pan':
        push(ord.pan(cmd.operator - 1), cmd.value);
        break;
      case 'operator.waveform':
        push(ord.oscShape(cmd.operator - 1), cmd.waveform);
        break;
      case 'operator.keyboardTracking':
        push(ord.oscFTyp(cmd.operator - 1), ktToFirmware(cmd.value));
        break;
      case 'operator.frequency':
        push(ord.oscFreq(cmd.operator - 1), cmd.value);
        break;
      case 'operator.detune':
        push(ord.oscDetune(cmd.operator - 1), cmd.value);
        break;
      case 'operator.envCurve':
        push(ord.envCurve(cmd.operator - 1, segIndex(cmd.segment)), curveIndex(cmd.curve));
        break;
      case 'operator.adsr':
        this.pushAdsr(out, cmd.operator - 1, cmd.adsr);
        break;
      case 'lfo.param':
        this.pushLfo(out, cmd.lfo, cmd.param, cmd.value);
        break;
      case 'lfo.env':
        this.pushLfoEnv1(out, cmd.envelope);
        break;
      case 'lfo.env2':
        this.pushLfoEnv2(out, cmd.envelope);
        break;
      case 'matrix.param':
        push(ord.matrix(cmd.rowIndex, matrixField(cmd.paramType)), matrixValue(cmd.paramType, cmd.value));
        break;
      case 'stepSeq.bpm':
        push(ord.stepSeqBpm(cmd.index), cmd.bpm);
        break;
      case 'stepSeq.gate':
        push(ord.stepSeqGate(cmd.index), cmd.value);
        break;
      case 'noteCurve':
        push(ord.noteCurve(cmd.index, 0), noteCurveIndex(cmd.curve.before));
        push(ord.noteCurve(cmd.index, 1), cmd.curve.breakNote);
        push(ord.noteCurve(cmd.index, 2), noteCurveIndex(cmd.curve.after));
        break;
      // ── Common params: arpeggiator (ordinals 1000..1143) ──────────────────
      case 'arp.clock':
        push(common.arpClock, (ARP_CLOCKS as readonly string[]).indexOf(cmd.source));
        break;
      case 'arp.bpm':
        push(common.arpBpm, cmd.bpm);
        break;
      case 'arp.direction':
        push(common.arpDirection, (ARP_DIRECTIONS as readonly string[]).indexOf(cmd.direction));
        break;
      case 'arp.octave':
        push(common.arpOctave, cmd.octave);
        break;
      case 'arp.pattern':
        push(common.arpPattern, (ARP_PATTERNS as readonly string[]).indexOf(cmd.pattern));
        break;
      case 'arp.division':
        push(common.arpDivision, (ARP_DIVISIONS as readonly string[]).indexOf(cmd.division));
        break;
      case 'arp.duration':
        push(common.arpDuration, (ARP_DURATIONS as readonly string[]).indexOf(cmd.duration));
        break;
      case 'arp.latch':
        push(common.arpLatch, (ARP_LATCH as readonly string[]).indexOf(cmd.latch));
        break;
      case 'arp.euclideanSeed':
        push(common.arpSeed, cmd.seed);
        break;
      case 'arp.userPatternLength':
        push(common.arpUserLength(cmd.pattern), cmd.length);
        break;
      case 'arp.userStepState':
        push(common.arpStep(cmd.pattern, cmd.step, 0), cmd.value);
        break;
      case 'arp.userStepAction':
        push(common.arpStep(cmd.pattern, cmd.step, 1), arpStepActionToNrpn(cmd.mode as ArpStepMode));
        break;
      // ── Common params: FX1 / FX2 (ordinals 1144..1151) ────────────────────
      case 'filter.set': {
        const filterIdx = cmd.filter === 1 ? 0 : 1;
        if (cmd.param === 'type') {
          const list = cmd.filter === 1 ? FILTER1_TYPE_LIST : FILTER2_TYPE_LIST;
          push(common.fx(filterIdx, 0), (list as readonly string[]).indexOf(String(cmd.value)));
        } else if (cmd.param === 'param1') {
          push(common.fx(filterIdx, 1), Number(cmd.value));
        } else if (cmd.param === 'param2') {
          push(common.fx(filterIdx, 2), Number(cmd.value));
        } else {
          push(common.fx(filterIdx, 3), Number(cmd.value));
        }
        break;
      }
      default:
        // Mixer, mfx, program change, step-seq writes and phase/warp are not
        // addressable over the compact `s` command — accepted limitation.
        break;
    }
    return out;
  }

  private pushAdsr(out: { ordinal: number; value: number }[], op: number, adsr: AdsrState): void {
    // UI times are absolute positions; the firmware stores per-segment relative
    // times (0..16 s) and levels as a 0..1 fraction.
    const rel = absToRelTimes({
      attack: adsr.attack.time,
      decay: adsr.decay.time,
      sustain: adsr.sustain.time,
      release: adsr.release.time,
    });
    const relArr = [rel.a, rel.d, rel.s, rel.r];
    const segs = [adsr.attack, adsr.decay, adsr.sustain, adsr.release];
    for (let s = 0; s < 4; s++) {
      out.push({ ordinal: ord.envTime(op, s), value: relArr[s] });
      out.push({ ordinal: ord.envLevel(op, s), value: segs[s].level / 100 });
    }
  }

  private pushLfo(
    out: { ordinal: number; value: number }[],
    lfo: number,
    param: string,
    value: number,
  ): void {
    switch (param) {
      case 'shape':
        out.push({ ordinal: ord.lfoShape(lfo), value });
        break;
      case 'frequency':
        out.push({ ordinal: ord.lfoFreq(lfo), value });
        break;
      case 'bias':
        out.push({ ordinal: ord.lfoBias(lfo), value });
        break;
      case 'keysync':
        out.push({ ordinal: ord.lfoKeysync(lfo), value });
        break;
      case 'phase':
        out.push({ ordinal: ord.lfoPhase(lfo), value });
        break;
      default:
        break;
    }
  }

  private pushLfoEnv1(
    out: { ordinal: number; value: number }[],
    env: { attack: number; decay: number; sustain: number; release: number },
  ): void {
    out.push({ ordinal: ord.lfoEnv1(0), value: env.attack });
    out.push({ ordinal: ord.lfoEnv1(1), value: env.decay });
    out.push({ ordinal: ord.lfoEnv1(2), value: env.sustain });
    out.push({ ordinal: ord.lfoEnv1(3), value: env.release });
  }

  private pushLfoEnv2(
    out: { ordinal: number; value: number }[],
    env: { silence: number; attack: number; release: number; loopMode: number },
  ): void {
    out.push({ ordinal: ord.lfoEnv2(0), value: env.silence });
    out.push({ ordinal: ord.lfoEnv2(1), value: env.attack });
    out.push({ ordinal: ord.lfoEnv2(2), value: env.release });
    out.push({ ordinal: ord.lfoEnv2(3), value: env.loopMode });
  }

  // ── Incoming events ─────────────────────────────────────────────────────────

  private onParamEvent(event: { timbre: number; ordinal: number; step: number }): void {
    if (event.timbre !== this.timbre) return;
    const value = stepToValue(event.ordinal, event.step);
    const ordinal = event.ordinal;
    this.emit({
      type: 'patch.update',
      apply: (patch) => applyOrdinalToPatch(patch, ordinal, value),
    } as IncomingEvent);
  }

  // ── Preset dump → Patch ─────────────────────────────────────────────────────

  private recordsToPatch(result: PresetDumpResult): Patch {
    const steps = new Map<number, number>();
    for (const r of result.records) steps.set(r.ordinal, r.step);
    const val = (ordinal: number): number | undefined => {
      const s = steps.get(ordinal);
      return s === undefined ? undefined : stepToValue(ordinal, s);
    };

    debugLog(`📦 DUMP timbre=${result.timbre} records=${result.records.length}`);
    // Arp Usr1 pattern: ordinals 1016..1047 (16 steps × {state, action}).
    for (let step = 0; step < 16; step++) {
      const stateOrd = 1016 + step * 2;
      const actionOrd = stateOrd + 1;
      debugLog(
        `📦 DUMP ARP S${step} ord=${stateOrd} step=${steps.get(stateOrd)} value=${val(stateOrd)}`,
      );
      debugLog(
        `📦 DUMP ARP A${step} ord=${actionOrd} step=${steps.get(actionOrd)} value=${val(actionOrd)}`,
      );
    }

    const patch = createDefaultPatch();
    const algoIndex = Math.round(val(ord.algo) ?? 0);
    patch.algorithm = DEFAULT_ALGORITHMS[algoIndex] ?? DEFAULT_ALGORITHMS[0];

    patch.operators = patch.algorithm.ops.map((op) => {
      const e = op.id - 1;
      const waveformIdx = Math.round(val(ord.oscShape(e)) ?? 0);
      const ftyp = Math.round(val(ord.oscFTyp(e)) ?? 0);
      // Firmware env times are per-segment relative (0..16 s); the UI uses
      // absolute cumulative positions, so accumulate them.
      const envTimes = relToAbsTimes(
        val(ord.envTime(e, 0)) ?? 0,
        val(ord.envTime(e, 1)) ?? 0,
        val(ord.envTime(e, 2)) ?? 0,
        val(ord.envTime(e, 3)) ?? 0,
      );
      return {
        ...op,
        // Deep-copy target links so we never mutate the shared DEFAULT_ALGORITHMS.
        target: op.target.map((t) => ({ ...t })),
        waveform: waveformFromIndex(waveformIdx),
        keyboardTracking: firmwareToKt(ftyp),
        frequency: val(ord.oscFreq(e)) ?? 1,
        detune: val(ord.oscDetune(e)) ?? 0,
        amplitude: val(ord.mix(e)) ?? 1,
        pan: val(ord.pan(e)) ?? 0,
        adsr: {
          ...op.adsr,
          attack: { time: envTimes.attack, level: (val(ord.envLevel(e, 0)) ?? 1) * 100 },
          decay: { time: envTimes.decay, level: (val(ord.envLevel(e, 1)) ?? 1) * 100 },
          sustain: { time: envTimes.sustain, level: (val(ord.envLevel(e, 2)) ?? 1) * 100 },
          release: { time: envTimes.release, level: (val(ord.envLevel(e, 3)) ?? 0) * 100 },
          curves: {
            attack: nrpnToCurveType(Math.round(val(ord.envCurve(e, 0)) ?? 1)),
            decay: nrpnToCurveType(Math.round(val(ord.envCurve(e, 1)) ?? 1)),
            sustain: nrpnToCurveType(Math.round(val(ord.envCurve(e, 2)) ?? 1)),
            release: nrpnToCurveType(Math.round(val(ord.envCurve(e, 3)) ?? 1)),
          },
        },
      };
    });

    // Apply IM 1..6 (index 5 = feedback) and their velocity sensitivity.
    for (let op = 0; op < 6; op++) {
      const im = val(ord.modIM(op));
      const velo = val(ord.modVelo(op));
      if (im === undefined && velo === undefined) continue;
      setImOnPatch(patch, op, im, velo);
    }

    patch.modulationMatrix = Array.from({ length: 12 }, (_, r) => ({
      source: MATRIX_SOURCE_NAMES[Math.round(val(ord.matrix(r, 0)) ?? 0)] ?? 'None',
      destination1: MATRIX_DEST_NAMES[Math.round(val(ord.matrix(r, 2)) ?? 0)] ?? 'None',
      destination2: MATRIX_DEST_NAMES[Math.round(val(ord.matrix(r, 3)) ?? 0)] ?? 'None',
      amount: val(ord.matrix(r, 1)) ?? 0,
    }));

    patch.lfos = [0, 1, 2].map((l) => {
      const keysyncRaw = val(ord.lfoKeysync(l));
      return {
        ...patch.lfos![l],
        shape: (LFO_TYPES[Math.round(val(ord.lfoShape(l)) ?? 0)] ?? 'sine') as LFO['shape'],
        frequency: val(ord.lfoFreq(l)) ?? 1,
        bias: val(ord.lfoBias(l)) ?? 0,
        phase: (val(ord.lfoPhase(l)) ?? 0) * 360,
        keysync:
          keysyncRaw === undefined || keysyncRaw <= 0
            ? ('Off' as const)
            : keysyncRaw,
      };
    }) as [LFO, LFO, LFO];

    // LFO envelopes (1 and 2)
    patch.lfoEnvelopes = [
      decodeLfoEnv1(patch.lfoEnvelopes?.[0], val),
      decodeLfoEnv2(patch.lfoEnvelopes?.[1], val),
    ];

    // Step sequencers (steps, bpm, gate). Modes/loop length are not part of the
    // engine parameter dump.
    patch.stepSequencers = [0, 1].map((seq) => {
      const base = patch.stepSequencers?.[seq];
      const steps = Array.from({ length: 16 }, (_, i) => {
        const raw = val(ord.stepSeqStep(seq, i));
        return raw === undefined ? 50 : Math.round((raw * 100) / 15);
      });
      const { syncMode, bpm, midiClockMode } = nrpnToStepSeqSync(val(ord.stepSeqBpm(seq)));
      return {
        ...(base as StepSequencer),
        steps,
        bpm,
        syncMode,
        midiClockMode,
        gate: val(ord.stepSeqGate(seq)) ?? base?.gate ?? 0.5,
      };
    }) as [StepSequencer, StepSequencer];

    // Note curves
    patch.noteCurves = [0, 1].map((curve) => {
      const before = Math.round(val(ord.noteCurve(curve, 0)) ?? 0);
      const after = Math.round(val(ord.noteCurve(curve, 2)) ?? 0);
      return {
        before: NOTE_CURVE_NRPN_MAPPING[before] ?? NoteCurveType.Flat,
        breakNote: Math.round(val(ord.noteCurve(curve, 1)) ?? 60),
        after: NOTE_CURVE_NRPN_MAPPING[after] ?? NoteCurveType.Flat,
      };
    }) as Patch['noteCurves'];

    // Arpeggiator scalars + user patterns (common ordinals 1000..1143).
    patch.arpeggiator = decodeArp(patch.arpeggiator, val);

    // FX1 / FX2 (common ordinals 1144..1151) map onto the two filter slots.
    patch.filters = [decodeFx(0, patch.filters[0], val), decodeFx(1, patch.filters[1], val)];

    patch.global = {
      ...patch.global,
      velocitySensitivity: val(ord.velo) ?? patch.global.velocitySensitivity,
      glideTime: val(ord.glideSpeed) ?? patch.global.glideTime,
      playMode: Math.round(val(ord.mode) ?? 1),
    };

    return patch;
  }
}

/** Human-readable label for the ordinals we debug (algorithm + IM 1..6). */
/**
 * Convert an algorithm id (`'alg12'` or a number) to its 0-based ordinal index,
 * matching the MIDI encoder: `parseInt('alg12'.replace('alg','')) - 1`.
 */
function algorithmIndex(id: number | string): number {
  if (typeof id === 'number') return id;
  const n = parseInt(id.replace(/\D/g, ''), 10);
  return Number.isFinite(n) ? n - 1 : 0;
}

interface AbsEnvTimes {
  attack: number;
  decay: number;
  sustain: number;
  release: number;
}

/** Firmware per-segment relative times (seconds) → UI absolute times. */
function relToAbsTimes(a: number, d: number, s: number, r: number): AbsEnvTimes {
  return {
    attack: a,
    decay: a + d,
    sustain: a + d + s,
    release: a + d + s + r,
  };
}

/** UI absolute times → firmware per-segment relative times (seconds). */
function absToRelTimes(t: AbsEnvTimes): { a: number; d: number; s: number; r: number } {
  return {
    a: Math.max(0, t.attack),
    d: Math.max(0, t.decay - t.attack),
    s: Math.max(0, t.sustain - t.decay),
    r: Math.max(0, t.release - t.sustain),
  };
}

function debugParamLabel(ordinal: number): string | null {
  // ADSR envelope times (not levels): ordinals 56 + op*4 + seg.
  const segNames = ['A', 'D', 'S', 'R'] as const;
  for (let op = 0; op < 6; op++) {
    for (let seg = 0; seg < 4; seg++) {
      if (ordinal === ord.envTime(op, seg)) return `ENV${op + 1}${segNames[seg]}`;
    }
  }
  return null;
}

/**
 * Map an IM index (0..5, where 5 is the feedback link) to its (source, target)
 * edge, using the same ordering as `calculateIMIndex`.
 */
function imLinkForIndex(
  algorithmId: string,
  imIndex: number,
): { sourceId: number; targetId: number } | null {
  const diagram = ALGO_DIAGRAMS.find((d) => d.id === algorithmId);
  if (!diagram) return null;
  let idx = 0;
  for (const edge of diagram.edges) {
    const src = parseInt(edge.from.replace(/\D/g, ''));
    const tgt = parseInt(edge.to.replace(/\D/g, ''));
    const isFeedback = src === tgt;
    if (isFeedback) {
      if (imIndex === 5) return { sourceId: src, targetId: tgt };
    } else {
      if (imIndex === idx) return { sourceId: src, targetId: tgt };
      idx++;
    }
  }
  return null;
}

const clampIm = (v: number) => Math.max(0, Math.min(16, v));

/** Write IM and/or velocity sensitivity onto the matching operator link. */
function setImOnPatch(patch: Patch, imIndex: number, im?: number, velo?: number): boolean {
  const link = imLinkForIndex(String(patch.algorithm.id), imIndex);
  if (!link) return false;
  const op = patch.operators.find((o) => o.id === link.sourceId);
  if (!op) return false;
  const target = op.target.find((x) => x.id === link.targetId);
  if (!target) return false;
  if (im !== undefined) target.im = clampIm(im);
  if (velo !== undefined) target.modulationIndexVelo = clampIm(velo);
  return true;
}

function segIndex(seg: string): number {
  return seg === 'attack' ? 0 : seg === 'decay' ? 1 : seg === 'sustain' ? 2 : 3;
}

function matrixField(paramType: 'source' | 'amount' | 'destination1' | 'destination2'): number {
  switch (paramType) {
    case 'source':
      return 0;
    case 'amount':
      return 1;
    case 'destination1':
      return 2;
    case 'destination2':
      return 3;
  }
}

function matrixValue(paramType: string, value: number | string): number {
  if (paramType === 'source') return sourceIndex(String(value));
  if (paramType === 'destination1' || paramType === 'destination2') return destIndex(String(value));
  return Number(value);
}

function waveformFromIndex(index: number): Patch['operators'][number]['waveform'] {
  const names = [
    'SINE', 'SAW', 'SQUARE', 'SIN_SQUARED', 'SIN_ZERO', 'SIN_POS',
    'RAND', 'OFF', 'USER1', 'USER2', 'USER3', 'USER4', 'USER5', 'USER6',
  ];
  return (names[Math.min(index, names.length - 1)] ?? 'SINE') as Patch['operators'][number]['waveform'];
}

type ValFn = (ordinal: number) => number | undefined;

/** Decode LFO envelope 1 (attack/decay/sustain-level/release times). */
function decodeLfoEnv1(base: LFOEnvelope | undefined, val: ValFn): LFOEnvelope {
  const b = base as LFOEnvelope;
  return {
    ...b,
    adsr: {
      ...b.adsr,
      attack: { ...b.adsr.attack, time: ((val(ord.lfoEnv1(0)) ?? 0) / 16) * 100 },
      decay: { ...b.adsr.decay, time: ((val(ord.lfoEnv1(1)) ?? 0) / 16) * 100 },
      sustain: { ...b.adsr.sustain, level: (val(ord.lfoEnv1(2)) ?? 0) * 100 },
      release: { ...b.adsr.release, time: ((val(ord.lfoEnv1(3)) ?? 0) / 16) * 100 },
    },
  };
}

/** Decode LFO envelope 2 (silence/attack/decay/loop mode). */
function decodeLfoEnv2(base: LFOEnvelope | undefined, val: ValFn): LFOEnvelope {
  const b = base as LFOEnvelope;
  const loopIdx = Math.round(val(ord.lfoEnv2(3)) ?? 0);
  const loopModes: LfoEnvLoopMode[] = ['Off', 'Silence', 'Attack'];
  return {
    ...b,
    silence: ((val(ord.lfoEnv2(0)) ?? 0) / 16) * 100,
    loopMode: loopModes[loopIdx] ?? 'Off',
    adsr: {
      ...b.adsr,
      attack: { ...b.adsr.attack, time: ((val(ord.lfoEnv2(1)) ?? 0) / 16) * 100 },
      decay: { ...b.adsr.decay, time: ((val(ord.lfoEnv2(2)) ?? 0) / 16) * 100 },
    },
  };
}

/** Pick `list[idx]`, falling back when the index is missing/out of range. */
function enumAt<T>(list: readonly T[], idx: number | undefined, fallback: T): T {
  if (idx === undefined) return fallback;
  return list[idx] ?? fallback;
}

/**
 * Decode the arpeggiator from common ordinals 1000..1143:
 * Arp1/Arp2 scalars, then 4 user patterns × 16 steps × {state, action}.
 */
function decodeArp(prev: Patch['arpeggiator'], val: ValFn): Patch['arpeggiator'] {
  const int = (o: number): number | undefined => {
    const v = val(o);
    return v === undefined ? undefined : Math.round(v);
  };

  const userPatterns: Partial<Record<ArpUserPatternKey, ArpPatternData>> = {};
  ARP_USER_PATTERN_KEYS.forEach((key, p) => {
    const length = int(common.arpUserLength(p));
    const steps: number[] = [];
    const modes: ArpStepMode[] = [];
    for (let s = 0; s < 16; s++) {
      const state = int(common.arpStep(p, s, 0)) ?? 0;
      steps.push(state >= 2 ? 100 : state === 1 ? 75 : 0);
      modes.push(nrpnToArpStepAction(int(common.arpStep(p, s, 1)) ?? 0));
    }
    userPatterns[key] = {
      steps,
      modes,
      length: Math.max(1, Math.min(16, length ?? 16)),
    };
  });

  return {
    ...prev,
    clockSource: enumAt(ARP_CLOCKS, int(common.arpClock), prev.clockSource),
    clock: val(common.arpBpm) ?? prev.clock,
    direction: enumAt(ARP_DIRECTIONS, int(common.arpDirection), prev.direction),
    octave: val(common.arpOctave) ?? prev.octave,
    pattern: enumAt(ARP_PATTERNS, int(common.arpPattern), prev.pattern),
    division: enumAt(ARP_DIVISIONS, int(common.arpDivision), prev.division),
    duration: enumAt(ARP_DURATIONS, int(common.arpDuration), prev.duration),
    latch: enumAt(ARP_LATCH, int(common.arpLatch), prev.latch),
    euclideanSeed: val(common.arpSeed) ?? prev.euclideanSeed,
    userPatterns,
  };
}

/**
 * Decode one FX row (FX1 ordinals 1144..1147, FX2 1148..1151) into a filter.
 * The firmware stores the raw type index, matching FILTER1/2_TYPE_LIST order.
 */
function decodeFx(
  filter: 0 | 1,
  prev: Patch['filters'][number],
  val: ValFn,
): Patch['filters'][number] {
  const typeIdx = val(common.fx(filter, 0));
  const typeList = filter === 0 ? FILTER1_TYPE_LIST : FILTER2_TYPE_LIST;
  const type =
    typeIdx === undefined
      ? prev.type
      : ((typeList[Math.round(typeIdx)] ?? prev.type) as Patch['filters'][number]['type']);
  return {
    type,
    param1: val(common.fx(filter, 1)) ?? prev.param1,
    param2: val(common.fx(filter, 2)) ?? prev.param2,
    gain: val(common.fx(filter, 3)) ?? prev.gain,
  };
}

/** Apply a common-ordinal change (arpeggiator, FX1/FX2) to a live patch. */
function applyCommonToPatch(patch: Patch, ordinal: number, value: number): void {
  const int = Math.round(value);
  const arp = patch.arpeggiator;

  switch (ordinal) {
    case common.arpClock:
      arp.clockSource = ARP_CLOCKS[int] ?? arp.clockSource;
      return;
    case common.arpBpm:
      arp.clock = value;
      return;
    case common.arpDirection:
      arp.direction = ARP_DIRECTIONS[int] ?? arp.direction;
      return;
    case common.arpOctave:
      arp.octave = value;
      return;
    case common.arpPattern:
      arp.pattern = ARP_PATTERNS[int] ?? arp.pattern;
      return;
    case common.arpDivision:
      arp.division = ARP_DIVISIONS[int] ?? arp.division;
      return;
    case common.arpDuration:
      arp.duration = ARP_DURATIONS[int] ?? arp.duration;
      return;
    case common.arpLatch:
      arp.latch = ARP_LATCH[int] ?? arp.latch;
      return;
    case common.arpSeed:
      arp.euclideanSeed = int;
      return;
  }

  // User pattern lengths (1008..1011).
  for (let p = 0; p < 4; p++) {
    if (ordinal === common.arpUserLength(p)) {
      const key = ARP_USER_PATTERN_KEYS[p];
      const base = arp.userPatterns?.[key] ?? createDefaultArpUserPattern();
      arp.userPatterns = {
        ...arp.userPatterns,
        [key]: { ...base, length: Math.max(1, Math.min(16, int)) },
      };
      return;
    }
  }

  // User pattern steps (1016..1143): pattern * 32 + step * 2 + kind.
  if (ordinal >= 1016 && ordinal < 1144) {
    const rel = ordinal - 1016;
    const p = Math.floor(rel / 32);
    const rem = rel % 32;
    const s = Math.floor(rem / 2);
    const kind = rem % 2; // 0 = state, 1 = action
    const key = ARP_USER_PATTERN_KEYS[p];
    const base = arp.userPatterns?.[key] ?? createDefaultArpUserPattern();
    const steps = [...base.steps];
    const modes = [...base.modes];
    if (kind === 0) steps[s] = int >= 2 ? 100 : int === 1 ? 75 : 0;
    else modes[s] = nrpnToArpStepAction(int);
    arp.userPatterns = { ...arp.userPatterns, [key]: { ...base, steps, modes } };
    return;
  }

  // FX1 (1144..1147) / FX2 (1148..1151): Type, P1, P2, Gain.
  if (ordinal >= 1144 && ordinal <= 1151) {
    const filter = (ordinal < 1148 ? 0 : 1) as 0 | 1;
    const field = ((ordinal - 1144) % 4) as 0 | 1 | 2 | 3;
    const prev = patch.filters[filter];
    const typeList = filter === 0 ? FILTER1_TYPE_LIST : FILTER2_TYPE_LIST;
    const next = { ...prev };
    if (field === 0) {
      next.type = (typeList[int] ?? prev.type) as Patch['filters'][number]['type'];
    } else if (field === 1) next.param1 = value;
    else if (field === 2) next.param2 = value;
    else next.gain = value;
    patch.filters[filter] = next;
  }
}

/**
 * Apply a single ordinal value to a live patch. Shared by the event path so a
 * device encoder move updates the editor.
 */
export function applyOrdinalToPatch(patch: Patch, ordinal: number, value: number): void {
  // Common ordinals (>= 1000): arpeggiator + FX1/FX2.
  if (ordinal >= common.arpClock) {
    applyCommonToPatch(patch, ordinal, value);
    return;
  }
  const desc = PFM3_PARAMS[ordinal];
  if (!desc) return;
  // IM 1..6 (index 5 = feedback) and their velocity sensitivity.
  for (let op = 0; op < 6; op++) {
    if (ordinal === ord.modIM(op)) {
      setImOnPatch(patch, op, value);
      return;
    }
    if (ordinal === ord.modVelo(op)) {
      setImOnPatch(patch, op, undefined, value);
      return;
    }
  }
  // Operators
  for (let e = 0; e < 6; e++) {
    const op = patch.operators[e];
    if (!op) continue;
    if (ordinal === ord.oscShape(e)) op.waveform = waveformFromIndex(Math.round(value));
    else if (ordinal === ord.oscFTyp(e)) op.keyboardTracking = firmwareToKt(Math.round(value));
    else if (ordinal === ord.oscFreq(e)) op.frequency = value;
    else if (ordinal === ord.oscDetune(e)) op.detune = value;
    else if (ordinal === ord.mix(e)) op.amplitude = value;
    else if (ordinal === ord.pan(e)) op.pan = value;
    else if (ordinal >= ord.envTime(e, 0) && ordinal <= ord.envTime(e, 3)) {
      // The firmware reports per-segment relative times; convert the changed
      // one and recompute the absolute cumulative positions for the UI.
      const seg = ordinal - ord.envTime(e, 0);
      const rel = absToRelTimes({
        attack: op.adsr.attack.time,
        decay: op.adsr.decay.time,
        sustain: op.adsr.sustain.time,
        release: op.adsr.release.time,
      });
      const relArr = [rel.a, rel.d, rel.s, rel.r];
      relArr[seg] = value;
      const abs = relToAbsTimes(relArr[0], relArr[1], relArr[2], relArr[3]);
      const keys = ['attack', 'decay', 'sustain', 'release'] as const;
      for (let k = 0; k < 4; k++) {
        op.adsr[keys[k]] = { ...op.adsr[keys[k]], time: abs[keys[k]] };
      }
    } else if (ordinal >= ord.envLevel(e, 0) && ordinal <= ord.envLevel(e, 3)) {
      const seg = ordinal - ord.envLevel(e, 0);
      const key = (['attack', 'decay', 'sustain', 'release'] as const)[seg];
      op.adsr[key] = { ...op.adsr[key], level: value * 100 };
    } else if (ordinal >= ord.envCurve(e, 0) && ordinal <= ord.envCurve(e, 3)) {
      const seg = ordinal - ord.envCurve(e, 0);
      const key = (['attack', 'decay', 'sustain', 'release'] as const)[seg];
      op.adsr.curves = {
        ...(op.adsr.curves ?? { attack: 'linear', decay: 'linear', sustain: 'linear', release: 'linear' }),
        [key]: nrpnToCurveType(Math.round(value)),
      };
    }
  }
  // LFOs
  if (patch.lfos) {
    for (let l = 0; l < 3; l++) {
      const lfo = patch.lfos[l];
      if (ordinal === ord.lfoShape(l)) lfo.shape = (LFO_TYPES[Math.round(value)] ?? 'sine') as LFO['shape'];
      else if (ordinal === ord.lfoFreq(l)) lfo.frequency = value;
      else if (ordinal === ord.lfoBias(l)) lfo.bias = value;
      else if (ordinal === ord.lfoPhase(l)) lfo.phase = value * 360;
      else if (ordinal === ord.lfoKeysync(l)) lfo.keysync = value <= 0 ? 'Off' : value;
    }
  }
  // Note curves
  for (let c = 0; c < 2; c++) {
    if (!patch.noteCurves[c]) continue;
    if (ordinal === ord.noteCurve(c, 0)) {
      patch.noteCurves[c] = {
        ...patch.noteCurves[c],
        before: NOTE_CURVE_NRPN_MAPPING[Math.round(value)] ?? NoteCurveType.Flat,
      };
    } else if (ordinal === ord.noteCurve(c, 1)) {
      patch.noteCurves[c] = { ...patch.noteCurves[c], breakNote: Math.round(value) };
    } else if (ordinal === ord.noteCurve(c, 2)) {
      patch.noteCurves[c] = {
        ...patch.noteCurves[c],
        after: NOTE_CURVE_NRPN_MAPPING[Math.round(value)] ?? NoteCurveType.Flat,
      };
    }
  }
  // Step sequencer steps / bpm / gate
  if (patch.stepSequencers) {
    for (let seq = 0; seq < 2; seq++) {
      const sq = patch.stepSequencers[seq];
      if (!sq) continue;
      if (ordinal === ord.stepSeqBpm(seq)) {
        const sync = nrpnToStepSeqSync(value);
        patch.stepSequencers[seq] = { ...sq, bpm: sync.bpm, syncMode: sync.syncMode, midiClockMode: sync.midiClockMode };
      } else if (ordinal === ord.stepSeqGate(seq)) {
        patch.stepSequencers[seq] = { ...sq, gate: value };
      } else if (ordinal >= ord.stepSeqStep(seq, 0) && ordinal <= ord.stepSeqStep(seq, 15)) {
        const step = ordinal - ord.stepSeqStep(seq, 0);
        const steps = [...sq.steps];
        steps[step] = Math.round((value * 100) / 15);
        patch.stepSequencers[seq] = { ...sq, steps };
      }
    }
  }
  // Global
  if (ordinal === ord.velo) patch.global.velocitySensitivity = value;
  else if (ordinal === ord.glideSpeed) patch.global.glideTime = value;
  else if (ordinal === ord.mode) patch.global.playMode = Math.round(value);
  else if (ordinal === ord.algo) patch.algorithm = DEFAULT_ALGORITHMS[Math.round(value)] ?? patch.algorithm;
  void desc;
}

// Keep getWaveformId import referenced for future mapping work.
void getWaveformId;
