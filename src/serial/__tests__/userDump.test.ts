import { describe, expect, it } from 'vitest';
import { Preenfm3Serial } from '../Preenfm3Serial';

const enc = new TextEncoder();
const dec = new TextDecoder();

function makeBody(name: string, samples: number[]): Uint8Array {
  const body = new Uint8Array(4 + samples.length * 4);
  for (let i = 0; i < 4; i++) body[i] = i < name.length ? name.charCodeAt(i) : 0;
  const view = new DataView(body.buffer);
  samples.forEach((s, i) => view.setFloat32(4 + i * 4, s, true));
  return body;
}

class DumpPort {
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

  private pushBytes(bytes: Uint8Array): void {
    this.ctrl.enqueue(bytes);
  }

  private pushText(s: string): void {
    this.pushBytes(enc.encode(s));
  }

  onWrite(cmd: string): void {
    if (cmd === 'status') {
      this.pushText('firmware 3.0\nOK\n');
    } else if (cmd === 'stats') {
      this.pushText('cpu 12\nOK\n');
    } else if (cmd === 'pc' || cmd === 'ps') {
      this.pushText('ERR busy\n');
    } else if (cmd === 'dump 10') {
      this.pushText('D 10 1 text\nT 1 PFM3 Foo\nOK\n');
    } else if (cmd === 'dump 21') {
      const body = makeBody('EQ', [0, 0.5, -1, 1]);
      this.pushText('D 21 4 wave\n');
      this.pushBytes(body);
      this.pushText('OK\n');
    } else if (cmd === 'dump 31') {
      const body = makeBody('ENV', [0, 0.25, 0.5, 0.75, 1]);
      this.pushText('D 31 5 env\n');
      this.pushBytes(body);
      this.pushText('OK\n');
    } else if (cmd === 'dump 22') {
      this.pushText('ERR dump target\n');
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

function installSerial(port: DumpPort): void {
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

describe('Preenfm3Serial.dumpUserTable', () => {
  it('dumps a wave table and parses name + samples', async () => {
    installSerial(new DumpPort());
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    const dump = await client.dumpUserTable(21);
    expect(dump).toEqual({ target: 21, kind: 'wave', name: 'EQ', samples: [0, 0.5, -1, 1] });
    await client.disconnect();
  });

  it('dumps an env table', async () => {
    installSerial(new DumpPort());
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    const dump = await client.dumpUserTable(31);
    expect(dump.kind).toBe('env');
    expect(dump.name).toBe('ENV');
    expect(dump.samples).toEqual([0, 0.25, 0.5, 0.75, 1]);
    await client.disconnect();
  });

  it('queues concurrent dumps instead of rejecting on busy', async () => {
    installSerial(new DumpPort());
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    const [wave, env] = await Promise.all([
      client.dumpUserTable(21),
      client.dumpUserTable(31),
    ]);
    expect(wave.name).toBe('EQ');
    expect(env.name).toBe('ENV');
    await client.disconnect();
  });

  it('rejects with the ERR line', async () => {
    installSerial(new DumpPort());
    const client = new Preenfm3Serial();
    await client.connect(true);
    await tick();
    await expect(client.dumpUserTable(22)).rejects.toThrow('ERR dump target');
    await client.disconnect();
  });
});
