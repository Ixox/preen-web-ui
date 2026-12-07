import { describe, expect, it, beforeEach } from 'vitest';
import { Preenfm3Serial } from '../Preenfm3Serial';
import type { StateNotification } from '../preenfm3Parse';

const enc = new TextEncoder();
const dec = new TextDecoder();

class FakeConsolePort {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  private pending: number[] = [];
  /** Lines to emit while the next command is still in flight. */
  interleave: string[] = [];

  constructor() {
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctrl = c;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => this.onWrite(chunk),
    });
  }

  private push(s: string): void {
    this.ctrl.enqueue(enc.encode(s));
  }

  private onWrite(chunk: Uint8Array): void {
    for (const byte of chunk) this.pending.push(byte);
    const text = dec.decode(new Uint8Array(this.pending));
    const nl = text.indexOf('\n');
    if (nl === -1) return;
    const line = text.slice(0, nl);
    this.pending = this.pending.slice(nl + 1);

    if (line === 'status') {
      // A state notification arrives while the command is still pending.
      for (const extra of this.interleave) this.push(extra + '\n');
      this.push('firmware 3.0\nOK\n');
    } else if (line === 'pc' || line === 'ps') {
      this.push('ERR busy\n');
    } else if (line === 'dump 10') {
      this.push('T 1 PFM3 Lead\nOK\n');
    } else {
      this.push('OK\n');
    }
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

function installSerial(port: FakeConsolePort): void {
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

describe('Preenfm3Serial state notifications', () => {
  let port: FakeConsolePort;
  beforeEach(() => {
    port = new FakeConsolePort();
    installSerial(port);
  });

  it('emits N lines before a pending command consumes them', async () => {
    port.interleave = ['N load 1'];
    const client = new Preenfm3Serial();
    const seen: StateNotification[] = [];
    client.on('notification', (n) => seen.push(n));

    await client.connect(true);
    await tick();

    // The connect-time `status` is the pending command that the N line
    // interleaves with; the notification must still be dispatched.
    await client.runTextCommand('status', true);

    expect(seen).toContainEqual({ kind: 'load', timbre: 1 });
    // And it must not corrupt the command response.
    const status = client.getSnapshot().status;
    expect(status.map(([k]) => k)).not.toContain('N');
    expect(status.find(([k]) => k === 'firmware')?.[1]).toBe('3.0');
    await client.disconnect();
  });

  it('ignores malformed N lines', async () => {
    port.interleave = ['N bogus 1'];
    const client = new Preenfm3Serial();
    const seen: StateNotification[] = [];
    client.on('notification', (n) => seen.push(n));

    await client.connect(true);
    await tick();
    await client.runTextCommand('status', true);

    expect(seen).toHaveLength(0);
    await client.disconnect();
  });
});
