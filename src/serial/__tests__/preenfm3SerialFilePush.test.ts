import { describe, expect, it, beforeEach } from 'vitest';
import { Preenfm3Serial } from '../Preenfm3Serial';

const enc = new TextEncoder();
const dec = new TextDecoder();

class FakePushPort {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  received: number[] = [];
  pullBody: Uint8Array = new Uint8Array(0);
  missingFolder = false;
  deleted: string[] = [];
  private binaryRemaining = 0;
  private pending: number[] = [];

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

    if (this.binaryRemaining > 0) {
      const take = Math.min(this.binaryRemaining, this.pending.length);
      this.received.push(...this.pending.splice(0, take));
      this.binaryRemaining -= take;
      if (this.binaryRemaining === 0) this.push('OK\n');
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
    else if (line.startsWith('dump')) this.push('D 10 1 text\nT 1 PFM3 Foo\nOK\n');
    else if (line.startsWith('ls ')) {
      if (this.missingFolder) this.push('ERR opendir fr=3\n');
      else this.push('dir 0:/samples\nf KICK.wav 4\nf SNARE.wav 2\nd sub/\nOK\n');
    } else if (line.startsWith('del ')) {
      this.deleted.push(line.slice(4));
      this.push('OK\n');
    } else if (line.startsWith('mkdir ')) {
      this.missingFolder = false;
      this.push('OK\n');
    } else if (line.startsWith('pull ')) {
      this.push(`PULL ${this.pullBody.length}\n`);
      this.ctrl.enqueue(this.pullBody.slice());
      this.push('OK\n');
    } else if (line.startsWith('push ')) {
      const parts = line.split(/\s+/);
      const n = Number(parts[parts.length - 1]);
      this.binaryRemaining = n;
      this.push(`PUSH ${n}\n`);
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

function installSerial(port: FakePushPort): void {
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

describe('Preenfm3Serial pushFile', () => {
  let port: FakePushPort;
  beforeEach(() => {
    port = new FakePushPort();
    installSerial(port);
  });

  it('uploads the exact bytes to the requested path', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const body = Uint8Array.from({ length: 1000 }, (_, i) => i & 0xff);
    await client.pushFile('0:/samples/KICK.wav', body);

    expect(port.received).toHaveLength(body.length);
    expect(port.received).toEqual(Array.from(body));
    await client.disconnect();
  });

  it('reports upload progress', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const body = Uint8Array.from({ length: 10000 }, (_, i) => i & 0xff);
    const events: [number, number][] = [];
    await client.pushFile('0:/samples/KICK.wav', body, (loaded, total) =>
      events.push([loaded, total]),
    );

    expect(events[0]).toEqual([0, body.length]);
    expect(events[events.length - 1]).toEqual([body.length, body.length]);
    expect(events.every(([, total]) => total === body.length)).toBe(true);
    for (let i = 1; i < events.length; i++) {
      expect(events[i][0]).toBeGreaterThanOrEqual(events[i - 1][0]);
    }
    await client.disconnect();
  });

  it('rejects files over the 32 MB limit', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    await expect(
      client.pushFile('0:/samples/BIG.wav', new Uint8Array(32 * 1024 * 1024 + 1)),
    ).rejects.toThrow(/too big/);
    await client.disconnect();
  });

  it('rejects when not connected', async () => {
    const client = new Preenfm3Serial();
    await expect(client.pushFile('0:/samples/X.wav', new Uint8Array(4))).rejects.toThrow(
      /not connected/,
    );
  });
});

describe('Preenfm3Serial pullFile', () => {
  let port: FakePushPort;
  beforeEach(() => {
    port = new FakePushPort();
    installSerial(port);
  });

  it('downloads the file and reports progress', async () => {
    port.pullBody = Uint8Array.from({ length: 9000 }, (_, i) => i & 0xff);
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();

    const events: [number, number][] = [];
    const body = await client.pullFile('0:/samples/KICK.wav', (loaded, total) =>
      events.push([loaded, total]),
    );

    expect(Array.from(body)).toEqual(Array.from(port.pullBody));
    expect(events[0]).toEqual([0, port.pullBody.length]);
    expect(events[events.length - 1]).toEqual([port.pullBody.length, port.pullBody.length]);
    await client.disconnect();
  });
});

describe('Preenfm3Serial listDir / deleteFile / makeDir', () => {
  let port: FakePushPort;
  beforeEach(() => {
    port = new FakePushPort();
    installSerial(port);
  });

  it('lists files and directories', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    await expect(client.listDir('0:/samples')).resolves.toEqual([
      { name: 'KICK.wav', size: 4, isDir: false },
      { name: 'SNARE.wav', size: 2, isDir: false },
      { name: 'sub', size: 0, isDir: true },
    ]);
    await client.disconnect();
  });

  it('rejects listDir when the folder is missing', async () => {
    port.missingFolder = true;
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    await expect(client.listDir('0:/samples')).rejects.toThrow(/opendir/);
    await client.disconnect();
  });

  it('deletes a file', async () => {
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    await client.deleteFile('0:/samples/KICK.wav');
    expect(port.deleted).toContain('0:/samples/KICK.wav');
    await client.disconnect();
  });

  it('creates a directory', async () => {
    port.missingFolder = true;
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    await client.makeDir('0:/samples');
    await expect(client.listDir('0:/samples')).resolves.toHaveLength(3);
    await client.disconnect();
  });
});
