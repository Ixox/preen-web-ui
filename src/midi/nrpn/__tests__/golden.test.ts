/// <reference types="node" />
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PreenFM3Parser } from '../patchDecode';
import { patchToNRPNMessages } from '../patchEncode';
import type { NRPNMessage } from '../../../params/preenFmConstants';
import type { Patch } from '../../../types/patch';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, '../../__tests__/fixtures');

interface Fixture {
  description?: string;
  nrpns: NRPNMessage[];
  expected: Record<string, unknown> | null;
}

function loadFixtures(): Fixture[] {
  if (!existsSync(FIXTURES_DIR)) return [];
  return readdirSync(FIXTURES_DIR)
    .filter((f) => f.endsWith('.fixture.json'))
    .map((f) => JSON.parse(readFileSync(join(FIXTURES_DIR, f), 'utf-8')) as Fixture)
    .filter((f) => f.nrpns?.length > 0);
}

function decode(nrpns: NRPNMessage[]): Patch {
  const parser = new PreenFM3Parser();
  for (const nrpn of nrpns) parser.addNRPN(nrpn);
  return parser.toPatch();
}

function addressSet(nrpns: NRPNMessage[]): Set<string> {
  return new Set(nrpns.map((n) => `${n.paramMSB}:${n.paramLSB}`));
}

describe('NRPN golden — decoder', () => {
  it('decodes a hand-written NRPN stream into domain values', () => {
    const nrpns: NRPNMessage[] = [
      { paramMSB: 0, paramLSB: 0, valueMSB: 0, valueLSB: 1 }, // algorithm index 1
      { paramMSB: 0, paramLSB: 1, valueMSB: 0, valueLSB: 5 }, // velocity sensitivity
      { paramMSB: 0, paramLSB: 3, valueMSB: 0, valueLSB: 40 }, // glide time
      { paramMSB: 1, paramLSB: 100, valueMSB: 0, valueLSB: 65 }, // 'A'
      { paramMSB: 1, paramLSB: 101, valueMSB: 0, valueLSB: 66 }, // 'B'
      { paramMSB: 1, paramLSB: 102, valueMSB: 0, valueLSB: 0 }, // name terminator
    ];
    const patch = decode(nrpns);

    expect(patch.name).toBe('AB');
    expect(patch.global.velocitySensitivity).toBeCloseTo(5, 5);
    expect(patch.global.glideTime).toBeCloseTo(40, 5);
  });

  it('intercepts capability NRPNs instead of treating them as parameters', () => {
    const parser = new PreenFM3Parser();
    parser.addNRPN({ paramMSB: 127, paramLSB: 126, valueMSB: 0, valueLSB: 0b11111111 });
    parser.addNRPN({ paramMSB: 127, paramLSB: 125, valueMSB: 0, valueLSB: 10 });
    const caps = parser.getCapabilities();
    expect(caps.featureBits).toBe(0b11111111);
    expect(caps.lfoShapeMax).toBe(10);
    expect(parser.getStats().count).toBe(0);
  });
});

describe('NRPN golden — encoder', () => {
  const fixtures = loadFixtures();
  if (fixtures.length === 0) {
    it('no fixture available', () => {
      expect(true).toBe(true);
    });
    return;
  }

  for (const fixture of fixtures) {
    describe(fixture.description ?? 'fixture', () => {
      let patch: Patch;
      let encoded: NRPNMessage[];

      beforeAll(() => {
        patch = decode(fixture.nrpns);
        encoded = patchToNRPNMessages(patch);
      });

      it('encodes global parameters at stable addresses', () => {
        const byAddress = new Map(encoded.map((n) => [`${n.paramMSB}:${n.paramLSB}`, n]));
        expect(byAddress.has('0:0')).toBe(true); // algorithm
        expect(byAddress.has('0:1')).toBe(true); // velocity
        expect(byAddress.has('0:2')).toBe(true); // polyphony
        expect(byAddress.has('0:3')).toBe(true); // glide
        expect(byAddress.has('1:100')).toBe(true); // preset name
      });

      it('emits every core parameter address', () => {
        const emitted = addressSet(encoded);
        const required: string[] = [];
        const add = (msb: number, from: number, to: number) => {
          for (let lsb = from; lsb <= to; lsb++) required.push(`${msb}:${lsb}`);
        };

        add(0, 0, 3);     // global: algo, velocity, polyphony, glide
        add(0, 4, 15);    // IM / velocity
        add(0, 16, 27);   // mix / pan
        add(0, 28, 35);   // arpeggiator
        add(0, 40, 43);   // filter 1
        add(1, 116, 119); // filter 2
        add(0, 44, 44 + patch.operators.length * 4 - 1); // oscillators
        add(0, 68, 68 + patch.operators.length * 8 - 1); // envelopes
        add(0, 116, 127); // matrix rows 0-2
        add(1, 0, 35);    // matrix rows 3-11
        add(1, 40, 51);   // LFOs
        add(1, 52, 55);   // LFO env 1
        add(1, 56, 59);   // LFO env 2
        add(1, 60, 67);   // step sequencer params
        add(1, 68, 70);   // LFO phases
        add(1, 72, 79);   // note curves
        add(1, 100, 111); // preset name
        add(2, 0, 15);    // step sequencer 1 steps
        add(3, 0, 15);    // step sequencer 2 steps
        add(4, 0, 3);     // timbre / master FX

        const missing = required.filter((a) => !emitted.has(a));
        expect(missing).toEqual([]);
      });

      it('round-trips through decode → encode → decode', () => {
        const second = decode(encoded);
        expect(second.name).toBe(patch.name);
        expect(second.algorithm.id).toBe(patch.algorithm.id);
        expect(second.global.polyphony).toBe(patch.global.polyphony);
        expect(second.operators.length).toBe(patch.operators.length);
        expect(second.modulationMatrix.length).toBe(patch.modulationMatrix.length);
        expect(second.lfos?.length).toBe(patch.lfos?.length);
      });

      it('round-trips operator waveforms and frequencies', () => {
        const second = decode(encoded);
        patch.operators.forEach((op, i) => {
          expect(second.operators[i].waveform).toBe(op.waveform);
          expect(second.operators[i].frequency).toBeCloseTo(op.frequency, 1);
          expect(second.operators[i].keyboardTracking).toBeCloseTo(op.keyboardTracking, 1);
        });
      });

      it('round-trips LFO and filter values', () => {
        const second = decode(encoded);
        (patch.lfos ?? []).forEach((lfo, i) => {
          const decoded = second.lfos![i];
          expect(decoded.shape).toBe(lfo.shape);
          expect(decoded.frequency).toBeCloseTo(lfo.frequency, 1);
          expect(decoded.bias).toBeCloseTo(lfo.bias, 1);
        });
        patch.filters.forEach((filter, i) => {
          expect(second.filters[i].type).toBe(filter.type);
          expect(second.filters[i].param1).toBeCloseTo(filter.param1, 1);
          expect(second.filters[i].gain).toBeCloseTo(filter.gain, 1);
        });
      });

      it('keeps common addresses stable across a second encode', () => {
        const second = patchToNRPNMessages(decode(encoded));
        const firstByAddress = new Map(encoded.map((n) => [`${n.paramMSB}:${n.paramLSB}`, n]));
        for (const msg of second) {
          const key = `${msg.paramMSB}:${msg.paramLSB}`;
          const first = firstByAddress.get(key);
          if (first) {
            expect(msg).toEqual(first);
          }
        }
      });
    });
  }
});
