import type { USBAlternateInterface, USBDevice } from './webUsb';
import { debugLog } from '../utils/debug';

/** STMicroelectronics USB vendor id. */
export const DFU_VENDOR_ID = 0x0483;
/** STM32H7 ROM bootloader DFU product id ("DFU in FS Mode"). */
export const DFU_PRODUCT_ID = 0xdf11;

/** Start of the STM32H7 internal flash; the pfm3 bootloader lives here. */
export const DFU_FLASH_START = 0x0800_0000;

const DFU_DNLOAD = 0x01;
const DFU_GETSTATUS = 0x03;
const DFU_CLRSTATUS = 0x04;
const DFU_ABORT = 0x06;

const DFUSE_SET_ADDRESS = 0x21;
const DFUSE_ERASE_SECTOR = 0x41;

const DFU_STATUS_OK = 0x00;

/** DfuSe block number used for data writes (`SET_ADDRESS` is sent first). */
const DFUSE_DATA_BLOCK = 2;
/** Block number that carries a DfuSe command / triggers manifestation. */
const DFUSE_COMMAND_BLOCK = 0;

const DEFAULT_TRANSFER_SIZE = 1024;
/** Match the WebDFU reference tool: never exceed a 1024-byte data block. */
const MAX_TRANSFER_SIZE = 1024;
const DEFAULT_SECTOR_SIZE = 128 * 1024;
const POLL_TIMEOUT_MS = 10_000;
/** A single USB control request must answer within this window. */
const CONTROL_TIMEOUT_MS = 5_000;
/** Upper bound for a single `bwPollTimeout` wait. */
const MAX_POLL_SLEEP_MS = 50;

/** DFU device states, from the DFU 1.1 spec. */
const DfuState = {
  appIDLE: 0,
  appDETACH: 1,
  dfuIDLE: 2,
  dfuDNLOAD_SYNC: 3,
  dfuDNBUSY: 4,
  dfuDNLOAD_IDLE: 5,
  dfuMANIFEST_SYNC: 6,
  dfuMANIFEST: 7,
  dfuMANIFEST_WAIT_RESET: 8,
  dfuUPLOAD_IDLE: 9,
  dfuERROR: 10,
} as const;

type DfuStateValue = (typeof DfuState)[keyof typeof DfuState];

export interface DfuStatus {
  status: number;
  pollTimeout: number;
  state: DfuStateValue;
}

/** Human-readable DFU status code (DFU 1.1 §6.1.2). */
const DFU_STATUS_NAMES: Record<number, string> = {
  0x00: 'OK',
  0x01: 'errTARGET',
  0x02: 'errFILE',
  0x03: 'errWRITE',
  0x04: 'errERASE',
  0x05: 'errCHECK_ERASED',
  0x06: 'errPROG',
  0x07: 'errVERIFY',
  0x08: 'errADDRESS',
  0x09: 'errNOTDONE',
  0x0a: 'errFIRMWARE',
  0x0b: 'errVENDOR',
  0x0c: 'errUSBR',
  0x0d: 'errPOR',
  0x0e: 'errUNKNOWN',
  0x0f: 'errSTALLEDPKT',
};

/** Human-readable DFU state (DFU 1.1 §6.1.2). */
const DFU_STATE_NAMES: Record<number, string> = {
  0: 'appIDLE',
  1: 'appDETACH',
  2: 'dfuIDLE',
  3: 'dfuDNLOAD-SYNC',
  4: 'dfuDNBUSY',
  5: 'dfuDNLOAD-IDLE',
  6: 'dfuMANIFEST-SYNC',
  7: 'dfuMANIFEST',
  8: 'dfuMANIFEST-WAIT-RESET',
  9: 'dfuUPLOAD-IDLE',
  10: 'dfuERROR',
};

/** Format a DFU status for error messages. */
export function describeDfuStatus(status: DfuStatus): string {
  const name = DFU_STATUS_NAMES[status.status] ?? `status ${status.status}`;
  const state = DFU_STATE_NAMES[status.state] ?? `state ${status.state}`;
  return `${name} (state ${state})`;
}

