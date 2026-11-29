# Separating MIDI/NRPN from the rest of the application

Status: complete — Phases 1a–5 delivered
Base branch: `xavier-fullchange`
Goal: isolate the MIDI/NRPN implementation so that it can be replaced by another
protocol (for example a proprietary serial protocol over USB) without touching the
UI, the stores, or the domain model.

---

## 1. Problem statement

The MIDI implementation currently leaks into the rest of the codebase in four ways:

1. **Domain types depend on MIDI constants.**
   `src/types/patch.ts`, `src/types/lfo.ts`, `src/types/modulation.ts` and
   `src/types/waveform.ts` import enums and value converters from
   `src/midi/preenFmConstants.ts` (e.g. `NOTE_CURVE_NRPN_MAPPING`,
   `MIDI_CLOCK_NRPN`, `nrpnToStepSeqSync`). The "domain" therefore depends on the
   wire protocol.

2. **UI components and stores call protocol senders directly.**
   `ArpeggiatorEditor`, `LfoEditor`, `LfoEnvEditor`, `MatrixEditor`,
   `AdsrControl`, `BreederEditor` and `PatchSlot` import `send*` functions from
   `src/midi/midiService.ts`; `patchStore.ts` makes 33 such calls.
   `BreederEditor` also builds raw NRPN via `patchToNRPNMessages` + `sendNRPN`,
   and `PatchSlot` runs its own `onNRPNScoped` + `PreenFM3Parser` pull.
   `synthStore.ts` imports the capability model from `src/midi/capabilities.ts`.

3. **The incoming path is MIDI-specific.**
   `src/midi/liveMidiListener.ts` imports `onNRPNScoped` (WebMIDI) and mutates the
   patch directly.

4. **The device layer leaks WebMIDI objects.**
   `src/midi/usePreenFM3Midi.ts` stores `Input`/`Output` instances, and
   `App.tsx` wires `useMidiActions`, `useLiveMidiListener` and
   `useCapabilityQuery`.

The NRPN core is also spread across several files:

| File | Responsibility |
|---|---|
| `src/midi/midiService.ts` (~2.3k lines) | senders, queue, raw CC→NRPN state machine, device I/O |
| `src/midi/patchSerializer.ts` | `Patch` → NRPN messages (and flash format) |
| `src/midi/preenFM3Parser.ts` | NRPN stream → `Patch` |
| `src/midi/liveMidiListener.ts` | live NRPN/CC → `Patch` mutation |
| `src/midi/capabilities.ts` | capability NRPN parsing and gating |
| `src/midi/preenFmConstants.ts` | enums, ranges, NRPN/CC address tables |

There is currently no seam that a second protocol could implement.

---

## 2. Target architecture

```
UI / stores  ──►  SynthClient (src/synth)  ──►  ProtocolCodec  ──►  Transport
                        semantic API            NRPN | Serial       WebMIDI | WebSerial
```

- `src/synth/` — protocol-agnostic: contract, scheduler, coarse events, hooks.
- `src/params/` — protocol-neutral enums, ranges and scaling (no MIDI naming).
- `src/algo/` — protocol-neutral algorithm helpers (e.g. `calculateIMIndex`).
- `src/midi/` — the **only** place that knows about NRPN, CC and WebMIDI.
- `src/preenfm/` — device-specific but non-MIDI formats (flash patch binary).

A future serial protocol is added by implementing `ProtocolCodec` and
`Transport` and registering the new client; no UI or store changes.

### Target file tree

