import {
  CAPABILITY_BITS,
  CAPABILITY_NRPNS,
  LFO_SHAPE_MAX,
  type NRPNMessage,
} from '../../params/preenFmConstants';
import { supportsFeature, type Capabilities } from '../../params/capabilities';

export function parseCapabilityNRPN(nrpn: NRPNMessage): Partial<Capabilities> | null {
  if (nrpn.paramMSB !== 127) return null;
  const value = (nrpn.valueMSB << 7) | nrpn.valueLSB;
  switch (nrpn.paramLSB) {
    case CAPABILITY_NRPNS.FEATURES:
      return { featureBits: value };
    case CAPABILITY_NRPNS.LFO_SHAPE_MAX:
      return { lfoShapeMax: Math.max(0, Math.min(LFO_SHAPE_MAX, value)) };
    case CAPABILITY_NRPNS.PROTOCOL_VERSION:
      return { protocolVersion: value };
    default:
      return null;
  }
}

export function capabilityNrpnExclude(caps: Capabilities): Set<string> {
  const exclude = new Set<string>();

  if (!supportsFeature(caps, CAPABILITY_BITS.OPERATOR_PHASE)) {
    for (let lsb = 120; lsb <= 127; lsb++) exclude.add(`1:${lsb}`);
    for (const lsb of [0, 1, 4, 5, 8, 9, 12, 13]) exclude.add(`2:${lsb}`);
  }

  if (!supportsFeature(caps, CAPABILITY_BITS.VOICE_PRIORITY)) {
    exclude.add('2:20');
  }

  if (!supportsFeature(caps, CAPABILITY_BITS.STEP_SEQ_MODES)) {
    for (let lsb = 0; lsb <= 16; lsb++) {
      exclude.add(`5:${lsb}`);
      exclude.add(`6:${lsb}`);
    }
  }

  if (!supportsFeature(caps, CAPABILITY_BITS.EXTENDED_ARP)) {
    for (let lsb = 4; lsb <= 8; lsb++) exclude.add(`4:${lsb}`);
    for (let msb = 7; msb <= 10; msb++) {
      for (let lsb = 0; lsb < 32; lsb++) {
        exclude.add(`${msb}:${lsb}`);
      }
    }
  }

  if (!supportsFeature(caps, CAPABILITY_BITS.LFO_ENV_CURVES)) {
    for (let lsb = 24; lsb <= 27; lsb++) exclude.add(`2:${lsb}`);
  }

  return exclude;
}