export interface DfuMemorySegment {
  start: number;
  end: number;
  sectorSize: number;
  erasable: boolean;
}

export interface DfuMemoryInfo {
  name: string;
  segments: DfuMemorySegment[];
}

export interface DfuTransferProgress {
  (written: number, total: number): void;
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.usb;
}

/** Ask the browser for the PreenFM3 in DFU mode. Must run from a user gesture. */
export async function requestDfuDevice(): Promise<USBDevice> {
  const usb = navigator.usb;
  if (!usb) throw new Error('WebUSB is not available in this browser.');
  const device = await usb.requestDevice({
    filters: [{ vendorId: DFU_VENDOR_ID, productId: DFU_PRODUCT_ID }],
  });
  return device;
}

/**
 * Parse a DfuSe memory descriptor such as
 * `@Internal Flash  /0x08000000/16*128Kg`.
 */
export function parseMemoryDescriptor(desc: string): DfuMemoryInfo | null {
  if (!desc.startsWith('@')) return null;
  const nameEnd = desc.indexOf('/');
  if (nameEnd === -1) return null;
  const name = desc.slice(1, nameEnd).trim();

  const multipliers: Record<string, number> = { ' ': 1, B: 1, K: 1024, M: 1024 * 1024 };
  const segmentBlock =
    /\/\s*(0x[0-9a-fA-F]{1,8})\s*\/((?:\s*[0-9]+\s*\*\s*[0-9]+\s?[ BKM]\s*[a-g]\s*,?)+)/;
  const match = segmentBlock.exec(desc.slice(nameEnd));
  if (!match) return null;

  const segments: DfuMemorySegment[] = [];
  let address = parseInt(match[1], 16);
  const itemRe = /([0-9]+)\s*\*\s*([0-9]+)\s?([ BKM])\s*([a-g])\s*,?/g;
  let item: RegExpExecArray | null;
  while ((item = itemRe.exec(match[2])) !== null) {
    const count = parseInt(item[1], 10);
    const sectorSize = parseInt(item[2], 10) * multipliers[item[3]];
    const properties = item[4].charCodeAt(0) - 'a'.charCodeAt(0) + 1;
    segments.push({
      start: address,
      end: address + sectorSize * count,
      sectorSize,
      erasable: (properties & 0x2) !== 0,
    });
    address += sectorSize * count;
  }
  return segments.length ? { name, segments } : null;
}

