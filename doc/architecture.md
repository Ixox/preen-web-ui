# Architecture

This project is **PreenFM3 Web Editor** (`preenfm-web`): a browser-based editor for
the [PreenFM3](https://github.com/Ixox/preenfm3) FM synthesizer. It lets you build
and tweak patches (algorithms, operators, envelopes, LFOs, modulation matrix,
filters, arpeggiator, note curves, effects), save/load `.patch` and `.bnk` files,
breed patches with a genetic algorithm, browse a community patch library, and
push/pull the current patch to/from the hardware in real time.

Stack: React 19 + TypeScript, Vite, Zustand (+ Immer), styled-components, MUI,
D3 (algorithm diagrams), i18next, Vitest.

---

## 1. Big picture

```
┌──────────────────────────────────────────────────────────────┐
│  UI (src/screens, src/components, src/theme)                  │
│  reads/writes state through stores and semantic client methods │
└───────────────┬──────────────────────────────────────────────┘
                │
┌───────────────▼──────────────────────────────────────────────┐
│  State (src/stores)  — Zustand                                   │
│  patchStore, synthStore, workspaceStore, mutationStore,          │
│  authStore, uiStore, userTablesStore, spectrogramBridge          │
└───────────────┬──────────────────────────────────────────────┘
                │  semantic calls (setLfoParam, pushPatch, …)
┌───────────────▼──────────────────────────────────────────────┐
│  Communication seam (src/synth) — protocol-agnostic              │
│  BaseSynthClient + ProtocolCodec + MessageScheduler              │
└────────┬───────────────────────────────────┬──────────────────┘
         │                                   │
┌────────▼─────────────┐          ┌──────────▼───────────────────┐
│ MIDI backend         │          │ Console (serial) backend      │
│ src/midi             │          │ src/serial                    │
│ NRPN/CC over WebMIDI │          │ USB console over WebSerial    │
└──────────────────────┘          └───────────────────────────────┘
```

**Communication is deliberately separate from the rest of the app.** The UI and
stores never speak MIDI or serial directly. They call semantic methods on a
`BaseSynthClient`; the active backend encodes them for the wire. Two backends
exist and share the same seam:

- **MIDI/NRPN** (`src/midi/`) — the original path, using the Web MIDI API.
- **USB console / serial** (`src/serial/`) — the current default, using WebSerial.

Which one is active is chosen in `src/config.ts` (`USE_MIDI_DEVICE` /
`USE_CONSOLE_DEVICE`, exactly one `true`). `src/main.tsx` registers the matching
client at bootstrap. This is what makes it possible to change the protocol
without touching the UI, stores or domain model. See
[`doc/midi_separation.md`](midi_separation.md) and
[`doc/adding_a_protocol.md`](adding_a_protocol.md) for the full design and the
step-by-step guide to adding a third backend.

### Core domain type

`Patch` (`src/types/patch.ts`) is the central object: algorithm, 6 operators,
12-row modulation matrix, LFOs, LFO envelopes, step sequencers, filters,
arpeggiator, note curves, global effects and MIDI settings. Everything in the
editor is a view over the current patch.

---

## 2. Folder map (`src/`)

| Folder | What it does |
|---|---|
| `src/` root | `main.tsx` bootstraps i18n and registers the synth backend; `App.tsx` holds navigation, top bar, and screen switching; `config.ts` selects the backend; `i18n.ts` sets up i18next. |
| `src/screens/` | Top-level pages shown by the navigation tabs. Thin composition layers. |
| `src/components/` | Reusable UI components and editors (see §3). |
| `src/components/fmEngine/` | Patch/operator editing widgets: algorithm selector, operator panel, carrier controls, modulation indexes. |
| `src/components/modulations/` | LFO, LFO-envelope, step-sequencer, matrix, filter, arpeggiator, note-curve editors. |
| `src/components/knobs/` | Low-level rotary `KnobBase`, `SliderBase` and drag math (`knobDrag.ts`). Used everywhere. |
| `src/components/mutation/` | Patch slots for the mutation/breeder sources. |
| `src/stores/` | Zustand stores — the app's mutable state. |
| `src/navigation/` | Tab registry and engine → tab associations (`tabs.ts`), plus `useVisibleTabs` to resolve visible tabs from backend/connection/engine. |
| `src/rompler/` | Rompler helpers: `wavParse.ts` (dependency-free RIFF/WAVE PCM decoder preserving the true sample rate), `wavDecode.ts` (WAV → normalized per-channel samples), `samplePlot.ts` (min/max downsampling for plotting), `sampleOps.ts` (per-channel normalization, exponential fade ramps, cut/keep, anti-aliased mono/32 kHz/16-bit WAV conversion and push-ready helpers) and `playback.ts` (Web Audio mono/stereo preview). |
| `src/synth/` | Protocol-agnostic communication seam: `SynthClient`, `ProtocolCodec`, scheduler, events, React hooks, test fakes. |
| `src/midi/` | MIDI/NRPN backend: transport, NRPN encode/decode, patch serialization, capabilities, MIDI-specific UI. |
| `src/serial/` | USB-console backend: serial connection, console protocol, parameter table, parsing, patch sync hooks. |
| `src/params/` | Protocol-neutral enums, ranges, scaling, firmware constants and the capability model. No wire addresses should leak out of here. |
| `src/algo/` | The 32 FM algorithm definitions plus SVG rendering and IM-index math. |
| `src/types/` | Domain TypeScript types (`patch`, `adsr`, `lfo`, `modulation`, `waveform`, `community`, …). |
| `src/api/` | HTTP client and auth/community endpoints for the patch-sharing backend. |
| `src/theme/` | Dark/light themes, global styles, fonts, layout widths, theme store/toggle. |
| `src/utils/` | Pure helpers: genetic algorithm, envelope curves, waveform sampling, patch names, file manager, debug. |
| `src/locales/` | `en/` and `fr/` translation JSON. |
| `src/assets/` | Static CSS and images. |

Other top-level folders:

| Folder | What it does |
|---|---|
| `doc/` | Architecture and protocol design notes (this file). |
| `utils/` | Build/dev helper scripts, e.g. `genPfm3Params.mjs` regenerates the serial parameter table. |
| `public/` | Static assets served as-is. |
| `copilot/` | Older architecture notes (kept for reference). |

---

## 3. Screens (navigation tabs)

Defined in `src/App.tsx`. The active tab is local state (`currentScreen`); most
screens unmount when switched away, except `PreenTools` which stays mounted to
preserve state.

| Tab | File | Contents |
|---|---|---|
| **Preenfm3** (console) | `screens/console/Preenfm3Console.tsx` | USB-console view: preset cards (timbre selection), status/stats, meters, log, screenshot. Shown when console mode is active. |
| **SD card** | `screens/SdCardScreen.tsx` | Four sub-menus over the device SD card, each with Push (one or more local files), Pull (download the selected files), Rename (single file, base name only — the tab's extension is kept) and Delete (confirmation, local backup pulled first). **Banks** lists `.BNK` in `0:/pfm3`, **Firmware** lists `.bin` in `0:/` (the card root, where the bootloader looks), **DX7 Sysex** lists `.syx` in `0:/pfm3/DX7`, **Scala** lists `.scl` in `0:/pfm3/scala`. Multi-select is supported for Pull and Delete; Rename needs exactly one file. Console-only. |
| **User** | `screens/UserCurves.tsx` | Editor for user oscillator tables and envelope curves, plus built-in waveforms. Uses the serial backend to dump/push tables. |
| **Patch** | `screens/PatchEditor.tsx` | FM engine: algorithm selector, algorithm graph, carrier controls, modulation indexes, operator tabs/panels, filter. |
| **Modulations** | `screens/modulationsEditor.tsx` | Grid of LFOs, LFO envelopes, step sequencers, modulation matrix, two note-curve editors. |
| **Arp** | `screens/ArpFilterEditor.tsx` | Arpeggiator editor (wraps `ArpeggiatorEditor`). |
| **Rompler** | `screens/RomplerEditor.tsx` | Single-sample editor shown when the selected instrument engine is `ROMP`: WAV import (mono/stereo only), stacked per-channel waveform plots with drag selection, editable 8-char name, Undo/Cut/Keep/Zoom/Reset view, exponential Ramp up/down, anti-aliased mono/32 kHz 16-bit conversion, Web Audio preview, and Push (uploads the converted sample to `0:/samples/<NAME>.wav` over the USB console). Push and import-from-device show a status popup with a transfer progress bar. |
| **Effects** | `screens/EffectsEditor.tsx` | Placeholder/empty effects screen. |
| **Tools** | `screens/PreenTools.tsx` | Patch save/load, bank organizer, spectrogram, 4-slot rack, genetic breeder. Hidden in console mode. |
| **Community** | `screens/CommunityScreen.tsx` | Browse/search/publish community patches, auth, comments. Hidden in console mode. |

`EffectsEditor` is not in the visible tab order and is effectively unused.

### Engine → tab visibility

Which tabs are shown depends on the selected instrument's engine (the preset
`field`, e.g. `PFM3` or `ROMP`) and on the connection state. This is declared
declaratively in `src/navigation/tabs.ts`:

- `TAB_ORDER` — display order of every tab.
- `TAB_META` — per-tab metadata (`labelKey`, `always`, `midiOnly`, `consoleOnly`,
  `plunge`, `keepMounted`).
- `ENGINE_TABS` — **the only place to edit engine ↔ tab associations**:

```ts
export const ENGINE_TABS: Record<EngineId, AppScreen[]> = {
  PFM3: ['user', 'patch', 'modulations', 'arp'],
  ROMP: ['rompler'],
};
```

`src/navigation/useVisibleTabs.ts` resolves the visible tabs from the backend,
connection and selected engine (`visibleTabsFor` is a pure, tested helper).
Rules: the Preenfm3 console tab is always shown; disconnected states show only
that tab; MIDI mode assumes `PFM3`; Tools/Community are MIDI-only; the SD card
tab (id `banks`) is console-only (shown second, right after the console,
whenever the console is connected). To add an engine, add an `EngineId` and an
`ENGINE_TABS` entry; to
add a tab, add it to `TAB_ORDER`, `TAB_META`, and the relevant `ENGINE_TABS`
arrays, then render it in `App.tsx`.

---

## 4. UI components and their files

### Shell / global

| Component | File | Purpose |
|---|---|---|
| `App` | `App.tsx` | Layout, nav tabs, top bar (MIDI menu, push/pull buttons, audio toggle), screen routing. |
| `HamburgerMenu` | `components/HamburgerMenu.tsx` | Settings menu: theme, language, content width, fonts, starfield. |
| `ThemeToggle` | `theme/ThemeToggle.tsx` | Dark/light switch. |
| `LanguageToggle` | `components/LanguageToggle.tsx` | EN/FR switch. |
| `StyledSelect` | `components/StyledSelect.tsx` | Themed `<select>` used across editors. |
| `StarfieldCanvas` | `components/StarfieldCanvas.tsx` | Animated background, reacts to audio bands. |
| `SplashScreen` | `components/SplashScreen.tsx` | Startup splash. |
| `SlowRequestBanner` | `components/SlowRequestBanner.tsx` | Banner shown while a slow request is in flight. |

### Patch / FM engine (`components/fmEngine/`)

| Component | File | Purpose |
|---|---|---|
| `FMSynthProvider` / `useFMSynthContext` | `FMSynthContext.tsx` | Context for selected operator/link highlight shared by the patch screen. |
| `FMAlgorithmSelector` | `FMAlgorithmSelector.tsx` | Choose among the 32 algorithms. |
| `AlgorithmVisualization` | `AlgorithmVisualization.tsx` | D3/SVG routing graph for the current algorithm. |
| `OperatorPanel` | `OperatorPanel.tsx` | Full editor for one operator (waveform, frequency, envelope, tracking, shapes). |
| `CarrierControls` | `CarrierControls.tsx` | Per-carrier volume/pan plus timbre/engine/play-mode globals. |
| `ModulationIndexesEditor` | `ModulationIndexesEditor.tsx` | IM1–IM6 amounts and velocity per modulation link. |
| `FrequencyControl` | `FrequencyControl.tsx` | Fixed/keyboard frequency ratio control. |
| `ParameterKnob` / `ParameterSlider` | `ParameterKnob.tsx`, `ParameterSlider.tsx` | Older generic parameter controls (mostly superseded by `KnobBase`). |
| `WaveformSelector` | `WaveformSelector.tsx` | Standalone waveform picker. |
| `operator/AdsrControl` | `operator/AdsrControl.tsx` | ADSR envelope editor for an operator. |
| `operator/OscWaveformPlot` | `operator/OscWaveformPlot.tsx` | Renders the operator's waveform. |
| `operator/KeyboardTrackingSelect` | `operator/KeyboardTrackingSelect.tsx` | Keyboard tracking selection. |
| `operator/ShapeSelector` | `operator/ShapeSelector.tsx` | Operator curve/shape selection. |
| `operator/WaveformSelector` | `operator/WaveformSelector.tsx` | Operator waveform selection (operator-specific variant). |
| barrel | `index.ts` | Re-exports fmEngine components. |

### Modulation editors (`components/modulations/`)

| Component | File | Purpose |
|---|---|---|
| `LfoEditor` | `LfoEditor.tsx` | 3 LFOs: shape, frequency/clock, bias, phase, key sync. |
| `LfoWaveformSelector` | `LfoWaveformSelector.tsx` | LFO shape picker with previews. |
| `LfoEnvEditor` | `LfoEnvEditor.tsx` | 2 LFO envelopes (ADSR + Silence-Attack-Release with loop modes). |
| `EnvelopeVisualizer` | `EnvelopeVisualizer.tsx` | Interactive SVG envelope graph. |
| `SeqEditor` | `SeqEditor.tsx` | 2 step sequencers (BPM, gate, sync, clock division). |
| `StepGridEditor` | `StepGridEditor.tsx` | The 16-step grid widget with per-step modes. |
| `SyncBpmControls` | `SyncBpmControls.tsx` | Shared sync/BPM control group. |
| `MatrixEditor` | `MatrixEditor.tsx` | 12-row modulation matrix (source, 2 destinations, amount). |
| `FilterEditor` | `FilterEditor.tsx` | Filter 1/2 type and parameters. |
| `ArpeggiatorEditor` | `ArpeggiatorEditor.tsx` | Arpeggiator: clock, BPM, direction, octave, pattern, division, duration, latch. |
| `NoteCurveEditor` | `NoteCurveEditor.tsx` | One note curve (before/break/after, type). |
| `NoteCurveVisualizer` | `NoteCurveVisualizer.tsx` | SVG plot of a note curve. |
| barrel | `index.ts` | Re-exports modulation components. |

### Patch management / tools (`components/`)

| Component | File | Purpose |
|---|---|---|
| `PatchManager` (`PatchSavePanel`, `BankOrganizerPanel`) | `PatchManager.tsx` | Save/load `.patch`; load/export `.bnk` banks; bank organizer. |
| `ReorderingComponent` | `ReorderingComponent.tsx` | Drag-and-drop reorderer for the 128 bank presets. |
| `PatchSlotRack` | `PatchSlotRack.tsx` | 4 temporary patch memory slots (capture/recall/send to breeder). |
| `BreederEditor` | `BreederEditor.tsx` | Genetic breeder: parents, mutation rate, generate children, listen/promote/save. |
| `mutation/PatchSlot` | `mutation/PatchSlot.tsx` | A parent slot: load `.patch`, pull from hardware, clear. |
| `PreenSpectrogram` | `PreenSpectrogram.tsx` | Microphone spectrogram (FFT + Magma colormap) and audio band feed. |

### Community / auth (`components/` + `screens/CommunityScreen.tsx`)

| Component | File | Purpose |
|---|---|---|
| `CommunityScreen` | `screens/CommunityScreen.tsx` | List/search/filter published patches, tags, pagination. |
| `PatchDetailModal` | `components/PatchDetailModal.tsx` | Patch detail, comments, load into editor. |
| `PublishPatchModal` | `components/PublishPatchModal.tsx` | Publish the current patch with metadata/tags. |
| `AuthModal` | `components/AuthModal.tsx` | Login/register dialog. |
| `UserBadge` | `components/UserBadge.tsx` | Logged-in user menu / auth entry point. |

### Console-specific (`screens/console/`)

| Component | File | Purpose |
|---|---|---|
| `Preenfm3Console` | `Preenfm3Console.tsx` | USB-console dashboard: presets/timbres, status, meters, log, screenshot. |
| barrel | `index.ts` | Re-exports it. |

---

## 5. State stores (`src/stores/`)

| Store | File | Owns |
|---|---|---|
| `usePatchStore` | `patchStore.ts` | Current patch, per-field update actions, load/save, live send through the synth client. Most editing goes here. |
| `useSynthStore` | `synthStore.ts` | Connection capabilities, firmware version, connection type, `selectedTimbre` (1–6). |
| `useWorkspaceStore` | `workspaceStore.ts` | Cross-tab state: breeder parents A/B and 4 shared patch slots. |
| `useMutationStore` | `mutationStore.ts` | Two source patches + interpolation factor; produces an interpolated patch. |
| `useAuthStore` | `authStore.ts` | JWT user session, login/register/logout, session restore. |
| `useUIStore` | `uiStore.ts` | Starfield, content width, fonts, knob drag mode, slow-request flag. |
| `useUserTablesStore` | `userTablesStore.ts` | Cached user oscillator/envelope tables from the serial console. |
| `useRomplerStore` | `romplerStore.ts` | In-memory Rompler sample (name, per-channel samples, sample rate). Mono or stereo. Not persisted. |
| `useSpectrogramBridge` | `spectrogramBridge.ts` | Audio-listening state and audio band energies (hot-path mutable object). |

---

## 6. Communication seam (`src/synth/`)

| File | Responsibility |
|---|---|
| `types.ts` | `SynthPort`, `SynthState`, `SynthCommand`, `EncodedMessage`, `PushOptions`, enums. |
| `ProtocolCodec.ts` | Interface: `encode`, `decode`, `encodePatch`, `decodePatch`. |
| `SynthClient.ts` | `BaseSynthClient` — ~60 semantic setters, `pushPatch`, `pullPatch`, event subscription. |
| `scheduler.ts` | `MessageScheduler` — pacing, dedupe/coalescing, drain. |
| `events.ts` | `IncomingEvent` union (`patch.update`, `capabilities`, `patch`). |
| `createSynthClient.ts` | Singleton registry: `registerSynthClient` / `getSynthClient`. |
| `capabilities.ts` | `sanitizeUnsupportedDestinations` (drops destinations firmware can't do). |
| `useSynthClient.ts`, `useSynthEvents.ts`, `useSynthCapabilities.ts` | React hooks / capability selectors. |
| `testing/` | `FakeSynthClient`, `LoopbackCodec` — in-memory test kit, no WebMIDI. |

Flow for an edit: UI → `patchStore` action → semantic setter on the client →
`SynthCommand` → codec `encode` → scheduler → transport. Incoming data goes
transport → codec `decode` → `IncomingEvent` → store/UI.

### MIDI backend (`src/midi/`)

| Area | Files |
|---|---|
| Client | `MidiNrpnClient.ts`, `registerMidiSynthClient.ts` |
| Transport | `transport/webMidi.ts` (devices, send queue, listeners, forwarding) |
| NRPN | `nrpn/encode.ts`, `decode.ts`, `patchEncode.ts`, `patchDecode.ts`, `liveApply.ts`, `capabilities.ts` |
| Hooks | `usePreenFM3Midi.ts` (device-selection store), `useMidiActions.ts` (push/pull orchestration), `liveMidiListener.ts` |
| Reference | `preenFM3MidiMap.ts`, `patchSerializer.ts` (shim), `README.md`, `TECHREADME.md` |
| UI | `ui/MidiMenu.tsx`, `ui/MidiCCTester.tsx` |

### Console backend (`src/serial/`)

| File | Responsibility |
|---|---|
| `SerialSynthClient.ts` | `BaseSynthClient` over the USB console (`s <timbre> <ord> <step>`, `dump`, `E` events). |
| `registerSerialSynthClient.ts` | Registers it at bootstrap. |
| `Preenfm3Serial.ts` | Low-level connection, command queue, screenshot/meters/presets, log. |
| `WebSerialTransport.ts` | Reference WebSerial transport (stub). |
| `SerialCodec.ts` | Line-delimited JSON reference codec (stub). |
| `preenfm3Parse.ts` | Parsers for console output (KV, presets, events, tables, meters). |
| `pfm3Params.ts` | Auto-generated firmware parameter table (ordinals, ranges, steps). Regenerate with `node utils/genPfm3Params.mjs`. |
| `usePreenfm3Serial.ts` | React hook over the serial connection. |
| `useSerialPatchSync.ts` | Applies `E` events and reloads a `dump` on connect/timbre change. |
| `useConsolePresets.ts` | Preset list for the console header. |
| `ByteQueue.ts`, `wavImport.ts`, `waveOps.ts`, `envOps.ts`, `fft.ts` | Buffering, WAV import, waveform/envelope ops, FFT for the user-curve editor. |

Known console-mode limitations are documented at the end of
[`doc/midi_separation.md`](midi_separation.md) §10 (some edits are not sent, push
not implemented).

---

## 7. Other supporting modules

| Area | Files | Notes |
|---|---|---|
| Algorithms | `algo/allAlgorithms.ts`, `algorithms.static.ts`, `renderAlgoSvg.ts`, `imIndex.ts` | 32 algorithm definitions, SVG rendering, IM index calculation. |
| Params | `params/preenFmConstants.ts`, `params/capabilities.ts`, `params/index.ts` | Protocol-neutral constants/ranges + firmware capability model. |
| Types | `types/*.ts` | Domain types only; must not import wire/protocol code. |
| API | `api/apiClient.ts`, `authApi.ts`, `communityApi.ts` | Bearer-token HTTP client with silent refresh; auth and community endpoints. |
| Theme | `theme/theme.ts`, `themeStore.ts`, `GlobalStyles.ts`, `fonts.ts`, `layout.ts`, `ThemeToggle.tsx` | Theming and appearance. |
| Utils | `utils/geneticAlgorithm.ts`, `envelopeCurve.ts`, `waveformSamples.ts`, `waveformUtils.ts`, `patchNameUtils.ts`, `patchManager.js`, `cn.ts`, `debug.ts` | Pure helpers (genetic engine, curves, waveforms, naming, classnames, debug logging). |

---

## 8. Where to look for common changes

| I want to… | Start here |
|---|---|
| Add/change an editor control | The matching component in `components/`, its store action in `stores/patchStore.ts`. |
| Add a parameter sent to the synth | `synth/types.ts` (`SynthCommand`) → `synth/SynthClient.ts` setter → backend encoder (`midi/nrpn/encode.ts` and/or `serial/SerialSynthClient.ts`). See `src/midi/README.md`. |
| Change the MIDI protocol mapping | `midi/nrpn/*`, `midi/transport/webMidi.ts`, `params/preenFmConstants.ts`. |
| Change the console protocol | `serial/SerialSynthClient.ts`, `serial/Preenfm3Serial.ts`, `serial/pfm3Params.ts`. |
| Add a backend | Implement `ProtocolCodec` + `BaseSynthClient`, register it, flip `config.ts`. See `doc/adding_a_protocol.md`. |
| Change the patch binary/file format | `preenfm/flashPatch.ts`, `preenfm/patchHelpers.ts`; see `PATCH_MANAGEMENT.md`. |
| Change FM algorithms / graph | `algo/`. |
| Change theme, fonts, layout | `theme/`, `stores/uiStore.ts`. |
| Add a translation | `locales/en/translation.json`, `locales/fr/translation.json`. |
| Change community/auth behavior | `api/`, `stores/authStore.ts`, `screens/CommunityScreen.tsx`. |
| Understand the MIDI/console split | `doc/midi_separation.md`. |

---

## 9. Tests

Vitest, colocated in `__tests__/` next to their modules:

- `midi/nrpn/__tests__/` — encode/decode, patch encode/decode, golden round-trips, live apply.
- `midi/transport/__tests__/` — WebMIDI transport, queue.
- `synth/__tests__/` — fake client, scheduler.
- `serial/__tests__/` — parsers, param table, FFT, wave/env ops, serial client.
- `stores/__tests__/`, `utils/__tests__/`, `components/__tests__/` — store logic and helpers.

Run with `npm test` (or `npm run test:ui`). Build/typecheck with `npm run build`,
lint with `npm run lint`.
