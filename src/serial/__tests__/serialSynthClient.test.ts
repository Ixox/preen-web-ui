import { describe, expect, it } from 'vitest';
import { SerialSynthClient, applyOrdinalToPatch } from '../SerialSynthClient';
import { getPreenfm3Serial } from '../Preenfm3Serial';
import { createDefaultPatch } from '../../stores/patchStore';
import { DEFAULT_ALGORITHMS } from '../../types/patch';

const enc = new TextEncoder();
const dec = new TextDecoder();

function makeBody(records: { ordinal: number; step: number }[]): Uint8Array {
  const body = new Uint8Array(records.length * 4);
  const view = new DataView(body.buffer);
  records.forEach((r, i) => {
    view.setUint16(i * 4, r.ordinal, true);
    view.setUint16(i * 4 + 2, r.step, true);
  });
  return body;
}

class ClientPort {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<Uint8Array>;
  written: string[] = [];
  private ctrl!: ReadableStreamDefaultController<Uint8Array>;
  private records: { ordinal: number; step: number }[];

  constructor(records: { ordinal: number; step: number }[] = []) {
    this.records = records;
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctrl = c;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => this.onWrite(dec.decode(chunk).trim()),
    });
  }

  private pushText(s: string): void {
    this.ctrl.enqueue(enc.encode(s));
  }

  private onWrite(cmd: string): void {
    this.written.push(cmd);
    if (cmd === 'status') this.pushText('firmware 1\nOK\n');
    else if (cmd === 'stats') this.pushText('cpu 1\nOK\n');
    else if (cmd === 'pc' || cmd === 'ps') this.pushText('ERR busy\n');
    else if (cmd === 'dump 10') this.pushText('D 10 1 text\nT 1 PFM3 Foo\nOK\n');
    else if (cmd.startsWith('s ')) this.pushText('OK\n');
    else if (cmd.startsWith('dump ')) {
      // Preset dump (v6: 4-byte records, no arp section)
      this.pushText(`D 1 ${this.records.length} preset\n`);
      this.ctrl.enqueue(makeBody(this.records));
      this.pushText('OK\n');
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

function installSerial(port: ClientPort): void {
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

describe('SerialSynthClient', () => {
  it('maps setters to `s <timbre> <ordinal> <step>`', async () => {
    const port = new ClientPort();
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    client.setOperatorFrequency(1, 1); // ordinal 34, step 1/12 -> 12
    client.setOperatorPan(1, -1); // ordinal 21, step -1 -> 0
    await tick();

    expect(port.written).toContain('s 1 34 12');
    expect(port.written).toContain('s 1 21 0');

    client.dispose();
    await serial.disconnect();
  });

  it('maps an algorithm id string to its ordinal step (not NaN)', async () => {
    const port = new ClientPort();
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    client.setAlgorithm('alg12'); // ordinal 0, index 11
    await tick();

    expect(port.written).toContain('s 1 0 11');
    expect(port.written.some((c) => c.includes('NaN'))).toBe(false);

    client.dispose();
    await serial.disconnect();
  });

  it('decodes a preset dump into a Patch', async () => {
    const records = [
      { ordinal: 0, step: 3 }, // algorithm 3
      { ordinal: 34, step: 12 }, // op1 freq 1.0
      { ordinal: 33, step: 0 }, // op1 FTyp keyboard -> UI 1
    ];
    const port = new ClientPort(records);
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    const patch = await client.pullPatch();
    expect(patch.operators[0].frequency).toBeCloseTo(1, 5);
    expect(patch.operators[0].keyboardTracking).toBe(1);

    client.dispose();
    await serial.disconnect();
  });

  it('decodes the full preset dump (env curves, note curves, step seq, arp)', async () => {
    const records = [
      { ordinal: 0, step: 3 }, // algorithm 3
      { ordinal: 104, step: 2 }, // op1 attack curve -> logarithmic
      { ordinal: 207, step: 3 }, // note curve 0 before -> PlusExp
      { ordinal: 208, step: 72 }, // note curve 0 breakNote -> 72
      { ordinal: 203, step: 110 }, // step seq 0 bpm -> 120
      { ordinal: 204, step: 50 }, // step seq 0 gate -> 0.5
      { ordinal: 213, step: 15 }, // step seq 0 step 0 -> 100
      // Arp user pattern Usr1 (pattern 0): step 0 accent (2), step 1 on (1),
      // length 16 (common ordinals).
      { ordinal: 1008, step: 16 }, // Usr1 length
      { ordinal: 1016, step: 2 }, // step 0 state -> accent
      { ordinal: 1018, step: 1 }, // step 1 state -> on
    ];

    const port = new ClientPort(records);
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    const patch = await client.pullPatch();

    expect(patch.operators[0].adsr.curves?.attack).toBe('logarithmic');
    expect(patch.noteCurves[0].before).toBe('+Exp');
    expect(patch.noteCurves[0].breakNote).toBe(72);
    expect(patch.stepSequencers?.[0].bpm).toBe(120);
    expect(patch.stepSequencers?.[0].gate).toBeCloseTo(0.5, 5);
    expect(patch.stepSequencers?.[0].steps[0]).toBe(100);
    expect(patch.arpeggiator.userPatterns?.Usr1?.steps[0]).toBe(100);
    expect(patch.arpeggiator.userPatterns?.Usr1?.steps[1]).toBe(75);
    expect(patch.arpeggiator.userPatterns?.Usr1?.length).toBe(16);

    client.dispose();
    await serial.disconnect();
  });

  it('applies an ordinal to a patch', () => {
    const patch = createDefaultPatch();
    applyOrdinalToPatch(patch, 34, 2); // op1 freq
    expect(patch.operators[0].frequency).toBe(2);
    applyOrdinalToPatch(patch, 33, 1); // FTyp fixed -> UI 0
    expect(patch.operators[0].keyboardTracking).toBe(0);
  });

  it('applies IM ordinals onto the matching operator link (alg14: IM1 = op2->op1)', () => {
    const patch = createDefaultPatch();
    patch.algorithm = DEFAULT_ALGORITHMS.find((a) => a.id === 'alg14') ?? patch.algorithm;
    patch.operators = patch.algorithm.ops.map((op) => ({ ...op, target: op.target.map((t) => ({ ...t })) }));

    applyOrdinalToPatch(patch, 8, 14.07); // IM1
    const op2 = patch.operators.find((o) => o.id === 2)!;
    expect(op2.target.find((t) => t.id === 1)?.im).toBeCloseTo(14.07, 2);

    applyOrdinalToPatch(patch, 9, 3); // Velo of IM1
    expect(op2.target.find((t) => t.id === 1)?.modulationIndexVelo).toBeCloseTo(3, 5);
  });

  it('decodes IM values from the dump into operator links', async () => {
    const records = [
      { ordinal: 0, step: 13 }, // algorithm 13
      { ordinal: 8, step: 1407 }, // IM1 = 14.07
      { ordinal: 10, step: 119 }, // IM2 = 1.19
    ];
    const port = new ClientPort(records);
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    const patch = await client.pullPatch();

    const im1 = patch.operators.find((o) => o.id === 2)?.target.find((t) => t.id === 1);
    expect(im1?.im).toBeCloseTo(14.07, 2);

    client.dispose();
    await serial.disconnect();
  });

  it('decodes relative ADSR times into absolute UI times', async () => {
    const records = [
      { ordinal: 0, step: 0 }, // algorithm 0
      // EnvTime (op1): A=0.5s, D=1.0s, S=2.0s, R=3.0s (relative)
      { ordinal: 56, step: 50 },
      { ordinal: 57, step: 100 },
      { ordinal: 58, step: 200 },
      { ordinal: 59, step: 300 },
    ];
    const port = new ClientPort(records);
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    const patch = await client.pullPatch();

    const adsr = patch.operators[0].adsr;
    expect(adsr.attack.time).toBeCloseTo(0.5, 5);
    expect(adsr.decay.time).toBeCloseTo(1.5, 5);
    expect(adsr.sustain.time).toBeCloseTo(3.5, 5);
    expect(adsr.release.time).toBeCloseTo(6.5, 5);

    client.dispose();
    await serial.disconnect();
  });

  it('applies common ordinals (arp + FX) to a live patch', () => {
    const patch = createDefaultPatch();
    // Arp scalars
    applyOrdinalToPatch(patch, 1000, 1); // Clock -> Int
    applyOrdinalToPatch(patch, 1001, 140); // BPM
    applyOrdinalToPatch(patch, 1004, 2); // Pattern -> '3'
    applyOrdinalToPatch(patch, 1007, 1); // Latch -> On
    expect(patch.arpeggiator.clockSource).toBe('Int');
    expect(patch.arpeggiator.clock).toBe(140);
    expect(patch.arpeggiator.pattern).toBe('3');
    expect(patch.arpeggiator.latch).toBe('On');

    // User pattern step state (Usr1 step 0 -> accent) and action (Tie = 1)
    applyOrdinalToPatch(patch, 1016, 2);
    applyOrdinalToPatch(patch, 1017, 1);
    expect(patch.arpeggiator.userPatterns?.Usr1?.steps[0]).toBe(100);
    expect(patch.arpeggiator.userPatterns?.Usr1?.modes[0]).toBe('Tie');

    // FX1: type -> LP (index 2), param1, gain
    applyOrdinalToPatch(patch, 1144, 2);
    applyOrdinalToPatch(patch, 1145, 0.3);
    applyOrdinalToPatch(patch, 1147, 1.5);
    expect(patch.filters[0].type).toBe('LP');
    expect(patch.filters[0].param1).toBeCloseTo(0.3, 5);
    expect(patch.filters[0].gain).toBeCloseTo(1.5, 5);

    // FX2: type -> CHORUS (index 3)
    applyOrdinalToPatch(patch, 1148, 3);
    expect(patch.filters[1].type).toBe('CHORUS');
  });

  it('sends arp + FX edits as common ordinals', async () => {
    const port = new ClientPort();
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    client.setArpeggiatorClock('Int');
    client.setArpeggiatorBpm(140);
    client.setFilterType(1, 'LP');
    client.setFilterParam1(2, 0.5);
    await tick();

    expect(port.written).toContain('s 1 1000 1'); // Arp clock -> Int (index 1)
    expect(port.written).toContain('s 1 1001 130'); // Arp BPM 140 -> step 130 (min 10)
    expect(port.written).toContain('s 1 1144 2'); // FX1 type -> LP (index 2)
    expect(port.written).toContain('s 1 1149 50'); // FX2 param1 = 0.5 -> step 50

    client.dispose();
    await serial.disconnect();
  });

  it('sends arp user step state to ordinal 1016 (0/1/2)', async () => {
    const port = new ClientPort();
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    client.setArpeggiatorUserStepState(0, 0, 0); // Off
    await tick();
    client.setArpeggiatorUserStepState(0, 0, 1); // On (75)
    await tick();
    client.setArpeggiatorUserStepState(0, 0, 2); // Accent (100)
    await tick();

    // Usr1 pattern 0, step 0 state ordinal = 1016.
    expect(port.written).toContain('s 1 1016 0');
    expect(port.written).toContain('s 1 1016 1');
    expect(port.written).toContain('s 1 1016 2');

    client.dispose();
    await serial.disconnect();
  });

  it('sends ADSR as per-segment relative times (not 0..100)', async () => {
    const port = new ClientPort();
    installSerial(port);
    const serial = getPreenfm3Serial();
    await serial.connect(true);
    await tick();

    const client = new SerialSynthClient();
    client.setTimbre(1);
    client.setOperatorADSR(1, {
      attack: { time: 0.5, level: 100 },
      decay: { time: 1.5, level: 60 },
      sustain: { time: 3.5, level: 40 },
      release: { time: 6.5, level: 0 },
    });
    await tick();

    // EnvTime ordinals 56..59 get relative times: 0.5, 1.0, 2.0, 3.0.
    expect(port.written).toContain('s 1 56 50');
    expect(port.written).toContain('s 1 57 100');
    expect(port.written).toContain('s 1 58 200');
    expect(port.written).toContain('s 1 59 300');

    client.dispose();
    await serial.disconnect();
  });
});