```
src/
  algo/
    imIndex.ts                  # calculateIMIndex (pure domain, no wire types)

  params/                       # protocol-neutral
    waveforms.ts
    filters.ts
    arpeggiator.ts
    stepSequencer.ts
    lfo.ts
    modulation.ts
    noteCurve.ts
    capabilities.ts             # model, supports/merge, matrix-dest helpers (no Patch)
    scaling.ts                  # float<->int scaling math

  synth/                        # protocol-agnostic contract
    types.ts                    # SynthPort, Capabilities, IncomingEvent, SynthCommand
    ProtocolCodec.ts            # encode/decode commands and patches
    SynthClient.ts              # abstract client + semantic setters
    scheduler.ts                # pacing, coalescing, drain
    capabilities.ts             # sanitizeUnsupportedDestinations (Patch-aware)
    events.ts                   # coarse patch.update event (ParamUpdate deferred)
    useSynthEvents.ts           # subscribe to IncomingEvent stream
    useSynthClient.ts           # React context/hook + selectors
    createSynthClient.ts        # factory / registry

  midi/                         # one protocol implementation
    transport/webMidi.ts        # device enumeration, send/receive, device matching
    nrpn/
      addresses.ts              # NRPN/CC address tables (single source of truth)
      encode.ts                 # SynthCommand -> NRPN frames
      decode.ts                 # CC 99/98/6/38 -> NRPN message
      patchEncode.ts            # Patch -> NRPN frames
      patchDecode.ts            # NRPN stream -> Patch
      liveApply.ts              # NRPN/CC -> coarse patch.update
      capabilities.ts           # parseCapabilityNRPN, capabilityNrpnExclude
    MidiNrpnClient.ts           # implements SynthClient
    ui/                         # MidiMenu, MidiCCTester (protocol-specific UI)

  preenfm/
    flashPatch.ts               # patchToFlashSynthParams / flashSynthParamsToPatch
```

---

## 3. Interfaces (sketch)

```ts
// src/synth/types.ts
export interface SynthPort {
  id: string;
  name: string;
  direction: 'in' | 'out';
}

export interface EncodedMessage {
  bytes: Uint8Array;
  dedupeKey?: string;   // enables coalescing (last value wins)
  immediate?: boolean;  // bypass the pacing queue
  gapMs?: number;       // override inter-message gap
}

export type SynthCommand =
  | { type: 'patch.push'; patch: Patch; options?: PushOptions }
  | { type: 'patch.pull' }
  | { type: 'operator.pan'; operator: number; value: number }
  | { type: 'lfo.param'; lfo: 0 | 1 | 2; param: 'shape' | 'frequency' | 'bias' | 'keysync' | 'phase'; value: number }
  | /* ... one variant per current send* function ... */;

export type IncomingEvent =
  // Coarse event for now: the protocol codec knows the address->patch mapping
  // and hands a mutator to the store. A semantic `ParamUpdate` vocabulary is a
  // deliberate follow-up, not part of this refactor (see §5, Phase 3).
  | { type: 'patch.update'; apply: (patch: Patch) => void }
  | { type: 'capabilities'; partial: Partial<Capabilities> }
  | { type: 'patch'; patch: Patch };
```

```ts
// src/synth/ProtocolCodec.ts
export interface ProtocolCodec {
  encode(cmd: SynthCommand): EncodedMessage[];
  decode(msg: EncodedMessage): IncomingEvent[];
  encodePatch(patch: Patch, opts?: PushOptions): EncodedMessage[];
  decodePatch(msgs: EncodedMessage[]): Patch;
}
```

```ts
// src/synth/SynthClient.ts
export abstract class BaseSynthClient {
  listPorts(): Promise<SynthPort[]>;
  connect(options: ConnectOptions): Promise<void>;
  disconnect(): void;
  pushPatch(patch: Patch, opts?: PushOptions): Promise<void>;
  pullPatch(): Promise<Patch>;
  queryCapabilities(): void;
  onEvent(cb: (event: IncomingEvent) => void): Unsub;

  // ~60 semantic setters implemented here in terms of sendCommand():
  // setOperatorPan(), setOperatorMix(), setLfoParam(), setStepSequencerStep(), ...

  protected abstract sendCommand(cmd: SynthCommand): void;
}
```

Queueing, pacing and coalescing live in a protocol-agnostic
`src/synth/scheduler.ts`. The scheduler uses `dedupeKey`, `immediate` and
`gapMs` from `EncodedMessage`; all NRPN-specific encoding stays in the codec.

---

## 4. File move map

