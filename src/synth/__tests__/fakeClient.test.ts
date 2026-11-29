import { describe, expect, it } from 'vitest';
import { FakeSynthClient } from '../testing/FakeSynthClient';
import { LoopbackCodec } from '../testing/LoopbackCodec';
import {
  getSynthClient,
  registerSynthClient,
  resetSynthClient,
} from '../createSynthClient';
import type { IncomingEvent } from '../events';
import { flashSynthParamsToPatch } from '../../preenfm/flashPatch';
import type { Patch } from '../../types/patch';

function makePatch(): Patch {
  return flashSynthParamsToPatch(new Uint8Array(1024));
}

describe('FakeSynthClient — app drives the seam without WebMIDI', () => {
  it('records semantic commands and encoded messages', async () => {
    const client = new FakeSynthClient();
    await client.connect({ channel: 2 });

    client.setOperatorPan(1, 0.25);
    client.setLfoParam(0, 'shape', 3);
    client.setArpeggiatorClock('Ext');

    expect(client.commands).toEqual([
      { type: 'operator.pan', operator: 1, value: 0.25 },
      { type: 'lfo.param', lfo: 0, param: 'shape', value: 3 },
      { type: 'arp.clock', source: 'Ext' },
    ]);
    expect(client.messages).toHaveLength(3);
    expect(client.getState().connection).toBe('connected');
    expect(client.getState().channel).toBe(2);
  });

  it('lists ports and connects/disconnects', async () => {
    const client = new FakeSynthClient();
    const ports = await client.listPorts();
    expect(ports.map((p) => p.direction).sort()).toEqual(['in', 'out']);

    await client.connect({ channel: 1 });
    expect(client.getState().input?.direction).toBe('in');
    expect(client.getState().output?.direction).toBe('out');

    client.disconnect();
    expect(client.getState().connection).toBe('disconnected');
    expect(client.getState().input).toBeNull();
  });

  it('pushPatch records a patch.push command', async () => {
    const client = new FakeSynthClient();
    const patch = makePatch();
    await client.pushPatch(patch, { exclude: new Set(['0:0']) });
    expect(client.commands[0]).toMatchObject({ type: 'patch.push' });
  });

  it('pullPatch resolves the configured patch through the event plumbing', async () => {
    const client = new FakeSynthClient();
    const patch = makePatch();
    client.setPullResponse(patch);

    const pulled = await client.pullPatch();
    expect(pulled).toBe(patch);
  });

  it('pullPatch rejects when no response is configured', async () => {
    const client = new FakeSynthClient();
    await expect(client.pullPatch()).rejects.toThrow('no pull response');
  });

  it('delivers injected events to subscribers', () => {
    const client = new FakeSynthClient();
    const received: IncomingEvent[] = [];
    const unsub = client.onEvent((event) => received.push(event));

    client.inject({ type: 'capabilities', partial: { featureBits: 3 } });
    client.inject({ type: 'patch', patch: makePatch() });

    expect(received.map((e) => e.type)).toEqual(['capabilities', 'patch']);
    expect(client.getState().capabilities.featureBits).toBe(3);

    unsub();
    client.inject({ type: 'capabilities', partial: { featureBits: 0 } });
    expect(received).toHaveLength(2);
  });
});

describe('LoopbackCodec — non-MIDI framing', () => {
  it('round-trips a patch through encodePatch/decodePatch', () => {
    const codec = new LoopbackCodec();
    const patch = makePatch();
    const messages = codec.encodePatch(patch);
    expect(codec.decodePatch(messages)).toEqual(JSON.parse(JSON.stringify(patch)));
  });

  it('encodes a command into a single immediate message', () => {
    const codec = new LoopbackCodec();
    const messages = codec.encode({ type: 'playMode', polyphony: 8 });
    expect(messages).toHaveLength(1);
    expect(messages[0].immediate).toBe(true);
    expect(messages[0].bytes).toBeInstanceOf(Uint8Array);
  });

  it('decodes an injected event frame', () => {
    const codec = new LoopbackCodec();
    const message = LoopbackCodec.eventMessage({
      type: 'capabilities',
      partial: { lfoShapeMax: 4 },
    });
    expect(codec.decode(message)).toEqual([
      { type: 'capabilities', partial: { lfoShapeMax: 4 } },
    ]);
  });
});

describe('synth client registry', () => {
  it('registers and returns the active client', () => {
    resetSynthClient();
    const client = new FakeSynthClient();
    registerSynthClient(client);
    expect(getSynthClient()).toBe(client);
    resetSynthClient();
    expect(() => getSynthClient()).toThrow('No synth client registered');
  });
});
