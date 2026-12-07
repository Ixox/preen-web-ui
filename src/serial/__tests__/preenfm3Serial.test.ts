import { describe, expect, it, beforeEach } from 'vitest';
import { getPreenfm3Serial, Preenfm3Serial } from '../Preenfm3Serial';

const enc = new TextEncoder();
const dec = new TextDecoder();

class FakePort {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;

  constructor() {
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctrl = c;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => this.onWrite(dec.decode(chunk).trim()),
    });
  }

  onWrite(cmd: string): void {
    if (cmd === 'status') this.push('firmware 3.0\nOK\n');
    else if (cmd === 'stats') this.push('cpu 12\nOK\n');
    else if (cmd === 'pc' || cmd === 'ps') this.push('ERR busy\n');
    else if (cmd.startsWith('dump')) this.push('D 10 1 text\nT 1 PFM3 Foo\nOK\n');
  }

  push(s: string): void {
    this.ctrl.enqueue(enc.encode(s));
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

function installSerial(port: FakePort): void {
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

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('Preenfm3Serial', () => {
  beforeEach(() => installSerial(new FakePort()));

  it('connects and runs t/u/d without closing', async () => {
    const client = new Preenfm3Serial();
    const logs: string[] = [];
    client.on('log', (e) => logs.push(`${e.level}:${e.text}`));
    await client.connect(true);
    await tick();
    expect(logs.some((l) => l.includes('closed'))).toBe(false);
    expect(logs.some((l) => l.includes('failed'))).toBe(false);
    expect(client.isConnected).toBe(true);
    await client.disconnect();
  });

  it('stays connected when a consumer unmounts (unsubscribe only)', async () => {
    const client = new Preenfm3Serial();
    let off = client.on('log', () => undefined);
    await client.connect(true);
    await tick();

    // Simulate a React remount: unsubscribe, then resubscribe (no dispose).
    off();
    off = client.on('log', () => undefined);

    expect(client.isConnected).toBe(true);
    const snap = client.getSnapshot();
    expect(snap.connected).toBe(true);
    expect(snap.log.some((e) => e.text.startsWith('Connected'))).toBe(true);

    // A command issued after the remount must still succeed.
    const logs: string[] = [];
    client.on('log', (e) => logs.push(`${e.level}:${e.text}`));
    await client.runTextCommand('status', false);
    expect(logs.some((l) => l.includes('closed'))).toBe(false);
    expect(logs.some((l) => l.includes('failed'))).toBe(false);

    off();
    await client.disconnect();
  });

  it('getPreenfm3Serial returns a stable singleton', () => {
    expect(getPreenfm3Serial()).toBe(getPreenfm3Serial());
  });
});
