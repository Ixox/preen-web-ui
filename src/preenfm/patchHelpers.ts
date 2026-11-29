import type { Patch } from '../types/patch';
import { DEFAULT_ALGORITHMS } from '../types/patch';
import { ALGO_DIAGRAMS } from '../algo/algorithms.static';

export function indexOf<T>(arr: readonly T[] | T[], value: T, fallback = 0): number {
  const idx = arr.indexOf(value);
  return idx >= 0 ? idx : fallback;
}

export function getAlgorithmIndex(patch: Patch): number {
  const patchAlgoId = patch.algorithm.id;
  // Search in ALGO_DIAGRAMS by ID
  const idx = ALGO_DIAGRAMS.findIndex(d => d.id === patchAlgoId);
  if (idx >= 0) return idx;
  // Fallback: search DEFAULT_ALGORITHMS
  const idx2 = DEFAULT_ALGORITHMS.findIndex(a => a.id === patchAlgoId);
  return idx2 >= 0 ? idx2 : 0;
}

export function extractIMValues(patch: Patch): { ims: number[]; imVelos: number[] } {
  const ims: number[] = [0, 0, 0, 0, 0, 0];        // IM1-6 as NRPN values (× 100)
  const imVelos: number[] = [0, 0, 0, 0, 0, 0];

  const algoIndex = getAlgorithmIndex(patch);
  const algoDiagram = ALGO_DIAGRAMS[algoIndex];

  if (algoDiagram) {
    let imIdx = 0;
    for (const edge of algoDiagram.edges) {
      const srcId = parseInt(edge.from.replace(/\D/g, ''));
      const tgtId = parseInt(edge.to.replace(/\D/g, ''));
      const isFeedback = srcId === tgtId;
      const op = patch.operators.find(o => o.id === srcId);
      if (op) {
        const target = op.target.find(t => t.id === tgtId);
        if (target) {
          if (isFeedback) {
            ims[5] = target.im * 100;
            imVelos[5] = (target.modulationIndexVelo ?? 0) * 100;
          } else if (imIdx < 5) {
            ims[imIdx] = target.im * 100;
            imVelos[imIdx] = (target.modulationIndexVelo ?? 0) * 100;
            imIdx++;
          }
        }
      }
    }
  } else {
    // Fallback: iterate operators by id
    let imIndex = 0;
    patch.operators.forEach(op => {
      op.target.forEach(target => {
        const isFeedback = target.id === op.id;
        if (isFeedback) {
          ims[5] = target.im * 100;
          imVelos[5] = (target.modulationIndexVelo ?? 0) * 100;
        } else if (imIndex < 5) {
          ims[imIndex] = target.im * 100;
          imVelos[imIndex] = (target.modulationIndexVelo ?? 0) * 100;
          imIndex++;
        }
      });
    });
  }

  return { ims, imVelos };
}

/**
 * Build the Mix/Pan arrays for the 6 operator slots.
 * The parser assigns carriers first (in carrier order), then remaining modulators.
 * Pan: NRPN format → (pan + 1) * 100 → 0=-1, 100=0, 200=+1
 * Mix: NRPN format → amplitude * 100 → 0=0.0, 100=1.0
 */
export function buildMixPanSlots(patch: Patch): { mixes: number[]; pans: number[] } {
  const mixes = new Array(6).fill(0);
  const pans = new Array(6).fill(100); // center

  const carriers = patch.algorithm.ops.filter(op => op.type === 'CARRIER');

  for (let i = 0; i < 6; i++) {
    if (i < carriers.length) {
      const carrierOp = patch.operators.find(o => o.id === carriers[i].id);
      if (carrierOp) {
        mixes[i] = Math.round(carrierOp.amplitude * 100);
        pans[i] = Math.round((carrierOp.pan + 1) * 100);
      }
    } else {
      // Modulator slots: op.id = i+1 where it's not a carrier
      const op = patch.operators.find(
        o => o.id === i + 1 && o.type !== 'CARRIER'
      );
      if (op) {
        mixes[i] = Math.round(op.amplitude * 100);
        pans[i] = Math.round((op.pan + 1) * 100);
      }
    }
  }

  return { mixes, pans };
}
