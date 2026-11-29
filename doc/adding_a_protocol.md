# Adding a protocol

The application talks to the synth through a protocol-agnostic seam. MIDI/NRPN
is just one implementation. This document explains how to add another one (for
example a proprietary serial protocol over USB) without touching the UI, the
stores, or the domain model.

See [`midi_separation.md`](./midi_separation.md) for the architecture and the
refactor history.

---

## The seam in one picture

```
UI / stores  ──►  SynthClient (src/synth)  ──►  ProtocolCodec  ──►  Transport
                        semantic API            wire encoding       bytes in/out
```

- **`BaseSynthClient`** (`src/synth/SynthClient.ts`) implements ~60 semantic
  setters (`setOperatorPan`, `setLfoParam`, `setStepSequencerStep`, …). They all
  funnel into `sendCommand(command)`.
- **`ProtocolCodec`** (`src/synth/ProtocolCodec.ts`) turns a `SynthCommand` into
  one or more `EncodedMessage`s and turns incoming messages into
  `IncomingEvent`s.
- **`Transport`** is whatever moves bytes: WebMIDI today, WebSerial tomorrow.
- **`MessageScheduler`** (`src/synth/scheduler.ts`) provides pacing, coalescing
  (by `dedupeKey`) and `drain()`; it is protocol-agnostic.

A client is registered once at bootstrap via `registerSynthClient(client)` and
retrieved with `getSynthClient()`. Components/stores only ever call semantic
setters, never raw protocol functions.

---

## What you must implement

### 1. A `ProtocolCodec`

```ts
import type { ProtocolCodec } from '../synth/ProtocolCodec';

export class MyCodec implements ProtocolCodec {
  encode(command: SynthCommand): EncodedMessage[] { /* command -> bytes */ }
  decode(message: EncodedMessage): IncomingEvent[] { /* bytes -> events */ }
  encodePatch(patch: Patch, options?: PushOptions): EncodedMessage[] { /* … */ }
  decodePatch(messages: EncodedMessage[]): Patch { /* … */ }
}
```

`EncodedMessage` carries the bytes plus optional hints:
- `dedupeKey` — enables coalescing (last value wins).
- `immediate` — bypass the pacing queue.
- `gapMs` — override the inter-message gap.

Reference implementations:
- `src/midi/nrpn/*` — the real NRPN codec (encode, decode, patch encode/decode).
- `src/synth/testing/LoopbackCodec.ts` — a JSON loopback codec.
- `src/serial/SerialCodec.ts` — a line-delimited JSON stub for a serial protocol.

### 2. A client

Extend `BaseSynthClient`. You only need to implement the abstract members:

```ts
export class MySynthClient extends BaseSynthClient {
  constructor() { super(new MyCodec()); }
  listPorts(): Promise<SynthPort[]> { /* enumerate ports */ }
  connect(options: ConnectOptions): Promise<void> { /* open transport */ }
  disconnect(): void { /* close transport */ }
  getState(): SynthState { /* connection state */ }
  protected transmit(message: EncodedMessage): void { /* write bytes */ }
}
```

If the protocol has a native "pull patch" handshake or a capability query, you
may override `pullPatch()` / `queryCapabilities()`. Otherwise the base class
already implements them in terms of `sendCommand` and `IncomingEvent`s:

- `pullPatch()` resolves when an `{ type: 'patch', patch }` event is emitted.
- Incoming live edits should be emitted as `{ type: 'patch.update', apply }`.
- Capability negotiation uses `{ type: 'capabilities', partial }`.

`src/synth/testing/FakeSynthClient.ts` is a complete reference: it records
commands, injects events, and returns a configured patch for `pullPatch()`.

### 3. A transport

For WebSerial, use `src/serial/WebSerialTransport.ts` as a starting point. It
exposes `write(message)`, `onData(listener)` and `close()`; the only primitive
the scheduler needs is "write these bytes".

### 4. Register it

```ts
// src/main.tsx (or a dedicated bootstrap module)
import { registerSynthClient } from './synth/createSynthClient';
import { MySynthClient } from './serial/MySynthClient';

registerSynthClient(new MySynthClient());
```

Replace the existing `registerMidiSynthClient()` call. Nothing else changes:
`patchStore`, the editors, and the MIDI UI all go through `getSynthClient()`.

---

## Rules of thumb

- **Do not import `src/midi/*` from UI or stores.** Use `getSynthClient()`.
- **Domain values are protocol-neutral.** Firmware enum indices live in
  `src/params/`; wire addresses and scaling live in the protocol module.
- **Incoming edits are coarse.** Emit `{ type: 'patch.update', apply }`; a fully
  semantic `ParamUpdate` vocabulary is a deliberate future step.
- **Keep the scheduler.** Pacing/coalescing is shared; only the codec knows the
  wire format.

---

## Verifying a new protocol

1. Drive the app with a fake client (no hardware):
   ```ts
   import { FakeSynthClient } from '../synth/testing';
   const client = new FakeSynthClient();
   client.setOperatorPan(1, 0.5);
   expect(client.commands).toEqual([{ type: 'operator.pan', operator: 1, value: 0.5 }]);
   ```
2. Unit-test your codec's encode/decode round-trip.
3. Run `npm run build`, `npm test`, and the manual smoke (push, pull, live edit,
   capability query).

See `src/synth/__tests__/fakeClient.test.ts` and `scheduler.test.ts` for working
examples.
