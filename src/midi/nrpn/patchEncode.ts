import type { Patch, NoteCurveType } from '../../types/patch';
import {
  FILTER1_TYPE_LIST,
  FILTER2_TYPE_LIST,
  NOTE_CURVE_TYPE_TO_NRPN,
  ARP_CLOCKS,
  ARP_DIRECTIONS,
  ARP_PATTERNS,
  ARP_DIVISIONS,
  ARP_DURATIONS,
  ARP_LATCH,
} from '../../types/patch';
import { getWaveformId } from '../../types/waveform';
import {
  lfoFrequencyToNrpn,
  encodeLfoBias,
  encodeLfoKeysync,
  encodeLfoShape,
} from '../../types/lfo';
import {
  MATRIX_SOURCE_NAMES,
  MATRIX_DEST_NAMES,
  curveTypeToNrpn,
  STEP_SEQ_MODE_TO_NRPN,
  stepSeqSyncToNrpnBpm,
  arpStepValueToState,
  arpStepActionToNrpn,
  formatTimbreMfxNrpnDetail,
} from '../../params/preenFmConstants';
import { indexOf, getAlgorithmIndex, extractIMValues, buildMixPanSlots } from '../../preenfm/patchHelpers';

// ── NRPN message generation for MIDI push ─────────────────────────────────────

interface NRPNMsg {
  paramMSB: number;
  paramLSB: number;
  valueMSB: number;
  valueLSB: number;
}

function nrpnMsg(paramMSB: number, paramLSB: number, value: number): NRPNMsg {
  const v = Math.max(0, Math.round(value));
  return {
    paramMSB,
    paramLSB,
    valueMSB: (v >> 7) & 0x7F,
    valueLSB: v & 0x7F,
  };
}

/**
 * Convert a Patch into an ordered array of NRPN messages ready to be sent
 * to the PreenFM3 via MIDI.
 *
 * The NRPN address space mirrors the parser's toPatch() mapping:
 *   MSB=0, LSB 0-3:     Engine1 (algo, velocity, playMode, glide)
 *   MSB=0, LSB 4-15:    IM/Velo (im1, velo1, im2, velo2, …, im6, velo6)
 *   MSB=0, LSB 16-27:   Mix/Pan (mix1, pan1, …, mix6, pan6)
 *   MSB=0, LSB 28-35:   Arp (clock, BPM, direction, octave, pattern, division, duration, latch)
 *   MSB=0, LSB 40-43:   Filter (type, param1, param2, gain)
 *   MSB=0, LSB 44-67:   Osc1-6 (shape, freqType, freq, detune × 6)
 *   MSB=0, LSB 68-115:  Env1-6 (8 values × 6: atkT, atkL, decT, decL, susT, susL, relT, relL)
 *   MSB=0, LSB 116-127: Matrix rows 1-3 (source, mul, dest1, dest2 × 3)
 *   MSB=1, LSB 0-35:    Matrix rows 4-12 (source, mul, dest1, dest2 × 9)
 *   MSB=1, LSB 40-51:   LFO1-3 (shape, freq, bias, keysync × 3)
 *   MSB=1, LSB 52-55:   LFO Env1 (attack, decay, sustain, release)
 *   MSB=1, LSB 56-59:   LFO Env2 (silence, attack, decay, loop)
 *   MSB=1, LSB 60-63:   StepSeq1 params (bpm, gate, unused, unused)
 *   MSB=1, LSB 64-67:   StepSeq2 params (bpm, gate, unused, unused)
 *   MSB=1, LSB 68-70:   LFO Phases
 *   MSB=1, LSB 72-79:   Note Curves 1 & 2 (indices 200-207)
 *   MSB=1, LSB 100-111: Preset Name (12 chars)
 *   MSB=2, LSB 0-15:    StepSeq1 steps
 *   MSB=3, LSB 0-15:    StepSeq2 steps
 *   MSB=4, LSB 0-3:     Timbre & MFX (dryWet 0-100, dynamics 0-6, mfxReturn 0-100, mfxPreset 0-18)
 */
