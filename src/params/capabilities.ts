import {
  CAPABILITY_BITS,
  FULL_CAPABILITIES,
  LFO_SHAPE_MAX,
  LFO_TYPES,
  MATRIX_DEST_NAMES,
  MATRIX_DEST_ORDER,
  type CapabilityBit,
  type FirmwareCapabilities,
  type LfoType,
} from './preenFmConstants';

export type Capabilities = FirmwareCapabilities;

export const DEFAULT_CAPABILITIES: Capabilities = { ...FULL_CAPABILITIES };

export function supportsFeature(caps: Capabilities, bit: CapabilityBit): boolean {
  return (caps.featureBits & (1 << bit)) !== 0;
}

export function mergeCapabilities(
  current: Capabilities,
  partial: Partial<Capabilities>,
): Capabilities {
  return { ...current, ...partial };
}

export function supportedLfoTypes(caps: Capabilities): LfoType[] {
  const max = Math.max(0, Math.min(LFO_SHAPE_MAX, caps.lfoShapeMax));
  return LFO_TYPES.slice(0, max + 1);
}

export function matrixDestinationFeatureBit(destId: number): CapabilityBit | null {
  if (destId >= 54 && destId <= 65) return CAPABILITY_BITS.OPERATOR_PHASE;
  if (destId === 66) return CAPABILITY_BITS.EXTENDED_MATRIX_DESTS;
  if (destId === 67 || destId === 68) return CAPABILITY_BITS.STEP_SEQ_MODES;
  if (destId >= 69 && destId <= 73) return CAPABILITY_BITS.EXTENDED_ARP;
  return null;
}

export function isMatrixDestinationSupported(caps: Capabilities, destId: number): boolean {
  const bit = matrixDestinationFeatureBit(destId);
  return bit === null ? true : supportsFeature(caps, bit);
}

export function isMatrixDestNameSupported(caps: Capabilities, name: string): boolean {
  const destId = MATRIX_DEST_NAMES.indexOf(name as typeof MATRIX_DEST_NAMES[number]);
  if (destId < 0) return true;
  return isMatrixDestinationSupported(caps, destId);
}

export function visibleMatrixDestNames(caps: Capabilities): string[] {
  return MATRIX_DEST_ORDER
    .filter((destId) => isMatrixDestinationSupported(caps, destId))
    .map((destId) => MATRIX_DEST_NAMES[destId] as string);
}