| From | To |
|---|---|
| `midi/preenFmConstants.ts` (enums, ranges, scaling) | `src/params/*` |
| `midi/preenFmConstants.ts` (NRPN/CC tables, `NRPNMessage`, capability NRPNS) | `midi/nrpn/addresses.ts` |
| `midi/preenFM3MidiMap.ts` (pure math) | `src/params/scaling.ts` |
| `midi/midiService.ts` senders | `midi/nrpn/encode.ts` |
| `midi/midiService.ts` queue/send | `src/synth/scheduler.ts` + `midi/transport/webMidi.ts` |
| `midi/midiService.ts` `onNRPN*` / `onControlChange*` / `onSysEx` | `midi/nrpn/decode.ts` |
| `midi/midiService.ts` device init/select | `midi/transport/webMidi.ts` |
| `midi/patchSerializer.ts` NRPN part | `midi/nrpn/patchEncode.ts` |
| `midi/patchSerializer.ts` flash format | `src/preenfm/flashPatch.ts` |
| `midi/preenFM3Parser.ts` | `midi/nrpn/patchDecode.ts` |
| `midi/liveMidiListener.ts` apply* | `midi/nrpn/liveApply.ts` → coarse `patch.update` (semantic `ParamUpdate` deferred) |
| `midi/liveMidiListener.ts` hook | `src/synth/useSynthEvents.ts` |
| `midi/capabilities.ts` model/helpers (no `Patch`) | `src/params/capabilities.ts` |
| `midi/capabilities.ts` `sanitizeUnsupportedDestinations` | `src/synth/capabilities.ts` |
| `midi/capabilities.ts` `parseCapabilityNRPN` / `capabilityNrpnExclude` | `midi/nrpn/capabilities.ts` |
| `midi/midiService.ts` `calculateIMIndex` | `src/algo/imIndex.ts` |
| `midi/usePreenFM3Midi.ts` store | `midi/transport/webMidi.ts` + generic connection in `SynthClient` |
| `midi/useMidiActions.ts` orchestration | `SynthClient.pushPatch` / `pullPatch` |
| `midi/useSynthCapabilities.ts` | `src/synth/useSynthClient.ts` selectors |
| `midi/midiDevices.ts` | `midi/transport/webMidi.ts` |
| `components/mutation/PatchSlot.tsx` raw pull (`onNRPNScoped` + parser) | `SynthClient.pullPatch()` |
| `components/BreederEditor.tsx` raw push (`patchToNRPNMessages` + `sendNRPN`) | `SynthClient.pushPatch()`; keep `downloadPatchFile` in `src/preenfm/flashPatch.ts` |
| `components/MidiMenu.tsx`, `components/MidiCCTester.tsx` | `midi/ui/` |
| `midi/__tests__/*` | move with their modules (`midiServiceSenders` → `nrpn/encode`, `patchSerializerCapabilities` → `nrpn/patchEncode`, `capabilities` split) |

Notes:

- `MidiCCTester` is inherently MIDI-specific and stays in `midi/ui/`.
- The connection UI (`MidiMenu`) becomes generic over `listPorts`/`connect`.
- `types/patch.ts` `MIDISettings` stays in `types/patch` (it is part of `Patch`);
  optionally rename it in place. Do not move it to `src/synth`, which would invert
  the dependency direction.

---

## 5. Execution phases

### Phase 1a — Contract only

- Add `src/synth/{types,ProtocolCodec,SynthClient,scheduler,events,useSynthEvents,useSynthClient,createSynthClient}.ts`.
- No file moves and no behavior change; the new modules are not wired yet.
- Keep the coarse `patch.update` event; do not build a `ParamUpdate` vocabulary.
- `src/synth/capabilities.ts` is created in Phase 1b together with the
  `midi/capabilities.ts` split.

Exit criteria:

- `npm run build && npm test` green.
- No existing import path changed.

### Phase 1b — De-MIDI the domain

- Create `src/params/` and move protocol-neutral enums/ranges/scaling there.
- Repoint `src/types/patch.ts`, `lfo.ts`, `modulation.ts`, `waveform.ts` to
  `src/params/`.
- Rename NRPN-flavoured domain identifiers, e.g.
  `NOTE_CURVE_NRPN_MAPPING` → `NOTE_CURVE_INDEX_MAPPING`.
- Keep `preenFmConstants.ts` re-exporting for backward compatibility.
- Split the current `midi/capabilities.ts` in three (see §4): model in `params`,
  `sanitizeUnsupportedDestinations` in `synth`, wire parsing in `midi/nrpn`.
