import type { NRPNMessage } from '../../params/preenFmConstants';

type NRPNBuffer = Partial<NRPNMessage>;

const NRPN_CONTROLLERS = new Set([99, 98, 6, 38]);

export class NrpnDecoder {
  private buffers = new Map<number, NRPNBuffer>();

  reset(): void {
    this.buffers.clear();
  }

  push(controller: number, value: number, channel: number): NRPNMessage | null {
    if (!NRPN_CONTROLLERS.has(controller)) {
      return null;
    }

    let buffer = this.buffers.get(channel);
    if (!buffer) {
      buffer = {};
      this.buffers.set(channel, buffer);
    }

    switch (controller) {
      case 99:
        buffer.paramMSB = value;
        return null;
      case 98:
        buffer.paramLSB = value;
        return null;
      case 6:
        buffer.valueMSB = value;
        return null;
      case 38: {
        buffer.valueLSB = value;
        if (
          buffer.paramMSB !== undefined &&
          buffer.paramLSB !== undefined &&
          buffer.valueMSB !== undefined &&
          buffer.valueLSB !== undefined
        ) {
          const message: NRPNMessage = {
            paramMSB: buffer.paramMSB,
            paramLSB: buffer.paramLSB,
            valueMSB: buffer.valueMSB,
            valueLSB: buffer.valueLSB,
          };
          this.buffers.set(channel, {});
          return message;
        }
        return null;
      }
      default:
        return null;
    }
  }
}