export interface PatchToNRPNOptions {
  /**
   * Set of NRPN addresses to skip, formatted as "MSB:LSB" strings.
   * Use MUTATION_EXCLUDED_NRPNS for mutation mode.
   */
  exclude?: Set<string>;
  /**
   * When false, LFOs in Ext sync mode are pushed with their internal frequency
   * instead of a MIDI-clock NRPN (firmware without LFO clock support).
   */
  lfoMidiClockSupported?: boolean;
}

/**
 * NRPN addresses that should NOT be sent during a mutation push.
 * Polyphony [0,2], arpeggiator [0,28-35], and global Master FX [4,2-3] are excluded
 * because mutating them can produce invalid values or alter global reverb settings.
 */
export const MUTATION_EXCLUDED_NRPNS = new Set([
  '0:2',   // polyphony / play mode
  '0:28',  // arp clock source
  '0:29',  // arp BPM
  '0:30',  // arp direction
  '0:31',  // arp octave
  '0:32',  // arp pattern
  '0:33',  // arp division
  '0:34',  // arp duration
  '0:35',  // arp latch
  '4:2',   // global MFX return
  '4:3',   // global MFX preset
]);

export function patchToNRPNMessages(patch: Patch, options?: PatchToNRPNOptions): NRPNMsg[] {
  const allMsgs: NRPNMsg[] = [];
  const exclude = options?.exclude;

  /** Push a message, skipping if its address is in the exclude set. */
  const push = (msg: NRPNMsg) => {
    if (exclude && exclude.has(`${msg.paramMSB}:${msg.paramLSB}`)) return;
    allMsgs.push(msg);
  };

  const algoIndex = getAlgorithmIndex(patch);

  // ── Engine1 ─────────────────────────────────────────────────────────────────
  push(nrpnMsg(0, 0, algoIndex));
  push(nrpnMsg(0, 1, patch.global.velocitySensitivity));
  push(nrpnMsg(0, 2, patch.global.polyphony));
  push(nrpnMsg(0, 3, patch.global.glideTime));

  // ── IM / Velo (interleaved) ─────────────────────────────────────────────────
  const { ims, imVelos } = extractIMValues(patch);
  // LSB 4-15: im1, velo1, im2, velo2, im3, velo3, im4, velo4, im5, velo5, im6, velo6
  for (let i = 0; i < 6; i++) {
    push(nrpnMsg(0, 4 + i * 2, ims[i]));
    push(nrpnMsg(0, 5 + i * 2, imVelos[i]));
  }

  // ── Mix / Pan ───────────────────────────────────────────────────────────────
  const { mixes, pans } = buildMixPanSlots(patch);
  for (let i = 0; i < 6; i++) {
    push(nrpnMsg(0, 16 + i * 2, mixes[i]));
    push(nrpnMsg(0, 17 + i * 2, pans[i]));
  }

  // ── Arpeggiator ─────────────────────────────────────────────────────────────
  const arp = patch.arpeggiator;
  push(nrpnMsg(0, 28, indexOf(ARP_CLOCKS, arp.clockSource)));  // clock source (Off/Int/Ext)
  push(nrpnMsg(0, 29, arp.clock));    // BPM
  push(nrpnMsg(0, 30, indexOf(ARP_DIRECTIONS, arp.direction)));
  push(nrpnMsg(0, 31, arp.octave));
  push(nrpnMsg(0, 32, indexOf(ARP_PATTERNS, arp.pattern)));
  push(nrpnMsg(0, 33, indexOf(ARP_DIVISIONS, arp.division, 12)));
  push(nrpnMsg(0, 34, indexOf(ARP_DURATIONS, arp.duration, 12)));
  push(nrpnMsg(0, 35, indexOf(ARP_LATCH, arp.latch)));
  push(nrpnMsg(4, 4, Math.max(0, Math.min(15, Math.round(arp.euclideanSeed ?? 0)))));
  (['Usr1', 'Usr2', 'Usr3', 'Usr4'] as const).forEach((key, idx) => {
    const pattern = arp.userPatterns?.[key];
    const len = pattern?.length ?? 16;
    push(nrpnMsg(4, 5 + idx, Math.max(1, Math.min(16, Math.round(len)))));
    if (pattern) {
      const msb = 7 + idx;
      for (let s = 0; s < 16; s++) {
        const val = pattern.steps[s] ?? 75;
        const mode = pattern.modes[s] ?? 'Norm';
        push(nrpnMsg(msb, s, arpStepValueToState(val, mode)));
        push(nrpnMsg(msb, 16 + s, arpStepActionToNrpn(mode)));
      }
    }
  });

  // ── Filter ──────────────────────────────────────────────────────────────────
  const filter1 = patch.filters?.[0];
  if (filter1) {
    let typeIdx = FILTER1_TYPE_LIST.indexOf(filter1.type as typeof FILTER1_TYPE_LIST[number]);
    if (typeIdx < 0) {
      typeIdx = FILTER2_TYPE_LIST.indexOf(filter1.type as typeof FILTER2_TYPE_LIST[number]);
      if (typeIdx < 0) typeIdx = 0;
    }
    push(nrpnMsg(0, 40, typeIdx));
    push(nrpnMsg(0, 41, filter1.param1 * 100));
    push(nrpnMsg(0, 42, filter1.param2 * 100));
    push(nrpnMsg(0, 43, filter1.gain * 100));
  }

  // ── Filter 2 (MSB=1, LSB=116-119) ──────────────────────────────────────────
  const filter2 = patch.filters?.[1];
  if (filter2) {
    let typeIdx2 = FILTER2_TYPE_LIST.indexOf(filter2.type as typeof FILTER2_TYPE_LIST[number]);
    if (typeIdx2 < 0) {
      typeIdx2 = FILTER1_TYPE_LIST.indexOf(filter2.type as typeof FILTER1_TYPE_LIST[number]);
      if (typeIdx2 < 0) typeIdx2 = 0;
    }
    push(nrpnMsg(1, 116, typeIdx2));
    push(nrpnMsg(1, 117, filter2.param1 * 100));
    push(nrpnMsg(1, 118, filter2.param2 * 100));
    push(nrpnMsg(1, 119, filter2.gain * 100));
  }

  // ── Oscillators ─────────────────────────────────────────────────────────────
  for (let i = 0; i < 6; i++) {
    const op = patch.operators.find(o => o.id === i + 1);
    if (!op) continue;
    const baseLsb = 44 + i * 4;
    const shape = getWaveformId(op.waveform);
    let freqType: number;
    if (op.keyboardTracking === 0) freqType = 1;
    else if (op.keyboardTracking === 1) freqType = 0;
    else freqType = 2;
    const freqMul = Math.round(op.frequency * 100);
    const detune = Math.round(op.detune * 100) + 900;
    push(nrpnMsg(0, baseLsb, shape));
    push(nrpnMsg(0, baseLsb + 1, freqType));
    push(nrpnMsg(0, baseLsb + 2, freqMul));
    push(nrpnMsg(0, baseLsb + 3, detune));
  }

  // ── Envelopes ───────────────────────────────────────────────────────────────
  for (let i = 0; i < 6; i++) {
    const op = patch.operators.find(o => o.id === i + 1);
    if (!op) continue;
    const baseLsb = 68 + i * 8;
    const { adsr } = op;
    const atkTimeRel = Math.round(adsr.attack.time * 100);
    const decTimeRel = Math.round((adsr.decay.time - adsr.attack.time) * 100);
    const susTimeRel = Math.round((adsr.sustain.time - adsr.decay.time) * 100);
    const relTimeRel = Math.round((adsr.release.time - adsr.sustain.time) * 100);
    push(nrpnMsg(0, baseLsb, atkTimeRel));
    push(nrpnMsg(0, baseLsb + 1, adsr.attack.level));
    push(nrpnMsg(0, baseLsb + 2, decTimeRel));
    push(nrpnMsg(0, baseLsb + 3, adsr.decay.level));
    push(nrpnMsg(0, baseLsb + 4, susTimeRel));
    push(nrpnMsg(0, baseLsb + 5, adsr.sustain.level));
    push(nrpnMsg(0, baseLsb + 6, relTimeRel));
    push(nrpnMsg(0, baseLsb + 7, adsr.release.level));
  }

  // ── Modulation Matrix ───────────────────────────────────────────────────────
  const matrix = patch.modulationMatrix ?? [];
  for (let row = 0; row < 12; row++) {
    const entry = matrix[row];
    const source = entry ? indexOf(MATRIX_SOURCE_NAMES, entry.source) : 0;
    const mul = entry ? Math.round(entry.amount * 100) + 1000 : 1000;
    const dest1 = entry ? indexOf(MATRIX_DEST_NAMES, entry.destination1) : 0;
    const dest2 = entry ? indexOf(MATRIX_DEST_NAMES, entry.destination2) : 0;
    if (row < 3) {
      // Rows 1-3: MSB=0, LSB=116+row*4
      const baseLsb = 116 + row * 4;
      push(nrpnMsg(0, baseLsb, source));
      push(nrpnMsg(0, baseLsb + 1, mul));
      push(nrpnMsg(0, baseLsb + 2, dest1));
      push(nrpnMsg(0, baseLsb + 3, dest2));
    } else {
      // Rows 4-12: MSB=1, LSB=(row-3)*4
      const baseLsb = (row - 3) * 4;
      push(nrpnMsg(1, baseLsb, source));
      push(nrpnMsg(1, baseLsb + 1, mul));
      push(nrpnMsg(1, baseLsb + 2, dest1));
      push(nrpnMsg(1, baseLsb + 3, dest2));
    }
  }

  // ── LFOs ────────────────────────────────────────────────────────────────────
  const lfos = patch.lfos ?? [
    { shape: 'LFO_SIN' as const, syncMode: 'Int' as const, frequency: 5, midiClockMode: 'MC' as const, phase: 0, bias: 0, keysync: 'Off' as const },
    { shape: 'LFO_SIN' as const, syncMode: 'Int' as const, frequency: 5, midiClockMode: 'MC' as const, phase: 0, bias: 0, keysync: 'Off' as const },
    { shape: 'LFO_SIN' as const, syncMode: 'Int' as const, frequency: 5, midiClockMode: 'MC' as const, phase: 0, bias: 0, keysync: 'Off' as const },
  ];
  for (let i = 0; i < 3; i++) {
    const lfo = lfos[i];
    const baseLsb = 40 + i * 4;
    const midiClockSupported = options?.lfoMidiClockSupported !== false;
    push(nrpnMsg(1, baseLsb, encodeLfoShape(lfo.shape)));
    push(nrpnMsg(1, baseLsb + 1, lfo.syncMode === 'Ext' && midiClockSupported
      ? lfoFrequencyToNrpn(lfo.midiClockMode)
      : lfoFrequencyToNrpn(lfo.frequency)));
    push(nrpnMsg(1, baseLsb + 2, encodeLfoBias(lfo.bias)));
    push(nrpnMsg(1, baseLsb + 3, encodeLfoKeysync(lfo.keysync)));
  }

  // ── Engine Voice Priority (NRPN 276 -> MSB=2, LSB=20) ───────────────────────
  push(nrpnMsg(2, 20, Math.max(0, Math.min(4, Math.round(patch.global.voicePriority ?? 0)))));

  // ── LFO Env1 (MSB=1, LSB=52-55) & Curves (MSB=2, LSB=24-25 / idx 280-281) ─
  const lfoEnv1 = patch.lfoEnvelopes?.[0];
  if (lfoEnv1) {
    push(nrpnMsg(1, 52, lfoEnv1.adsr.attack.time * 100));
    push(nrpnMsg(1, 53, lfoEnv1.adsr.decay.time * 100));
    push(nrpnMsg(1, 54, lfoEnv1.adsr.sustain.time * 100));
    push(nrpnMsg(1, 55, lfoEnv1.adsr.release.time * 100));
    push(nrpnMsg(2, 24, curveTypeToNrpn(lfoEnv1.attackCurve, 1)));
    push(nrpnMsg(2, 25, curveTypeToNrpn(lfoEnv1.releaseCurve, 1)));
  }

  // ── LFO Env2 (MSB=1, LSB=56-59) & Curves (MSB=2, LSB=26-27 / idx 282-283) ─
  const lfoEnv2 = patch.lfoEnvelopes?.[1];
  if (lfoEnv2) {
    const loopModes = ['Off', 'Silence', 'Attack'] as const;
    const loopVal = loopModes.indexOf(lfoEnv2.loopMode);
    push(nrpnMsg(1, 56, lfoEnv2.silence * 100));
    push(nrpnMsg(1, 57, lfoEnv2.adsr.attack.time * 100));
    push(nrpnMsg(1, 58, lfoEnv2.adsr.decay.time * 100));
    push(nrpnMsg(1, 59, loopVal >= 0 ? loopVal : 0));
    push(nrpnMsg(2, 26, curveTypeToNrpn(lfoEnv2.attackCurve, 1)));
    push(nrpnMsg(2, 27, curveTypeToNrpn(lfoEnv2.releaseCurve, 1)));
  }

  // ── StepSeq params ──────────────────────────────────────────────────────────
  const seqs = patch.stepSequencers;
  if (seqs) {
    push(nrpnMsg(1, 60, stepSeqSyncToNrpnBpm(seqs[0])));
    push(nrpnMsg(1, 61, seqs[0].gate * 100));
    push(nrpnMsg(1, 62, seqs[1].gate * 100));
    push(nrpnMsg(1, 63, 0));  // unused
    push(nrpnMsg(1, 64, stepSeqSyncToNrpnBpm(seqs[1])));
    push(nrpnMsg(1, 65, 0));  // unused
    push(nrpnMsg(1, 66, 0));  // unused
    push(nrpnMsg(1, 67, 0));  // unused
  }

  // ── LFO Phases (MSB=1, LSB=68-70) ──────────────────────────────────────────
  for (let i = 0; i < 3; i++) {
    push(nrpnMsg(1, 68 + i, (lfos[i]?.phase ?? 0) * 100));
  }

  // ── Preset Name (MSB=1, LSB=100-111) ───────────────────────────────────────
  const name = (patch.name || 'Init').substring(0, 12);
  for (let i = 0; i < 12; i++) {
    const charCode = i < name.length ? name.charCodeAt(i) : 0;
    push(nrpnMsg(1, 100 + i, charCode));
  }

  // ── Note Curves (MSB=1, LSB=72-79 / indices 200-207) ────────────────────────
  const noteCurves = patch.noteCurves ?? [
    { before: 'Flat' as NoteCurveType, breakNote: 60, after: 'Flat' as NoteCurveType },
    { before: 'Flat' as NoteCurveType, breakNote: 60, after: 'Flat' as NoteCurveType },
  ];
  for (let i = 0; i < 2; i++) {
    const nc = noteCurves[i];
    const baseLsb = 72 + i * 4;
    push(nrpnMsg(1, baseLsb, NOTE_CURVE_TYPE_TO_NRPN[nc.before] ?? 0));
    push(nrpnMsg(1, baseLsb + 1, nc.breakNote));
    push(nrpnMsg(1, baseLsb + 2, NOTE_CURVE_TYPE_TO_NRPN[nc.after] ?? 0));
    push(nrpnMsg(1, baseLsb + 3, 0)); // unused
  }

  // ── StepSeq Steps (MSB=2/3, LSB=0-15) & Modes (MSB=5/6, LSB=0-15/16) ──────────
  // ⚠️ ATTENTION: StepSeq1 (MSB=2, LSB=0-15) écrase les adresses OP3-6 phase/warp!
  // Les phase/warp sont donc envoyés APRÈS pour corriger l'écrasement.
  if (seqs) {
    for (let s = 0; s < 2; s++) {
      const msbSeq = s + 2; // MSB=2 for seq1, MSB=3 for seq2
      const msbModes = s + 5; // MSB=5 for seq1 modes, MSB=6 for seq2 modes
      const modes = seqs[s].stepModes;
      for (let i = 0; i < 16; i++) {
        const uiValue = seqs[s].steps[i] ?? 50;
        const firmwareValue = Math.round((uiValue * 15) / 100);
        push(nrpnMsg(msbSeq, i, firmwareValue));

        // Step Modes (MSB=5/6, LSB=0-15)
        const mode = modes?.[i] ?? 'Norm';
        const modeValue = STEP_SEQ_MODE_TO_NRPN[mode] ?? 0;
        push(nrpnMsg(msbModes, i, modeValue));
      }
      // Loop length (MSB=5/6, LSB=16)
      const loopLen = seqs[s].loopLength ?? 16;
      push(nrpnMsg(msbModes, 16, Math.max(0, Math.min(16, loopLen))));
    }
  }

  // ── Operator Phase + Warp (MSB=1/2, abs = 248 + opIndex*4 + offset) ────────
  // ⚠️ Envoyé APRÈS StepSeq pour éviter l'écrasement des adresses OP3-6
  // offset +0 = phase (int degrees 0-360), offset +1 = warp ((val+4)*100, 0-800)
  for (let i = 0; i < 6; i++) {
    const op = patch.operators.find(o => o.id === i + 1);
    const phaseAbs = 248 + i * 4;
    const warpAbs  = 248 + i * 4 + 1;
    const phaseValue = Math.round(op?.phase ?? 0);
    const warpValue = Math.round(((op?.warp ?? 0) + 4) * 100);
    console.log(`[SERIALIZE DEBUG] OP${i+1}: phase=${op?.phase} → ${phaseValue}, warp=${op?.warp} → ${warpValue} (abs=${warpAbs})`);
    push(nrpnMsg((phaseAbs >> 7) & 0x7F, phaseAbs & 0x7F, phaseValue));
    push(nrpnMsg((warpAbs  >> 7) & 0x7F, warpAbs  & 0x7F, warpValue));
  }

  // ── Timbre & Master FX (MSB=4, LSB=0-3, indices 512-515) ───────────────────
  const dryWet = patch.global.reverbDryWet ?? 0.2;
  const dynamics = patch.global.dynamics ?? 0;
  const mfxReturn = patch.global.mfxReturn ?? 0.5;
  const mfxPreset = patch.global.mfxPreset ?? 0;
  const dryWetNrpn = Math.max(0, Math.min(100, Math.round(dryWet * 100)));
  const dynamicsNrpn = Math.max(0, Math.min(6, Math.round(dynamics)));
  const mfxReturnNrpn = Math.max(0, Math.min(100, Math.round(mfxReturn * 100)));
  const mfxPresetNrpn = Math.max(0, Math.min(18, Math.round(mfxPreset)));
  console.log(
    `[SERIALIZE DEBUG] Timbre & Master FX (MSB=4, LSB=0-3, indices 512-515): ` +
    `${formatTimbreMfxNrpnDetail(0, dryWetNrpn)} | ` +
    `${formatTimbreMfxNrpnDetail(1, dynamicsNrpn)} | ` +
    `${formatTimbreMfxNrpnDetail(2, mfxReturnNrpn)} | ` +
    `${formatTimbreMfxNrpnDetail(3, mfxPresetNrpn)}`
  );
  push(nrpnMsg(4, 0, dryWetNrpn));
  push(nrpnMsg(4, 1, dynamicsNrpn));
  push(nrpnMsg(4, 2, mfxReturnNrpn));
  push(nrpnMsg(4, 3, mfxPresetNrpn));

  return allMsgs;
}
