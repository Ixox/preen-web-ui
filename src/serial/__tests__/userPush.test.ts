import { describe, expect, it } from 'vitest';
import { Preenfm3Serial } from '../Preenfm3Serial';

const enc = new TextEncoder();
const dec = new TextDecoder();

interface Received {
  body: Uint8Array | null;
  header: string | null;
}

class PushPort {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  received: Received = { body: null, header: null };
  wResponse = 'OK\n';
  wHeader: string | null = null;
  private awaitingBody = 0;
  private bodyChunks: Uint8Array[] = [];
  private kind = 'wave';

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

  private pushText(s: string): void {
    this.ctrl.enqueue(enc.encode(s));
  }

  private onWrite(chunk: Uint8Array): void {
    if (this.awaitingBody > 0) {
      this.bodyChunks.push(chunk.slice());
      const have = this.bodyChunks.reduce((a, b) => a + b.length, 0);
      if (have >= this.awaitingBody) {
        const body = new Uint8Array(have);
        let off = 0;
        for (const c of this.bodyChunks) {
          body.set(c, off);
          off += c.length;
        }
        this.received.body = body;
        this.awaitingBody = 0;
        this.bodyChunks = [];
        this.pushText('OK\n');
      }
      return;
    }

    const cmd = dec.decode(chunk).trim();
    if (cmd === 'status') {
      this.pushText('firmware 3.0\nOK\n');
    } else if (cmd === 'stats') {
      this.pushText('cpu 12\nOK\n');
    } else if (cmd === 'pc' || cmd === 'ps') {
      this.pushText('ERR busy\n');
    } else if (cmd === 'dump 10') {
      this.pushText('D 10 1 text\nT 1 PFM3 Foo\nOK\n');
    } else if (cmd.startsWith('push ')) {
      const parts = cmd.split(/\s+/);
      const target = Number(parts[1]);
      const bytes = Number(parts[2]);
      this.received.header = cmd;
      this.kind =
        (target >= 21 && target <= 26) || (target >= 41 && target <= 46)
          ? 'wave'
          : 'env';
      this.awaitingBody = bytes;
      this.pushText(`P ${target} ${bytes} ${this.kind}\n`);
    } else if (cmd.startsWith('write ')) {
      this.wHeader = cmd;
      this.pushText(this.wResponse);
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

function installSerial(port: PushPort): void {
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

const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

describe('Preenfm3Serial.pushUserTable', () => {
  it('sends the handshake then the raw body (wave)', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const samples = new Array(32).fill(0).map((_, i) => (i / 31) * 2 - 1);
    await client.pushUserTable(21, 'EQ', samples);

    expect(port.received.header).toBe('push 21 132');
    const body = port.received.body!;
    expect(body.length).toBe(132);
    // name padded with spaces
    expect(dec.decode(body.slice(0, 4))).toBe('EQ  ');
    const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
    expect(view.getFloat32(4, true)).toBeCloseTo(-1, 5);
    expect(view.getFloat32(4 + 31 * 4, true)).toBeCloseTo(1, 5);

    await client.disconnect();
  });

  it('sends an env push with 64 samples (260 bytes)', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const samples = new Array(64).fill(0.5);
    await client.pushUserTable(31, 'ENV1', samples);

    expect(port.received.header).toBe('push 31 260');
    expect(port.received.body!.length).toBe(260);
    expect(dec.decode(port.received.body!.slice(0, 4))).toBe('ENV1');

    await client.disconnect();
  });

  it('rejects invalid env sample counts before sending', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    await expect(client.pushUserTable(31, 'BAD', new Array(10).fill(0))).rejects.toThrow(
      'env table must have 64 samples',
    );
    expect(port.received.header).toBeNull();

    await client.disconnect();
  });

  it('pushes a built-in wave (target 41) with a power-of-two length', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const samples = new Array(8).fill(0).map((_, i) => Math.sin((i / 8) * Math.PI * 2));
    await client.pushUserTable(41, 'sin', samples);

    expect(port.received.header).toBe('push 41 36');
    expect(port.received.body!.length).toBe(36);
    expect(dec.decode(port.received.body!.slice(0, 4))).toBe('sin ');

    await client.disconnect();
  });

  it('rejects built-in wave lengths that are not a power of two', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    await expect(
      client.pushUserTable(41, 'bad', new Array(12).fill(0)),
    ).rejects.toThrow('power of two');
    expect(port.received.header).toBeNull();

    await client.disconnect();
  });

  it('rejects built-in wave lengths over the per-target maximum', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    // Target 44 max is 1024; 2048 is a power of two but out of range.
    await expect(
      client.pushUserTable(44, 'big', new Array(2048).fill(0)),
    ).rejects.toThrow('power of two');
    expect(port.received.header).toBeNull();

    await client.disconnect();
  });
});

describe('Preenfm3Serial.persistUserTable', () => {
  it('sends w <target> and resolves on OK', async () => {
    const port = new PushPort();
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    await client.persistUserTable(23);
    expect(port.wHeader).toBe('write 23');

    await client.disconnect();
  });

  it('rejects on ERR sd', async () => {
    const port = new PushPort();
    port.wResponse = 'ERR sd\n';
    installSerial(port);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    await expect(client.persistUserTable(31)).rejects.toThrow('ERR sd');
    expect(port.wHeader).toBe('write 31');

    await client.disconnect();
  });
});
