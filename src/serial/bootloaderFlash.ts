import { DFU_FLASH_START, DfuSeDevice, requestDfuDevice } from './dfuse';
import type { USBDevice } from './webUsb';

/** The bootloader must fit the first flash sector (128 KB). */
export const MAX_BOOTLOADER_BYTES = 128 * 1024;

/** Where the STM32H7 ROM DFU writes the pfm3 bootloader. */
export const BOOTLOADER_ADDRESS = DFU_FLASH_START;

export type BootloaderFlashStep = 'connect' | 'erase' | 'write' | 'restart';

export interface BootloaderFlashHooks {
  /** Already-selected DFU device (picked in a previous user gesture). */
  device?: USBDevice;
  /** Defaults to {@link requestDfuDevice}; injectable for tests. */
  requestDevice?: () => Promise<USBDevice>;
  onStep?: (step: BootloaderFlashStep) => void;
  onProgress?: (loaded: number, total: number) => void;
}

/**
 * Validate a chosen bootloader file. Returns an error message, or `null` when
 * the file is acceptable. The file must be a `.bin` strictly smaller than
 * 128 KB.
 */
export function validateBootloaderFile(name: string, size: number): string | null {
  if (/\.dfu$/i.test(name)) {
    return (
      'A .dfu file is a combined bootloader + firmware image. ' +
      'Choose the raw p3_boot_*.bin file instead.'
    );
  }
  if (!/\.bin$/i.test(name)) {
    return 'Please choose a .bin bootloader file.';
  }
  if (size >= MAX_BOOTLOADER_BYTES) {
    return `Bootloader is too large (${Math.round(size / 1024)} KB). Maximum is 128 KB.`;
  }
  if (size === 0) {
    return 'That file is empty.';
  }
  return null;
}

/**
 * Replace the pfm3 bootloader through the STM32 ROM DFU.
 *
 * Steps: request the DFU device (WebUSB, must be a user gesture), erase the
 * sectors covering the image, write it at {@link BOOTLOADER_ADDRESS}, then ask
 * the device to reboot. The firmware region (`0x08020000`) is left untouched.
 */
export async function flashBootloader(
  bin: Uint8Array,
  hooks: BootloaderFlashHooks = {},
): Promise<void> {
  const { device: preselected, requestDevice = requestDfuDevice, onStep, onProgress } = hooks;

  let device = preselected;
  if (!device) {
    onStep?.('connect');
    device = await requestDevice();
  }
  const dfu = new DfuSeDevice(device);

  try {
    await dfu.open();

    onStep?.('erase');
    await dfu.erase(BOOTLOADER_ADDRESS, bin.length, onProgress);

    onStep?.('write');
    await dfu.write(bin, BOOTLOADER_ADDRESS, onProgress);

    onStep?.('restart');
    await dfu.leave();
  } finally {
    await dfu.close();
  }
}

/** Turn a WebUSB / DFU failure into a readable hint. */
export function describeBootloaderFlashError(error: unknown): string {
  const err = error as Error & { name?: string };
  if (!err) return 'Unknown error.';
  if (err.name === 'NotFoundError') {
    return 'No DFU device selected. Put the PreenFM3 in DFU mode, then try again.';
  }
  if (err.name === 'SecurityError') {
    return 'WebUSB access denied. Check the browser permission and, on Linux, the udev rule for 0483:df11.';
  }
  if (err.name === 'NetworkError' || err.name === 'InvalidStateError') {
    return 'Lost the DFU device. Reconnect it and start again.';
  }
  return err.message || 'Bootloader flash failed.';
}
