import { describe, expect, it, vi } from 'vitest';
import {
  FIRMWARE_BIN_PATH,
  FIRMWARE_CRC_PATH,
  startFirmwareFlash,
  uploadFirmware,
  type FirmwareFlashClient,
} from '../firmwareFlash';
import { crc32Hex } from '../../utils/crc32';

function fakeClient(overrides: Partial<FirmwareFlashClient> = {}) {
  return {
    pushFile: vi.fn(async () => undefined),
    runTextCommand: vi.fn(async () => undefined),
    ...overrides,
  } satisfies FirmwareFlashClient;
}

const enc = new TextEncoder();

describe('uploadFirmware', () => {
  it('uploads BIN then CRC, without flashing', async () => {
    const client = fakeClient();
    const bin = Uint8Array.from({ length: 100 }, (_, i) => i & 0xff);
    const steps: string[] = [];

    await uploadFirmware(client, bin, (s) => steps.push(s));

    expect(client.pushFile).toHaveBeenNthCalledWith(1, FIRMWARE_BIN_PATH, bin);
    const crcBytes = (client.pushFile as ReturnType<typeof vi.fn>).mock.calls[1][1] as Uint8Array;
    expect((client.pushFile as ReturnType<typeof vi.fn>).mock.calls[1][0]).toBe(FIRMWARE_CRC_PATH);
    expect(new TextDecoder().decode(crcBytes)).toBe(crc32Hex(bin));
    expect(client.runTextCommand).not.toHaveBeenCalled();
    expect(steps).toEqual(['crc', 'bin', 'crcFile']);
  });

  it('produces an 8-hex-digit CRC sidecar', async () => {
    const client = fakeClient();
    await uploadFirmware(client, enc.encode('123456789'));
    const crcBytes = (client.pushFile as ReturnType<typeof vi.fn>).mock.calls[1][1] as Uint8Array;
    expect(new TextDecoder().decode(crcBytes)).toBe('CBF43926');
  });

  it('propagates upload failures', async () => {
    const client = fakeClient({
      pushFile: vi.fn(async () => {
        throw new Error('write failed');
      }),
    });
    await expect(uploadFirmware(client, new Uint8Array(8))).rejects.toThrow(/write failed/);
  });
});

describe('startFirmwareFlash', () => {
  it('sends firmware flash', async () => {
    const client = fakeClient();
    const steps: string[] = [];
    await startFirmwareFlash(client, (s) => steps.push(s));
    expect(client.runTextCommand).toHaveBeenCalledWith('firmware flash', true);
    expect(steps).toEqual(['flash']);
  });

  it('swallows the post-flash disconnect', async () => {
    const client = fakeClient({
      runTextCommand: vi.fn(async () => {
        throw new Error('not connected');
      }),
    });
    await expect(startFirmwareFlash(client)).resolves.toBeUndefined();
  });
});
