import { describe, expect, it } from 'vitest';
import {
  describeBootloaderFlashError,
  flashBootloader,
  MAX_BOOTLOADER_BYTES,
  validateBootloaderFile,
} from '../bootloaderFlash';
import type { USBDevice } from '../webUsb';

describe('validateBootloaderFile', () => {
  it('accepts a small .bin file', () => {
    expect(validateBootloaderFile('p3_boot_1.03.bin', 50 * 1024)).toBeNull();
  });

  it('accepts a file just under 128 KB', () => {
    expect(validateBootloaderFile('boot.bin', MAX_BOOTLOADER_BYTES - 1)).toBeNull();
  });

  it('rejects a file of exactly 128 KB', () => {
    expect(validateBootloaderFile('boot.bin', MAX_BOOTLOADER_BYTES)).toMatch(/too large/);
  });

  it('rejects a non-bin suffix', () => {
    expect(validateBootloaderFile('boot.hex', 1024)).toMatch(/\.bin/);
  });

  it('explains that a .dfu file is a combined image', () => {
    expect(validateBootloaderFile('pfm3_1.03.dfu', 1024)).toMatch(/combined/);
  });

  it('rejects an empty file', () => {
    expect(validateBootloaderFile('boot.bin', 0)).toMatch(/empty/);
  });
});

describe('describeBootloaderFlashError', () => {
  it('maps NotFoundError to a DFU hint', () => {
    const err = Object.assign(new Error('nope'), { name: 'NotFoundError' });
    expect(describeBootloaderFlashError(err)).toMatch(/DFU mode/);
  });

  it('maps SecurityError to a udev hint', () => {
    const err = Object.assign(new Error('denied'), { name: 'SecurityError' });
    expect(describeBootloaderFlashError(err)).toMatch(/udev/);
  });
});

describe('flashBootloader', () => {
  it('opens, erases, writes and restarts, then closes the device', async () => {
    const events: string[] = [];
    const device = makeFakeDevice(events);

    const steps: string[] = [];
    await flashBootloader(new Uint8Array(1024), {
      requestDevice: async () => {
        events.push('request');
        return device;
      },
      onStep: (step) => steps.push(step),
    });

    expect(events[0]).toBe('request');
    expect(steps).toEqual(['connect', 'erase', 'write', 'restart']);
    expect(events).toContain('erase');
    expect(events).toContain('write');
    expect(events).toContain('manifest');
    expect(events[events.length - 1]).toBe('close');
  });

  it('uses an already-selected device without asking for one again', async () => {
    const events: string[] = [];
    const device = makeFakeDevice(events);

    const steps: string[] = [];
    await flashBootloader(new Uint8Array(1024), {
      device,
      requestDevice: async () => {
        throw new Error('requestDevice must not be called');
      },
      onStep: (step) => steps.push(step),
    });

    expect(steps).toEqual(['erase', 'write', 'restart']);
    expect(events[events.length - 1]).toBe('close');
  });
});

/** Minimal DFU device recording the DfuSe sequence it receives. */
function makeFakeDevice(events: string[]): USBDevice {
  const descriptor = new Uint8Array(9);
  descriptor[0] = 9;
  descriptor[1] = 0x21;
  new DataView(descriptor.buffer).setUint16(5, 2048, true);

  let pendingStates: number[] = [];
  const fake = {
    opened: false,
    configuration: {
      configurationValue: 1,
      interfaces: [
        {
          interfaceNumber: 0,
          alternate: { alternateSetting: 0, interfaceClass: 0xfe, endpoints: [] },
          alternates: [
            {
              alternateSetting: 0,
              interfaceClass: 0xfe,
              interfaceSubclass: 0x01,
              interfaceName: '@Internal Flash  /0x08000000/16*128Kg',
              endpoints: [],
              extraData: new DataView(descriptor.buffer),
            },
          ],
          claimed: false,
        },
      ],
    },
    async open() {
      this.opened = true;
      events.push('open');
    },
    async close() {
      events.push('close');
    },
    async selectConfiguration() {},
    async claimInterface() {},
    async releaseInterface() {},
    async selectAlternateInterface() {},
    async reset() {},
    async controlTransferOut(
      setup: { request: number },
      data?: BufferSource,
    ): Promise<{ bytesWritten: number; status: 'ok' }> {
      const bytes = data ? toBytes(data) : [];
      if (setup.request === 0x06) {
        events.push('abort');
        pendingStates = [2];
      } else if (bytes[0] === 0x41) {
        events.push('erase');
        pendingStates = [3, 4, 5];
      } else if (bytes[0] === 0x21) {
        events.push('setAddress');
        pendingStates = [3, 4, 5];
      } else if (bytes.length === 0) {
        events.push('manifest');
        pendingStates = [6, 7];
      } else {
        events.push('write');
        pendingStates = [3, 4, 5];
      }
      return { bytesWritten: bytes.length, status: 'ok' };
    },
    async controlTransferIn(): Promise<{ data: DataView; status: 'ok' }> {
      const state = pendingStates.length ? pendingStates.shift()! : 5;
      const buf = new Uint8Array(6);
      buf[4] = state;
      return { data: new DataView(buf.buffer), status: 'ok' };
    },
  };
  return fake as unknown as USBDevice;
}

function toBytes(data: BufferSource): number[] {
  if (ArrayBuffer.isView(data)) {
    return Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return Array.from(new Uint8Array(data));
}
