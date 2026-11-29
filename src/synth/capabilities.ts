import { isMatrixDestNameSupported, type Capabilities } from '../params/capabilities';
import type { Patch } from '../types/patch';

export function sanitizeUnsupportedDestinations(patch: Patch, caps: Capabilities): Patch {
  const matrix = patch.modulationMatrix;
  if (!matrix) return patch;

  let changed = false;
  const sanitized = matrix.map((row) => {
    const destination1 = isMatrixDestNameSupported(caps, row.destination1) ? row.destination1 : 'None';
    const destination2 = isMatrixDestNameSupported(caps, row.destination2) ? row.destination2 : 'None';
    if (destination1 === row.destination1 && destination2 === row.destination2) return row;
    changed = true;
    return { ...row, destination1, destination2 };
  });

  return changed ? { ...patch, modulationMatrix: sanitized } : patch;
}