/** Locate the DFU functional descriptor (bDescriptorType 0x21) in `extraData`. */
export function parseTransferSize(extraData: DataView | undefined): number | null {
  if (!extraData) return null;
  let offset = 0;
  while (offset + 2 <= extraData.byteLength) {
    const length = extraData.getUint8(offset);
    const type = extraData.getUint8(offset + 1);
    if (length === 0) break;
    // DFU functional descriptor: bLength, bDescriptorType, bmAttributes,
    // wDetachTimeOut (2), wTransferSize (2), bcdDFUVersion (2).
    if (type === 0x21 && length >= 7 && offset + 7 <= extraData.byteLength) {
      const size = extraData.getUint16(offset + 5, true);
      return size > 0 ? size : null;
    }
    offset += length;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Find the DfuSe "Internal Flash" alternate setting on a DFU device. */
function pickAlternate(device: USBDevice): {
  interfaceNumber: number;
  alternate: USBAlternateInterface;
} {
  const configuration = device.configuration;
  if (!configuration) throw new Error('DFU device has no configuration.');
  for (const intf of configuration.interfaces) {
    for (const alt of intf.alternates) {
      const name = alt.interfaceName ?? '';
      if (name.startsWith('@') && /Internal Flash/i.test(name)) {
        return { interfaceNumber: intf.interfaceNumber, alternate: alt };
      }
    }
  }
  // Fall back to the first DFU-capable alternate setting.
  for (const intf of configuration.interfaces) {
    for (const alt of intf.alternates) {
      if (alt.interfaceClass === 0xfe && alt.interfaceSubclass === 0x01) {
        return { interfaceNumber: intf.interfaceNumber, alternate: alt };
      }
    }
  }
  throw new Error('No DFU alternate setting found on this device.');
}

/**
 * Minimal DfuSe client: enough to erase and write the STM32H7 internal flash.
 * Used to replace the pfm3 bootloader (`0x08000000`) through the ROM DFU.
 */
export class DfuSeDevice {
  private readonly device: USBDevice;
  private interfaceNumber = 0;
  private transferSize = DEFAULT_TRANSFER_SIZE;
  private memory: DfuMemoryInfo | null = null;
  private sectorSize = DEFAULT_SECTOR_SIZE;

  constructor(device: USBDevice) {
    this.device = device;
  }

  get isOpen(): boolean {
    return this.device.opened;
  }

  /** Memory map advertised by the device (used for the erase range). */
  get memoryInfo(): DfuMemoryInfo | null {
    return this.memory;
  }

  async open(): Promise<void> {
    await this.device.open();
    const configuration = this.device.configuration;
    if (!configuration) throw new Error('DFU device has no configuration.');

    const { interfaceNumber, alternate } = pickAlternate(this.device);
    // WebUSB requires the interface to be claimed before selecting an alternate.
    if (!this.device.configuration?.interfaces[interfaceNumber].claimed) {
      await this.device.claimInterface(interfaceNumber);
    }
    const active = this.device.configuration?.interfaces[interfaceNumber].alternate
      ?.alternateSetting;
    if (active !== alternate.alternateSetting) {
      await this.device.selectAlternateInterface(interfaceNumber, alternate.alternateSetting);
    }
    this.interfaceNumber = interfaceNumber;
    const advertised = parseTransferSize(alternate.extraData);
    // Cap the block size the way the WebDFU reference tool does (1024 B): an
    // oversized block makes the STM32 stall the data stage, which looks like a
    // hang at 0 %.
    this.transferSize = Math.min(
      Math.max(advertised ?? DEFAULT_TRANSFER_SIZE, 64),
      MAX_TRANSFER_SIZE,
    );
    this.memory = alternate.interfaceName
      ? parseMemoryDescriptor(alternate.interfaceName)
      : null;
    const segment = this.memory?.segments.find(
      (s) => s.start <= DFU_FLASH_START && DFU_FLASH_START < s.end,
    );
    if (segment) this.sectorSize = segment.sectorSize;
    debugLog(
      `DFU: opened interface ${interfaceNumber}, transfer ${this.transferSize} B, ` +
        `sector ${this.sectorSize} B, memory ${this.memory?.name ?? 'unknown'}`,
    );
    await this.resetToIdle();
  }

  /** Return the device to dfuIDLE, as dfu-util does before a download. */
  private async resetToIdle(): Promise<void> {
    try {
      let status = await this.getStatus();
      if (status.state === DfuState.dfuERROR) {
        await this.clearStatus().catch(() => undefined);
        status = await this.getStatus();
      }
      if (status.state !== DfuState.dfuIDLE && status.state !== DfuState.appIDLE) {
        await this.abortToIdle();
      }
    } catch (e) {
      debugLog('DFU: reset to idle failed', e);
    }
  }

  async close(): Promise<void> {
    try {
      await this.device.close();
    } catch {
      /* already gone (device rebooted) */
    }
  }

  /** A control transfer that never settles must not freeze the UI. */
  private async withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error(`DFU ${label} timed out (no answer from the device).`)),
            CONTROL_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  private async controlOut(request: number, value: number, data?: BufferSource) {
    const result = await this.withTimeout(
      this.device.controlTransferOut(
        {
          requestType: 'class',
          recipient: 'interface',
          request,
          value,
          index: this.interfaceNumber,
        },
        data,
      ),
      `request 0x${request.toString(16)} (block ${value})`,
    );
    if (result.status === 'stall') {
      await this.clearStatus().catch(() => undefined);
      throw new Error(
        `DFU request 0x${request.toString(16)} was stalled by the device ` +
          `(block ${value}, ${result.bytesWritten} bytes accepted).`,
      );
    }
    return result;
  }

  private async controlIn(request: number, length: number) {
    const result = await this.withTimeout(
      this.device.controlTransferIn(
        {
          requestType: 'class',
          recipient: 'interface',
          request,
          value: 0,
          index: this.interfaceNumber,
        },
        length,
      ),
      `request 0x${request.toString(16)}`,
    );
    if (result.status === 'stall') {
      throw new Error(`DFU request 0x${request.toString(16)} was stalled by the device.`);
    }
    return result;
  }

  private async getStatus(): Promise<DfuStatus> {
    const result = await this.controlIn(DFU_GETSTATUS, 6);
    const view = result.data;
    if (!view || view.byteLength < 6) throw new Error('DFU GETSTATUS returned no data.');
    return {
      status: view.getUint8(0),
      pollTimeout: view.getUint8(1) | (view.getUint8(2) << 8) | (view.getUint8(3) << 16),
      state: view.getUint8(4) as DfuStateValue,
    };
  }

  /**
   * Poll GETSTATUS until `done` matches. A DNLOAD first moves the device to
   * dfuDNLOAD_SYNC, then dfuDNBUSY, then dfuDNLOAD_IDLE; the transfer is only
   * finished in the last state, so polling must not stop at the first
   * non-busy status.
   */
  private async pollStatus(done: (status: DfuStatus) => boolean): Promise<DfuStatus> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    for (;;) {
      const status = await this.getStatus();
      if (done(status) || status.state === DfuState.dfuERROR) return status;
      if (Date.now() > deadline) {
        throw new Error(
          `DFU device stayed in ${DFU_STATE_NAMES[status.state] ?? status.state} for too long.`,
        );
      }
      await sleep(Math.min(Math.max(status.pollTimeout, 1), MAX_POLL_SLEEP_MS));
    }
  }

  private async clearStatus(): Promise<void> {
    await this.controlOut(DFU_CLRSTATUS, 0);
  }

  private async abortToIdle(): Promise<void> {
    // Aborting while already idle stalls the control endpoint on some STM32
    // bootloaders, so check first.
    const before = await this.getStatus().catch(() => null);
    if (before && (before.state === DfuState.dfuIDLE || before.state === DfuState.appIDLE)) {
      return;
    }
    await this.controlOut(DFU_ABORT, 0);
    await this
      .pollStatus((s) => s.state === DfuState.dfuIDLE || s.state === DfuState.appIDLE)
      .catch(() => undefined);
  }

  private failStatus(context: string, status: DfuStatus): never {
    void this.clearStatus().catch(() => undefined);
    throw new Error(
      `${context}: ${describeDfuStatus(status)}`,
    );
  }

  /** Send a DfuSe special command (SET_ADDRESS / ERASE_SECTOR). */
  private async dfuseCommand(command: number, address: number): Promise<void> {
    const payload = new Uint8Array(5);
    payload[0] = command;
    new DataView(payload.buffer).setUint32(1, address >>> 0, true);
    debugLog(
      `DFU: command 0x${command.toString(16)} @ 0x${(address >>> 0).toString(16)}`,
    );
    await this.controlOut(DFU_DNLOAD, DFUSE_COMMAND_BLOCK, payload);
    const status = await this.pollStatus(
      (s) =>
        s.state === DfuState.dfuIDLE ||
        s.state === DfuState.dfuDNLOAD_IDLE ||
        s.state === DfuState.dfuMANIFEST,
    );
    if (status.status !== DFU_STATUS_OK) {
      this.failStatus(`DFU command 0x${command.toString(16)} failed`, status);
    }
    // Deliberately no DFU_ABORT here: aborting between SET_ADDRESS and the data
    // block can drop the address pointer on some STM32 bootloaders.
  }

  private sectorStart(address: number): number {
    const segment = this.memory?.segments.find(
      (s) => s.start <= address && address < s.end,
    );
    if (!segment) return Math.floor(address / this.sectorSize) * this.sectorSize;
    const index = Math.floor((address - segment.start) / segment.sectorSize);
    return segment.start + index * segment.sectorSize;
  }

  /** Erase every flash sector that overlaps `[address, address + length)`. */
  async erase(address: number, length: number, onProgress?: DfuTransferProgress): Promise<void> {
    const end = address + length;
    let sector = this.sectorStart(address);
    const total = Math.max(this.sectorStart(end - 1) + this.sectorSize - sector, 0);
    let erased = 0;
    while (sector < end) {
      await this.dfuseCommand(DFUSE_ERASE_SECTOR, sector);
      sector += this.sectorSize;
      erased = Math.min(erased + this.sectorSize, total);
      onProgress?.(erased, total);
    }
  }

  /** Write one DfuSe block: SET_ADDRESS, then a DNLOAD with block number 2. */
  private async writeBlock(chunk: Uint8Array, address: number): Promise<void> {
    await this.dfuseCommand(DFUSE_SET_ADDRESS, address);
    const result = await this.controlOut(DFU_DNLOAD, DFUSE_DATA_BLOCK, chunk);
    if (result.status !== 'ok' || result.bytesWritten !== chunk.length) {
      throw new Error(
        `DFU write failed at 0x${address.toString(16)} ` +
          `(${result.bytesWritten}/${chunk.length} bytes).`,
      );
    }
    const status = await this.pollStatus(
      (s) =>
        s.state === DfuState.dfuDNLOAD_IDLE ||
        s.state === DfuState.dfuIDLE ||
        s.state === DfuState.dfuMANIFEST,
    );
    if (status.status !== DFU_STATUS_OK) {
      this.failStatus(`DFU write failed at 0x${address.toString(16)}`, status);
    }
  }

  /** Write `data` starting at `address` (must be erased first). */
  async write(
    data: Uint8Array,
    address: number,
    onProgress?: DfuTransferProgress,
  ): Promise<void> {
    const total = data.length;
    let written = 0;
    debugLog(`DFU: writing ${total} bytes @ 0x${address.toString(16)}`);
    // Make sure the device is idle before the first block: an aborted or failed
    // previous attempt can leave it in dfuERROR.
    await this.resetToIdle();
    while (written < total) {
      const chunkSize = Math.min(this.transferSize, total - written);
      const chunk = data.subarray(written, written + chunkSize);
      try {
        await this.writeBlock(chunk, address + written);
      } catch (e) {
        // A stalled or timed-out request can leave the control endpoint halted;
        // recover once and retry the same block.
        debugLog('DFU: block failed, retrying once', e);
        await this.resetToIdle();
        await this.writeBlock(chunk, address + written);
      }
      written += chunkSize;
      onProgress?.(written, total);
    }
    debugLog(`DFU: wrote ${written} bytes`);
  }

  /**
   * Leave DFU like `dfu-util --dfuse-leave`: a zero-size DNLOAD with block 2
   * triggers manifestation and the device reboots into the new bootloader.
   * Losing the bus during manifestation is the success path, so failures are
   * swallowed — the image is already written and a power-cycle runs it.
   */
  async leave(): Promise<void> {
    try {
      await this.controlOut(DFU_DNLOAD, DFUSE_DATA_BLOCK, new Uint8Array(0));
      await this.pollStatus(
        (s) =>
          s.state === DfuState.dfuMANIFEST ||
          s.state === DfuState.dfuMANIFEST_WAIT_RESET ||
          s.state === DfuState.dfuIDLE,
      );
    } catch {
      /* device rebooted before answering */
    }
  }
}