- Move `calculateIMIndex` to `src/algo/imIndex.ts`.

Current implementation note: `src/params/index.ts` is a facade that re-exports
the large enum tables from `preenFmConstants.ts`; their physical relocation lands
with the constants split in Phase 2. The capability model, the capabilities split
and `calculateIMIndex` are physically moved in this phase.

Splitting rule: a numeric value that is a firmware enum index is domain; a wire
address (CC/NRPN MSB/LSB) or 14-bit scaling is protocol.

Exit criteria:

- `rg "midi/" src/types` returns nothing.
- `npm run build && npm test` green.

### Phase 2 — Extract transport + NRPN codec  ✅ done (2a–2d)

Delivered in four reviewable slices:

- **2a — decoder + device helpers**
  - `src/midi/nrpn/decode.ts` — pure `NrpnDecoder` (CC 99/98/6/38).
  - `src/midi/transport/webMidi.ts` — device-name helpers.
  - `midiService.onNRPN` / `onNRPNScoped` now use `NrpnDecoder`.
- **2b — transport + senders**
  - `src/midi/transport/webMidi.ts` — WebMIDI state, send queue, listeners,
    forwarding, status helpers.
  - `src/midi/nrpn/encode.ts` — all `send*` senders.
  - `midiService.ts` reduced to a re-export shim.
- **2c — patch + live codec**
  - `src/midi/nrpn/patchEncode.ts` — `patchToNRPNMessages`, mutation excludes.
  - `src/midi/nrpn/patchDecode.ts` — `PreenFM3Parser`.
  - `src/midi/nrpn/liveApply.ts` — `applyIncomingNRPN` / `applyIncomingCC`.
  - `src/preenfm/patchHelpers.ts` — shared index/IM/mix-pan helpers.
  - `patchSerializer.ts`, `preenFM3Parser.ts`, `liveMidiListener.ts` are shims.
- **2d — golden tests + shim prep**
  - `src/midi/nrpn/__tests__/golden.test.ts`: hand-written decode golden,
    capability interception, encoder address coverage, and decode→encode→decode
    round-trips for every fixture.
  - Tests relocated next to their modules (`nrpn/__tests__`,
    `transport/__tests__`); fixtures stay in `src/midi/__tests__/fixtures`.
  - No deep imports of `midi/nrpn/*` or `midi/transport/*` from outside
    `src/midi`.

Deviations from the original plan:

- `nrpn/addresses.ts` was not created; the NRPN/CC tables still live in
  `preenFmConstants.ts` and are surfaced through the `src/params` facade. Moving
  them is deferred to Phase 4 (pure relocation, no behavior change).
- `midi/capabilities.ts` remains a composed shim over
  `params/capabilities.ts`, `synth/capabilities.ts` and
  `midi/nrpn/capabilities.ts`.

Shims to delete in Phase 4 (after Phase 3 migration):

| Shim | Re-exports |
|---|---|
| `src/midi/midiService.ts` | `transport/webMidi` + `nrpn/encode` + `algo/imIndex` |
| `src/midi/patchSerializer.ts` | flash format (kept) + `nrpn/patchEncode` |
| `src/midi/preenFM3Parser.ts` | `nrpn/patchDecode` |
| `src/midi/liveMidiListener.ts` | `useLiveMidiListener` (kept) + `nrpn/liveApply` |
| `src/midi/capabilities.ts` | `params` + `synth` + `nrpn` capability modules |
| `src/midi/midiDevices.ts` | `transport/webMidi` |

Exit criteria:

- Existing tests pass.
- New golden tests for representative encode/decode pairs.

### Phase 3 — Implement client and migrate callers  ✅ done

- `MidiNrpnClient extends BaseSynthClient` composing transport + NRPN codec.
- Expose `getSynthClient()` singleton (for non-React stores) and
  `useSynthClient()` (for components).
- Migrate `patchStore.ts` (33 calls), `synthStore.ts` (capabilities import) and
  the components that call senders: `ArpeggiatorEditor`, `LfoEditor`,
  `LfoEnvEditor`, `MatrixEditor`, `AdsrControl`.
