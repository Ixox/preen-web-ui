import { describe, expect, it, beforeEach } from 'vitest';
import { Preenfm3Serial, TransferCancelledError } from '../Preenfm3Serial';

const enc = new TextEncoder();
const dec = new TextDecoder();

class FakeTransferPort {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  private pending: number[] = [];
  private binaryRemaining = 0;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  cancelBytes = 0;
  pushBytesReceived = 0;
  slowPush = false;
  /** Hold the pull/dump body until a cancel byte arrives. */
  holdBody = false;
  private body: Uint8Array = new Uint8Array(0);
  private holdKind: 'pull' | 'dump' | null = null;

  constructor() {
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctrl = c;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: async (chunk) => {
        this.onWrite(chunk);
        if (this.slowPush) await new Promise((r) => setTimeout(r, 2));
      },
    });
  }

  private push(s: string): void {
    this.ctrl.enqueue(enc.encode(s));
  }

  private onWrite(chunk: Uint8Array): void {
    for (const byte of chunk) this.pending.push(byte);

    // In-band cancel byte (0x18) while a device-to-host stream is held.
    const cancelIndex = this.pending.indexOf(0x18);
    if (cancelIndex !== -1 && this.holdKind) {
      this.cancelBytes += 1;
      this.pending.splice(0, cancelIndex + 1);
      this.holdKind = null;
      this.push('ERR cancelled\n');
      return;
    }

    if (this.binaryRemaining > 0) {
      const take = Math.min(this.binaryRemaining, this.pending.length);
      this.pushBytesReceived += take;
      this.pending.splice(0, take);
      this.binaryRemaining -= take;
      if (this.pushTimer) clearTimeout(this.pushTimer);
      if (this.binaryRemaining === 0) {
        this.push('OK\n');
      } else {
        // Host-to-device cancel: firmware times out after ~1 s of silence.
        this.pushTimer = setTimeout(() => this.push('ERR cancelled\n'), 60);
      }
      return;
    }

    const text = dec.decode(new Uint8Array(this.pending));
    const nl = text.indexOf('\n');
    if (nl === -1) return;
    const line = text.slice(0, nl);
    this.pending = this.pending.slice(nl + 1);

    if (line === 'status') this.push('firmware 3.0\nOK\n');
    else if (line === 'stats') this.push('cpu 12\nOK\n');
    else if (line === 'pc' || line === 'ps') this.push('ERR busy\n');
    else if (line === 'dump 10') this.push('D 10 0 text\nOK\n');
    else if (line === 'firmware dump') this.replyDump();
    else if (line.startsWith('pull ')) this.replyPull();
    else if (line.startsWith('push ')) {
      const parts = line.split(/\s+/);
      this.binaryRemaining = Number(parts[parts.length - 1]);
      this.push(`PUSH ${this.binaryRemaining}\n`);
    }
  }

  private replyDump(): void {
    this.body = Uint8Array.from({ length: 40 }, (_, i) => i & 0xff);
    this.push(`FW ${this.body.length} v1.2\n`);
    if (this.holdBody) {
      this.holdKind = 'dump';
      this.ctrl.enqueue(this.body.slice(0, 10));
      return;
    }
    this.ctrl.enqueue(this.body.slice());
    this.push('C 1A2B3C4D\n');
    this.push('OK\n');
  }

  private replyPull(): void {
    this.body = Uint8Array.from({ length: 40 }, (_, i) => (i * 3) & 0xff);
    this.push(`PULL ${this.body.length}\n`);
    if (this.holdBody) {
      this.holdKind = 'pull';
      this.ctrl.enqueue(this.body.slice(0, 10));
      return;
    }
    this.ctrl.enqueue(this.body.slice());
    this.push('OK\n');
  }

  open(): Promise<void> {
    return Promise.resolve();
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  setSignals(): Promise<void> {
    return Promise.resolve();
  }
  getInfo() {
    return { usbVendorId: 0x0483, usbProductId: 0x5723 };
  }
}

function installSerial(port: FakeTransferPort): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      serial: {
        requestPort: async () => port,
        getPorts: async () => [port],
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { isSecureContext: true },
  });
}

const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));

describe('Preenfm3Serial firmware dump', () => {
  let port: FakeTransferPort;
  beforeEach(() => {
    port = new FakeTransferPort();
    installSerial(port);
  });

  it('reads header, body, CRC and trailer', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const events: [number, number][] = [];
    const dump = await client.dumpFirmware((loaded, total) => events.push([loaded, total]));

    expect(dump.version).toBe('v1.2');
    expect(dump.crc).toBe('1A2B3C4D');
    expect(dump.bytes).toHaveLength(40);
    expect(Array.from(dump.bytes)).toEqual(Array.from({ length: 40 }, (_, i) => i & 0xff));
    expect(events[0]).toEqual([0, 40]);
    expect(events[events.length - 1]).toEqual([40, 40]);
    await client.disconnect();
  });

  it('cancels with a single 0x18 byte and rejects with TransferCancelledError', async () => {
    port.holdBody = true;
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const pending = client.dumpFirmware();
    await tick(30);
    expect(client.requestCancel()).toBe(true);

    await expect(pending).rejects.toBeInstanceOf(TransferCancelledError);
    expect(port.cancelBytes).toBe(1);
    await client.disconnect();
  });
});

describe('Preenfm3Serial pullFile cancellation', () => {
  let port: FakeTransferPort;
  beforeEach(() => {
    port = new FakeTransferPort();
    installSerial(port);
  });

  it('cancels an in-flight pull', async () => {
    port.holdBody = true;
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const pending = client.pullFile('0:/samples/KICK.wav');
    await tick(30);
    expect(client.requestCancel()).toBe(true);

    await expect(pending).rejects.toBeInstanceOf(TransferCancelledError);
    expect(port.cancelBytes).toBe(1);
    await client.disconnect();
  });

  it('requestCancel returns false when nothing is in flight', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    expect(client.requestCancel()).toBe(false);
    await client.disconnect();
  });
});

describe('Preenfm3Serial pushFile cancellation', () => {
  let port: FakeTransferPort;
  beforeEach(() => {
    port = new FakeTransferPort();
    installSerial(port);
  });

  it('stops sending and surfaces ERR cancelled', async () => {
    port.slowPush = true;
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const body = new Uint8Array(256 * 1024).fill(0x55);
    const pending = client.pushFile('0:/samples/BIG.wav', body);
    await tick(20);
    expect(client.requestCancel()).toBe(true);

    await expect(pending).rejects.toBeInstanceOf(TransferCancelledError);
    expect(port.pushBytesReceived).toBeLessThan(body.length);
    await client.disconnect();
  });
});
