import { ALGO_DIAGRAMS } from './algorithms.static';
import type { Patch } from '../types/patch';
import { debugLog } from '../utils/debug';

export function calculateIMIndex(patch: Patch, sourceId: number, targetId: number): number {
  const diagram = ALGO_DIAGRAMS.find((d) => d.id === patch.algorithm.id);

  if (!diagram) {
    console.warn('⚠️ calculateIMIndex: diagram not found for algorithm', patch.algorithm.id);
    return -1;
  }

  debugLog('🔍 calculateIMIndex (edge-order):', { sourceId, targetId, algoId: patch.algorithm.id });

  let imIndex = 0;
  for (const edge of diagram.edges) {
    const edgeSrc = parseInt(edge.from.replace(/\D/g, ''));
    const edgeTgt = parseInt(edge.to.replace(/\D/g, ''));
    const isFeedback = edgeSrc === edgeTgt;

    if (edgeSrc === sourceId && edgeTgt === targetId) {
      const result = isFeedback ? 5 : imIndex;
      debugLog(`  ✅ Found${isFeedback ? ' FEEDBACK' : ''} link OP${sourceId}→OP${targetId} at IM index ${result}`);
      return result;
    }
    if (!isFeedback) {
      imIndex++;
    }
  }

  console.warn(`❌ Link OP${sourceId}→OP${targetId} not found in diagram edges!`);
  return -1;
}