- Route the raw paths through the client: `BreederEditor` uses
  `client.pushPatch()`, `PatchSlot` uses `client.pullPatch()`.
- Replace `App.tsx` wiring (`useMidiActions` / `useLiveMidiListener` /
  `useCapabilityQuery`) with generic client hooks. `App.tsx` and `MidiMenu.tsx`
  currently instantiate `useMidiActions` twice (two parsers); the singleton
  client collapses them to one — verify pull/push from both entry points.
- Move device UI to `midi/ui/`.
- Keep live updates as a coarse `patch.update` event; do not build the full
  semantic reducer here.

Exit criteria:

- No import of `src/midi/*` outside `src/midi/` and the app bootstrap.
- Manual smoke: push, pull, live edit, capability query.

Delivered:

- `src/midi/MidiNrpnClient.ts` — `BaseSynthClient` implementation that dispatches
  `SynthCommand`s to the NRPN senders and implements `pushPatch` / `pullPatch` /
  `queryCapabilities` over the existing transport.
- `src/midi/registerMidiSynthClient.ts` + `src/main.tsx` — registers the client
  singleton at bootstrap (idempotent).
- `src/synth/useSynthCapabilities.ts` — capability hooks moved out of `midi`;
  `src/midi/useSynthCapabilities.ts` is now a re-export shim.
- Migrated to `getSynthClient()`:
  - `patchStore.ts` (33 send calls → semantic setters)
  - `ArpeggiatorEditor`, `LfoEditor`, `LfoEnvEditor`, `MatrixEditor`,
    `AdsrControl`
  - `BreederEditor` (raw push → `pushPatch`), `PatchSlot` (raw pull → `pullPatch`)
- Capability constants/hooks repointed from `midi/*` to `params` / `synth` in
  `CarrierControls`, `OperatorPanel`, `SeqEditor`, `LfoWaveformSelector`, `App`.
- `MidiMenu` and `MidiCCTester` moved to `src/midi/ui/`.

Remaining `src/midi/*` imports outside `src/midi` (deferred to Phase 4):

- `App.tsx` — `useMidiActions`, `useLiveMidiListener` (app bootstrap wiring).
- `BreederEditor`, `PatchSlot`, `PatchManager` — `useMidiStore` /
  `usePreenFM3Midi` (device selection store) and `downloadPatchFile` /
  `loadPatchFile` (flash file I/O, to move to `src/preenfm`).
- `src/params/index.ts` — transitional facade re-exporting `preenFmConstants`.

Note: repository-wide `npm run lint` still reports pre-existing errors in
unrelated files (e.g. `AdsrControl` conditional hooks). New and migrated modules
lint clean.

### Phase 4 — Cleanup  ✅ done (with two documented deferrals)

Delivered:

- **Deleted compatibility shims**: `src/midi/midiService.ts`,
  `preenFM3Parser.ts`, `midiDevices.ts`, `capabilities.ts`,
  `useSynthCapabilities.ts`. All internal importers were repointed to
  `transport/webMidi`, `nrpn/*`, `params/*`, `synth/*`.
- **Flash I/O relocated** to `src/preenfm/flashPatch.ts`
  (`patchToFlashSynthParams`, `flashSynthParamsToPatch`, `downloadPatchFile`,
  `loadPatchFile`). `src/midi/patchSerializer.ts` is now a pure re-export shim;
  `BreederEditor`, `PatchSlot`, `PatchManager` import from `preenfm/flashPatch`.
- **`preenFmConstants.ts` relocated** from `src/midi/` to
  `src/params/preenFmConstants.ts`. `src/params` no longer imports `src/midi`;
  the dependency now flows `midi → params` (correct direction). All importers
  updated (midi, preenfm, types, tests).
- **README updated** (`src/midi/README.md`): new module layout, "add a
  parameter" workflow through `SynthCommand`/`SynthClient`, and a
  "replace the protocol" section. `TECHREADME.md` needed no change (protocol
  reference only).
- **Verified** `MidiCCTester` (`src/midi/ui/`) is the only raw-CC UI; no direct
  `sendCC`/`sendNRPN`/`patchToNRPNMessages` calls remain outside `src/midi`.

Remaining `src/midi/*` imports outside `src/midi` (all bootstrap/device UI):

