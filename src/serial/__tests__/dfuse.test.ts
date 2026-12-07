import { describe, expect, it } from 'vitest';
import {
  DfuSeDevice,
  parseMemoryDescriptor,
  parseTransferSize,
} from '../dfuse';
import type { USBDevice } from '../webUsb';

interface OutCall {
  request: number;
  value: number;
  bytes: number[];
}

/** Minimal fake USBDevice that records control transfers. */
class FakeUsbDevice {
  opened = false;
  readonly outCalls: OutCall[] = [];
  readonly inCalls: number[] = [];
  readonly alternateSelections: number[] = [];
  claimed: number | null = null;
  pendingStates: number[] = [];

  configuration = {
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
            extraData: functionalDescriptor(2048),
          },
        ],
        claimed: false,
      },
    ],
  };

  async open(): Promise<void> {
    this.opened = true;
  }

  async close(): Promise<void> {
    this.opened = false;
  }

  async selectConfiguration(): Promise<void> {}

  async claimInterface(interfaceNumber: number): Promise<void> {
    this.claimed = interfaceNumber;
    this.configuration.interfaces[0].claimed = true;
  }

  async releaseInterface(): Promise<void> {}

  async selectAlternateInterface(_n: number, alt: number): Promise<void> {
    this.alternateSelections.push(alt);
  }

  async controlTransferOut(
    setup: { request: number; value: number },
    data?: BufferSource,
  ): Promise<{ bytesWritten: number; status: 'ok' }> {
    const bytes = data ? toBytes(data) : [];
    this.outCalls.push({ request: setup.request, value: setup.value, bytes });
    // Model the DFU state machine: a DNLOAD goes SYNC -> BUSY -> IDLE, an
    // ABORT returns to dfuIDLE, an empty DNLOAD manifests.
    if (setup.request === 0x06) this.pendingStates = [2];
    else if (bytes.length === 0) this.pendingStates = [6, 7];
    else this.pendingStates = [3, 4, 5];
    return { bytesWritten: bytes.length, status: 'ok' };
  }

  async controlTransferIn(
    setup: { request: number },
  ): Promise<{ data: DataView; status: 'ok' }> {
    this.inCalls.push(setup.request);
    const state = this.pendingStates.length ? this.pendingStates.shift()! : 5;
    const buf = new Uint8Array(6);
    buf[0] = 0; // bStatus = OK
    buf[4] = state;
    return { data: new DataView(buf.buffer), status: 'ok' };
  }

  async reset(): Promise<void> {}

  asDevice(): USBDevice {
    return this as unknown as USBDevice;
  }
}

/** DFU functional descriptor with a given wTransferSize. */
function functionalDescriptor(transferSize: number): DataView {
  const bytes = new Uint8Array(9);
  bytes[0] = 9;
  bytes[1] = 0x21;
  bytes[2] = 0x0b; // bmAttributes
  new DataView(bytes.buffer).setUint16(5, transferSize, true);
  return new DataView(bytes.buffer);
}

async function openDevice(fake: FakeUsbDevice): Promise<DfuSeDevice> {
  const dfu = new DfuSeDevice(fake.asDevice());
  await dfu.open();
  return dfu;
}

describe('parseMemoryDescriptor', () => {
  it('parses the STM32H7 internal flash map', () => {
    const info = parseMemoryDescriptor('@Internal Flash  /0x08000000/16*128Kg');
    expect(info).not.toBeNull();
    expect(info!.segments).toHaveLength(1);
    expect(info!.segments[0]).toMatchObject({
      start: 0x0800_0000,
      end: 0x0800_0000 + 16 * 128 * 1024,
      sectorSize: 128 * 1024,
      erasable: true,
    });
  });

  it('rejects a non-DfuSe descriptor', () => {
    expect(parseMemoryDescriptor('Some device')).toBeNull();
  });
});

describe('parseTransferSize', () => {
  it('reads wTransferSize from the functional descriptor', () => {
    expect(parseTransferSize(functionalDescriptor(1024))).toBe(1024);
  });

  it('returns null without extra data', () => {
    expect(parseTransferSize(undefined)).toBeNull();
  });
});

describe('DfuSeDevice', () => {
  it('opens, claims and selects the internal flash alternate', async () => {
    const fake = new FakeUsbDevice();
    await openDevice(fake);
    expect(fake.opened).toBe(true);
    expect(fake.claimed).toBe(0);
    // Alternate 0 is already selected, so no redundant SET_INTERFACE.
    expect(fake.alternateSelections).toEqual([]);
  });

  it('erases one 128 KB sector for a small image', async () => {
    const fake = new FakeUsbDevice();
    const dfu = await openDevice(fake);
    fake.outCalls.length = 0;

    await dfu.erase(0x0800_0000, 50 * 1024);

    const commands = fake.outCalls.filter((c) => c.request === 0x01);
    expect(commands).toHaveLength(1);
    expect(commands[0].bytes[0]).toBe(0x41); // ERASE_SECTOR
    expect(le32(commands[0].bytes, 1)).toBe(0x0800_0000);
  });

  it('waits through dfuDNLOAD-SYNC and dfuDNBUSY before the next block', async () => {
    const fake = new FakeUsbDevice();
    const dfu = await openDevice(fake);
    fake.inCalls.length = 0;

    await dfu.write(new Uint8Array(1024), 0x0800_0000);

    // One GETSTATUS per state: SYNC, BUSY, IDLE (for SET_ADDRESS), then the
    // same for the data block, then IDLE after ABORT.
    expect(fake.inCalls.length).toBeGreaterThanOrEqual(6);
  });

  it('caps the block size at 1024 bytes like the WebDFU reference tool', async () => {
    const fake = new FakeUsbDevice();
    const dfu = await openDevice(fake);
    fake.outCalls.length = 0;

    const data = new Uint8Array(5000).fill(0xaa);
    await dfu.write(data, 0x0800_0000);

    const setAddress = fake.outCalls.filter((c) => c.bytes[0] === 0x21);
    const blocks = fake.outCalls.filter((c) => c.value === 2);

    expect(blocks).toHaveLength(5); // 1024 * 4 + 904
    expect(setAddress).toHaveLength(5);
    expect(le32(setAddress[0].bytes, 1)).toBe(0x0800_0000);
    expect(le32(setAddress[1].bytes, 1)).toBe(0x0800_0400);
    expect(le32(setAddress[4].bytes, 1)).toBe(0x0800_1000);
    expect(blocks.map((b) => b.bytes.length)).toEqual([1024, 1024, 1024, 1024, 904]);
  });

  it('reports write progress', async () => {
    const fake = new FakeUsbDevice();
    const dfu = await openDevice(fake);
    const seen: number[] = [];

    await dfu.write(new Uint8Array(4096), 0x0800_0000, (loaded) => seen.push(loaded));

    expect(seen).toEqual([1024, 2048, 3072, 4096]);
  });

  it('leaves DFU with a zero-size block 2 download', async () => {
    const fake = new FakeUsbDevice();
    const dfu = await openDevice(fake);
    fake.outCalls.length = 0;

    await dfu.leave();

    expect(fake.outCalls).toHaveLength(1);
    expect(fake.outCalls[0].request).toBe(0x01); // DFU_DNLOAD
    expect(fake.outCalls[0].value).toBe(2); // data block number
    expect(fake.outCalls[0].bytes).toEqual([]);
  });
});

function le32(bytes: number[], offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

function toBytes(data: BufferSource): number[] {
  if (ArrayBuffer.isView(data)) {
    return Array.from(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return Array.from(new Uint8Array(data));
}