- `src/main.tsx`, `src/App.tsx` — app bootstrap (`registerMidiSynthClient`,
  `useMidiActions`, `useLiveMidiListener`); explicitly allowed.
- `src/components/BreederEditor.tsx`, `src/components/mutation/PatchSlot.tsx` —
  `useMidiStore` / `usePreenFM3Midi` for reactive device selection
  (`selectedInput` / `selectedOutput`). Removing these needs a reactive
  connection-state abstraction on `SynthClient`; deferred to Phase 5.

Deferred (documented, not done):

- Physical split of `params/preenFmConstants.ts` into `params/*` (domain) and
  `midi/nrpn/addresses.ts` (wire tables). The file is now outside `midi/`, so the
  layering is correct; extracting the CC/NRPN tables is a mechanical follow-up
  with no behavior change.
- `useMidiStore` coupling in the two components above.

Verification: `tsc -b` clean, `npm test` 385 passed / 9 skipped (14 files),
`npm run build` clean.

### Phase 5 — Prove replaceability  ✅ done

Delivered:

- **`src/synth/testing/`** — protocol-agnostic test kit:
  - `LoopbackCodec` — JSON-framed `ProtocolCodec` reference implementation.
  - `FakeSynthClient` — in-memory `BaseSynthClient` that records commands and
    messages, injects device events, and returns a configured pull response.
- **`src/synth/__tests__/fakeClient.test.ts`** (10 tests) — the application
  drives the seam with **no WebMIDI**: semantic setters → commands/messages,
  connect/listPorts/disconnect, `pushPatch`, `pullPatch` via event plumbing,
  injected `capabilities` / `patch` events, codec round-trips, registry.
- **`src/synth/__tests__/scheduler.test.ts`** (4 tests) — immediate sends,
  dedupe-key coalescing (last value wins), drain, clear.
- **`src/serial/SerialCodec.ts`** — line-delimited JSON codec stub for a
  proprietary USB-serial protocol.
- **`src/serial/WebSerialTransport.ts`** — `write`/`onData`/`close` transport
  stub with a documented reader-loop TODO.
- **`doc/adding_a_protocol.md`** — step-by-step guide: implement a
  `ProtocolCodec`, extend `BaseSynthClient`, provide a transport, register it;
  plus rules of thumb and verification steps.

Verification: `tsc -b` clean, `npm test` **399 passed / 9 skipped** (16 files),
`npm run build` clean, `eslint` clean on `src/synth` and `src/serial`.

---

## 6. Verification

Run after every phase:

```sh
npm run build   # tsc -b
npm run lint
npm test
```

Additional checks:

- Golden tests for `SynthCommand → EncodedMessage[]` and
  `EncodedMessage → IncomingEvent` covering a representative subset: operator,
  LFO, step sequencer, patch push/pull, capabilities.
- Behavioral parity checklist:
  - NRPN inter-message gap (10 ms) and flush interval (50 ms).
  - Coalescing by dedupe key (last value wins).
  - Pull timeout: 500 ms idle + 10 s safety.
  - Pull subscription is installed **before** `requestPatchDump` (otherwise the
    first responses are lost).
  - Preset-name ordering: name block `[1,100-111]` must arrive before the
    overlapping envelope-curve addresses (`preenFM3Parser.ts:136-152`).
  - Capability NRPNs (`MSB=127`) are intercepted by the parser and do not count
    as patch parameters.
  - The pull listener does not filter by MIDI channel today; preserve or make the
    change explicit.
  - Capability request/reset sequencing on output/channel change.
  - `rawValue` handling in the CC→NRPN decoder (0–127, not 0–1).

---

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Queue coalescing/timing parity in `midiService.ts` | Port the queue to `scheduler.ts` first, keep golden timing tests, compare against current behavior. |
| Large `params/` rename touching many files | Dedicated commit, mechanical changes only, verified by `tsc` + tests. |
| `patchStore` calls senders from non-React code | Module singleton client preserves ordering; add a store-level test with a fake client. |
| Push/pull timeouts and capability sequencing | Move orchestration into `SynthClient` with explicit tests, not just manual smoke. |
| Uncommitted `src/utils/debug.ts` | Left untouched by this refactor. |

---

## 8. Non-goals

- Changing the wire protocol or the `Patch` shape.
- Redesigning the UI.
- Touching unrelated uncommitted work (`src/utils/debug.ts`).

---

## 8b. Progress log

| Phase | Status | Notes |
|---|---|---|
| 1a — contract | done | `src/synth/*` added, not wired |
| 1b — params | done | `src/params` facade, capability split, `calculateIMIndex` moved |
| 2a — decoder | done | `NrpnDecoder` + tests |
| 2b — transport/encode | done | `webMidi.ts`, `nrpn/encode.ts`, `midiService` shim |
| 2c — patch/live codec | done | `patchEncode`, `patchDecode`, `liveApply`, `preenfm/patchHelpers` |
| 2d — golden tests | done | 14 golden tests, tests relocated, shims documented |
| 3 — client migration | done | `MidiNrpnClient`, registry, stores/UI migrated to semantic setters |
| 4 — cleanup | done | shims deleted, flash I/O → `preenfm/`, `preenFmConstants` → `params/`, README updated; address-table split + device-store decoupling deferred |
| 5 — replaceability | done | `FakeSynthClient`+`LoopbackCodec` tests, `SerialCodec`/`WebSerialTransport` stubs, protocol guide |

Verification at the end of Phase 5: `tsc -b` clean, `npm test` 399 passed / 9
skipped (16 files), `npm run build` clean, `eslint` clean on new modules.

---

## 9. Decisions

| Decision | Choice |
|---|---|
| Base branch | `xavier-fullchange` |
| Protocol seam | Semantic methods + `ProtocolCodec` |
| First iteration scope | Full refactor (phases 1a–5) |
| Migration strategy | Re-export shim, migrate incrementally |
| Phase 1 | Split into 1a (contract only) and 1b (params extraction) |
| Incoming live edits | Coarse `patch.update` event; semantic `ParamUpdate` deferred |
| `MIDISettings` | Stays in `types/patch` (optional rename in place) |
| Capability module | Split across `params`, `synth`, `midi/nrpn` |

Implementation starts with Phase 1a (contract only) and pauses for review before
moving code.

---

## 10. USB-console backend (serial)

A second backend, `SerialSynthClient`, drives the same `SynthClient` seam over
the preenfm3 USB console (`preenfm3_usb_console.md`). MIDI remains available.

### Backend switch

`src/config.ts` exposes two constants; exactly one must be `true`:

```ts
export const USE_MIDI_DEVICE = false;
export const USE_CONSOLE_DEVICE = true;
```

`src/main.tsx` registers `MidiNrpnClient` or `SerialSynthClient` accordingly.
When console mode is active the MIDI menu, the ▲/▼ push/pull quick buttons and
the CC tester are hidden.

### Parameter addressing

`utils/genPfm3Params.mjs` regenerates `src/serial/pfm3Params.ts` from the
firmware `Pfm3ParamTable.cpp` (245 engine ordinals with `{name,min,max,step}`).
`valueToStep` / `stepToValue` convert UI floats to protocol step indices.

Run it after a firmware table change:

```sh
node utils/genPfm3Params.mjs
```

### Set / get / events / dump

- **Set**: each `SynthCommand` maps to `s <timbre> <ordinal> <step>`
  (short form of `param set`), coalesced
  per ordinal and flushed in the next tick.
- **Events**: `E <timbre> <ord> <step>` lines are parsed and applied to the
  current patch (`patch.update`).
- **Dump**: `dump <timbre>` (binary preset dump) is decoded into a `Patch`
  (algorithm, operators, matrix, LFOs, globals).
- **Timbre selection**: the six preset cards on the Preenfm3 tab are clickable;
  selecting one sets `synthStore.selectedTimbre`. On connect (timbre 1) and on
  every change, `useSerialPatchSync` sets the client timbre and loads a fresh
  `dump <timbre>` into the store.

### Known limitations (console mode)

Not addressable through the compact `s` command, so these edits are not sent:
filters, arpeggiator, mixer, master FX, program change, step-sequencer writes,
and operator phase/warp. Push (whole-patch upload) over the console is not
implemented yet. These are accepted for the first iteration.
