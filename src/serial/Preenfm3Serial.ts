import { ByteQueue } from './ByteQueue';
import type { SerialPort } from './webSerial';
import { BUILTIN_WAVE_MAX, isBuiltinWaveTarget } from './wavImport';
import { debugLog } from '../utils/debug';
import { describeParam } from './pfm3Params';
import {
  decodeRawShot,
  decodeRleShot,
  parseEventLine,
  parseKV,
  parseMeters,
  parsePresetHeader,
  parsePresetRecords,
  parsePresets,
  parseUserTableBody,
  parseUserTableHeader,
  type KV,
  type MeterReading,
  type ParamEvent,
  type PresetEntry,
  type UserTableDump,
  type UserTableKind,
} from './preenfm3Parse';

export const SHOT_W = 240;
export const SHOT_H = 320;
export const SHOT_BYTES = SHOT_W * SHOT_H * 2;
const LONG_MS = 3600000;
const MAX_LOG_ENTRIES = 2000;
const PREFILTER = [{ usbVendorId: 0x0483, usbProductId: 0x5723 }];

const encoder = new TextEncoder();

export type LogLevel = '' | 'ok' | 'warn' | 'err';
export type ConnLevel = 'muted' | 'ok' | 'err';

export interface LogEntry {
  text: string;
  level: LogLevel;
}

export interface ScreenshotData {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

export interface Preenfm3Snapshot {
  connected: boolean;
  busy: boolean;
  connectionLabel: string;
  connectionLevel: ConnLevel;
  log: LogEntry[];
  status: KV[];
  stats: KV[];
  presets: PresetEntry[];
  screenshot: ScreenshotData | null;
  meters: MeterReading[];
}

export interface Preenfm3SerialEvents {
  log: LogEntry;
  connection: { label: string; level: ConnLevel };
  busy: boolean;
  status: KV[];
  stats: KV[];
  presets: PresetEntry[];
  screenshot: ScreenshotData;
  paramEvent: ParamEvent;
  meters: MeterReading[];
}

type Listener<K extends keyof Preenfm3SerialEvents> = (payload: Preenfm3SerialEvents[K]) => void;

interface PendingEntry {
  lines: string[];
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

interface ShotEntry {
  resolve: () => void;
  reject: (err: Error) => void;
}

type ShotState = 'header' | 'body' | 'rle' | 'trailer' | null;

interface DumpEntry {
  target: number;
  count: number;
  kind: UserTableKind | null;
  body: Uint8Array | null;
  resolve: (dump: UserTableDump) => void;
  reject: (err: Error) => void;
}

interface PushEntry {
  target: number;
  bytes: number;
  kind: UserTableKind;
  body: Uint8Array;
  resolve: () => void;
  reject: (err: Error) => void;
}

type PushState = 'header' | 'done' | null;

type DumpState = 'header' | 'body' | 'trailer' | null;

export interface PresetDumpResult {
  timbre: number;
  records: { ordinal: number; step: number }[];
}

interface PresetDumpEntry {
  timbre: number;
  count: number;
  records: { ordinal: number; step: number }[] | null;
  resolve: (result: PresetDumpResult) => void;
  reject: (err: Error) => void;
}

type PresetDumpState = 'header' | 'body' | 'trailer' | null;

export function isSerialSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    'serial' in navigator &&
    typeof window !== 'undefined' &&
    window.isSecureContext
  );
}

/**
 * Framework-agnostic Web Serial client for the preenfm3 text console.
 * Ported 1:1 from the standalone preenfm3-console.html page.
 */
export class Preenfm3Serial {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private queue: ByteQueue | null = null;
  private connected = false;
  private busy = false;
  private disconnecting = false;
  private disconnectPromise: Promise<void> | null = null;
  private session = 0;
  private cmdChain: Promise<unknown> = Promise.resolve();
  private pending: PendingEntry | null = null;
  private shotReq: ShotEntry | null = null;
  private shotState: ShotState = null;
  private shotTimer: ReturnType<typeof setTimeout> | null = null;
  private dumpReq: DumpEntry | null = null;
  private dumpState: DumpState = null;
  private dumpTimer: ReturnType<typeof setTimeout> | null = null;
  private pushReq: PushEntry | null = null;
  private pushState: PushState = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  private presetReq: PresetDumpEntry | null = null;
  private presetState: PresetDumpState = null;
  private presetTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<keyof Preenfm3SerialEvents, Set<(payload: unknown) => void>>();
  private detachDisconnect: (() => void) | null = null;

  // Persisted state so a remounting consumer can resync.
  private logEntries: LogEntry[] = [];
  private connLabel = 'Not connected';
  private connLevel: ConnLevel = 'muted';
  private statusKV: KV[] = [];
  private statsKV: KV[] = [];
  private presetsList: PresetEntry[] = [];
  private screenshotData: ScreenshotData | null = null;
  private metersList: MeterReading[] = [];

  get isConnected(): boolean {
    return this.connected;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  getSnapshot(): Preenfm3Snapshot {
    return {
      connected: this.connected,
      busy: this.busy,
      connectionLabel: this.connLabel,
      connectionLevel: this.connLevel,
      log: this.logEntries,
      status: this.statusKV,
      stats: this.statsKV,
      presets: this.presetsList,
      screenshot: this.screenshotData,
      meters: this.metersList,
    };
  }

  on<K extends keyof Preenfm3SerialEvents>(
    event: K,
    listener: Listener<K>,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const fn = listener as (payload: unknown) => void;
    set.add(fn);
    return () => {
      set?.delete(fn);
    };
  }

  private emit<K extends keyof Preenfm3SerialEvents>(
    event: K,
    payload: Preenfm3SerialEvents[K],
  ): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const listener of set) listener(payload);
  }

  /** Clear the persisted console log. */
  clearLog(): void {
    this.logEntries = [];
  }

  private log(text: string, level: LogLevel = ''): void {
    const entry: LogEntry = { text, level };
    this.logEntries = [...this.logEntries, entry];
    if (this.logEntries.length > MAX_LOG_ENTRIES) {
      this.logEntries = this.logEntries.slice(this.logEntries.length - MAX_LOG_ENTRIES);
    }
    this.emit('log', entry);
  }

  private setConn(label: string, level: ConnLevel): void {
    this.connLabel = label;
    this.connLevel = level;
    this.emit('connection', { label, level });
  }

  private setBusy(value: boolean): void {
    this.busy = value;
    this.emit('busy', value);
  }

  private setStatus(lines: KV[]): void {
    this.statusKV = lines;
    this.emit('status', lines);
  }

  private setStats(lines: KV[]): void {
    this.statsKV = lines;
    this.emit('stats', lines);
  }

  private setPresets(items: PresetEntry[]): void {
    this.presetsList = items;
    this.emit('presets', items);
  }

  private setScreenshot(data: ScreenshotData): void {
    this.screenshotData = data;
    this.emit('screenshot', data);
  }

  private setMeters(items: MeterReading[]): void {
    this.metersList = items;
    this.emit('meters', items);
  }

  // ── Commands ───────────────────────────────────────────────────────────────

  private async sendLine(cmd: string, quiet = false): Promise<void> {
    if (!this.connected || !this.writer) throw new Error('not connected');
    if (!quiet) debugLog(`🖥️ CONSOLE TX: ${cmd}`);
    await this.writer.write(encoder.encode(cmd + '\n'));
  }

  private rawCommand(cmd: string, timeoutMs?: number, quiet = false): Promise<string[]> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      const entry: PendingEntry = { lines: [], resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        if (this.pending === entry) {
          this.pending = null;
          reject(new Error('timeout'));
        }
      }, timeoutMs || 3000);
      this.pending = entry;
      this.sendLine(cmd, quiet).catch((e: Error) => {
        if (this.pending === entry) this.pending = null;
        if (entry.timer) clearTimeout(entry.timer);
        reject(e);
      });
    });
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const run = () => fn();
    const p = this.cmdChain.then(run, run);
    this.cmdChain = p.then(
      () => undefined,
      () => undefined,
    );
    return p;
  }

  async runTextCommand(cmd: string, quiet = false): Promise<KV[] | void> {
    if (!this.connected) return;
    if (!quiet && this.busy) {
      this.log('Busy.', 'warn');
      return;
    }
    this.setBusy(true);
    const key = cmd.trim().toLowerCase();
    try {
      if (!quiet) this.log('> ' + cmd);
      const lines = await this.withLock(() => this.rawCommand(cmd));
      const hasError = lines.some((line) => line.startsWith('ERR '));
      if (!quiet) {
        for (const line of lines) this.log(line, line.startsWith('ERR ') ? 'err' : '');
      } else if (hasError) {
        for (const line of lines) this.log(line, 'err');
      }
      if (!hasError) {
        if (key === 'status' || key === 't') {
          const kv = parseKV(lines);
          this.setStatus(kv);
          return kv;
        }
        if (key === 'stats' || key === 'u') {
          const kv = parseKV(lines);
          this.setStats(kv);
          return kv;
        }
      }
    } catch (e) {
      const err = e as Error;
      this.log(`Command "${cmd}" failed: ${err.message}`, 'err');
      if (err.message === 'timeout') this.log('Reconnect recommended.', 'warn');
    } finally {
      this.setBusy(false);
    }
  }

  async loadPresets(cmd = 'dump 10'): Promise<void> {
    if (!this.connected) return;
    // Serialised by withLock; do not bail on `busy` so the connect-time dump
    // and the timbre dump can queue behind each other.
    this.setBusy(true);
    try {
      const lines = await this.withLock(() => this.rawCommand(cmd));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) {
        this.log(err, 'err');
        return;
      }
      this.setPresets(parsePresets(lines));
    } catch (e) {
      const err = e as Error;
      this.log('Preset list failed: ' + err.message, 'err');
      if (err.message === 'timeout') this.log('Reconnect recommended.', 'warn');
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Poll per-instrument output meters (`dump 13`). Quiet and non-busy so it can
   * run on a fast timer without blocking user commands. Missing instruments are
   * simply absent from the emitted list.
   */
  async pollMeters(): Promise<void> {
    if (!this.connected) return;
    try {
      const lines = await this.withLock(() => this.rawCommand('dump 13', 2000, true));
      // On error (e.g. target unsupported) clear to empty so meters don't freeze.
      if (lines.some((line) => line.startsWith('ERR '))) {
        this.setMeters([]);
        return;
      }
      this.setMeters(parseMeters(lines));
    } catch {
      // Silent: meter polling is best-effort.
    }
  }

  // ── Screenshot ─────────────────────────────────────────────────────────────

  private clearShot(): ShotEntry | null {
    if (this.shotTimer !== null) {
      clearTimeout(this.shotTimer);
      this.shotTimer = null;
    }
    const req = this.shotReq;
    this.shotReq = null;
    this.shotState = null;
    return req;
  }

  private succeedShot(): void {
    const req = this.clearShot();
    if (req) req.resolve();
  }

  private failShot(err: Error): void {
    const req = this.clearShot();
    if (req) req.reject(err);
  }

  private rawShot(cmd: string): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.shotReq = { resolve, reject };
      this.shotState = 'header';
      this.shotTimer = setTimeout(() => this.failShot(new Error('timeout')), 15000);
      this.sendLine(cmd).catch((e: Error) => this.failShot(e));
    });
  }

  async takeScreenshot(compressed = true): Promise<void> {
    if (!this.connected) return;
    if (this.busy) {
      this.log('Busy.', 'warn');
      return;
    }
    this.setBusy(true);
    const cmd = compressed ? 'pc' : 'ps';
    this.log('> ' + cmd);
    try {
      await this.withLock(() => this.rawShot(cmd));
      this.log('Screenshot: ' + (compressed ? 'compressed' : 'raw'), 'ok');
    } catch (e) {
      const err = e as Error;
      this.log('Screenshot failed: ' + err.message, 'err');
      await this.disconnect();
      this.log('Reconnect before trying again.', 'warn');
    } finally {
      this.setBusy(false);
    }
  }

  // ── User table dump ─────────────────────────────────────────────────────────

  private clearDump(): DumpEntry | null {
    if (this.dumpTimer !== null) {
      clearTimeout(this.dumpTimer);
      this.dumpTimer = null;
    }
    const req = this.dumpReq;
    this.dumpReq = null;
    this.dumpState = null;
    return req;
  }

  private succeedDump(): void {
    const req = this.clearDump();
    if (!req) return;
    if (!req.body || req.kind === null) {
      req.reject(new Error('incomplete dump'));
      return;
    }
    req.resolve(parseUserTableBody(req.body, req.count, req.kind, req.target));
  }

  private failDump(err: Error): void {
    const req = this.clearDump();
    if (req) req.reject(err);
  }

  private rawDump(target: number): Promise<UserTableDump> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.dumpReq = { target, count: 0, kind: null, body: null, resolve, reject };
      this.dumpState = 'header';
      this.dumpTimer = setTimeout(() => this.failDump(new Error('timeout')), 10000);
      this.sendLine(`dump ${target}`).catch((e: Error) => this.failDump(e));
    });
  }

  /**
   * Dump a user oscillator/envelope table over the serial console.
   * `target` is 21..26 (osc) or 31..34 (env).
   */
  async dumpUserTable(target: number): Promise<UserTableDump> {
    if (!this.connected) throw new Error('not connected');
    // Do not bail on `busy`: the console may still be running its connect-time
    // commands. `withLock` serialises us behind them.
    this.setBusy(true);
    try {
      const dump = await this.withLock(() => this.rawDump(target));
      return dump;
    } finally {
      this.setBusy(false);
    }
  }

  // ── User table push ─────────────────────────────────────────────────────────

  private clearPush(): PushEntry | null {
    if (this.pushTimer !== null) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    const req = this.pushReq;
    this.pushReq = null;
    this.pushState = null;
    return req;
  }

  private succeedPush(): void {
    const req = this.clearPush();
    if (req) req.resolve();
  }

  private failPush(err: Error): void {
    const req = this.clearPush();
    if (req) req.reject(err);
  }

  private rawPush(target: number, body: Uint8Array, bytes: number, kind: UserTableKind): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.pushReq = { target, bytes, kind, body, resolve, reject };
      this.pushState = 'header';
      this.pushTimer = setTimeout(() => this.failPush(new Error('timeout')), 10000);
      this.sendLine(`push ${target} ${bytes}`).catch((e: Error) => this.failPush(e));
    });
  }

  /**
   * Push a user oscillator/envelope table into RAM.
   * `target` is 21..26 (wave) or 31..34 (env).
   * Returns once the firmware replies OK; does not persist to SD (see
   * `persistUserTable`).
   */
  async pushUserTable(target: number, name: string, samples: number[]): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    if (this.busy) throw new Error('busy');

    const builtin = isBuiltinWaveTarget(target);
    const kind: UserTableKind =
      builtin || (target >= 21 && target <= 26) ? 'wave' : 'env';
    if (builtin) {
      const max = BUILTIN_WAVE_MAX[target];
      const n = samples.length;
      const pow2 = n > 0 && (n & (n - 1)) === 0;
      if (n < 8 || n > max || !pow2) {
        throw new Error(
          `built-in wave table must be a power of two in 8..${max} samples`,
        );
      }
    } else if (kind === 'wave') {
      if (samples.length < 32 || samples.length > 1024) {
        throw new Error('wave table must have 32..1024 samples');
      }
    } else if (target >= 31 && target <= 34) {
      if (samples.length !== 64) throw new Error('env table must have 64 samples');
    } else {
      throw new Error('invalid push target: ' + target);
    }

    const bytes = 4 + samples.length * 4;
    const body = new Uint8Array(bytes);
    for (let i = 0; i < 4; i++) {
      body[i] = i < name.length ? name.charCodeAt(i) & 0xff : 0x20;
    }
    const view = new DataView(body.buffer);
    for (let i = 0; i < samples.length; i++) {
      const v = Number.isNaN(samples[i]) ? 0 : samples[i];
      view.setFloat32(4 + i * 4, v, true);
    }

    this.setBusy(true);
    try {
      await this.withLock(() => this.rawPush(target, body, bytes, kind));
    } finally {
      this.setBusy(false);
    }
  }

  /**
   * Persist the current RAM table of `target` to the SD card (`w <target>`).
   */
  async persistUserTable(target: number): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    if (this.busy) throw new Error('busy');
    this.setBusy(true);
    try {
      const lines = await this.withLock(() => this.rawCommand(`write ${target}`, 10000));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) throw new Error(err);
    } finally {
      this.setBusy(false);
    }
  }

  private writeRaw(bytes: Uint8Array): Promise<void> {
    if (!this.writer) return Promise.reject(new Error('not connected'));
    debugLog(`🖥️ CONSOLE TX: <${bytes.length} raw bytes>`);
    return this.writer.write(bytes);
  }

  // ── Engine parameter set/get (compact `s`/`g`) ─────────────────────────────

  /**
   * Fire-and-forget set of one engine parameter.
   * `s <timbre> <ordinal> <step>` — the device acks with `OK` (dropped) and may
   * broadcast an `E` event. Coalescing is the caller's responsibility.
   */
  setParam(timbre: number, ordinal: number, step: number): void {
    if (!this.connected || !this.writer) return;
    const line = `s ${timbre} ${ordinal} ${Math.round(step)}\n`;
    debugLog(`🖥️ CONSOLE TX: ${line.trimEnd()}`);
    void this.writer.write(encoder.encode(line)).catch(() => undefined);
  }

  /** Read one engine parameter: `g <timbre> <ordinal>` → `V <t> <ord> <step>`. */
  async getParam(timbre: number, ordinal: number): Promise<number> {
    if (!this.connected) throw new Error('not connected');
    const lines = await this.withLock(() => this.rawCommand(`g ${timbre} ${ordinal}`, 3000));
    const err = lines.find((line) => line.startsWith('ERR '));
    if (err) throw new Error(err);
    const v = lines.find((line) => line.startsWith('V '));
    if (!v) throw new Error('no V response');
    const parts = v.split(/\s+/);
    const step = Number(parts[3]);
    if (!Number.isFinite(step)) throw new Error('bad V response: ' + v);
    return step;
  }

  // ── Preset dump (`d <timbre>`) ─────────────────────────────────────────────

  private clearPreset(): PresetDumpEntry | null {
    if (this.presetTimer !== null) {
      clearTimeout(this.presetTimer);
      this.presetTimer = null;
    }
    const req = this.presetReq;
    this.presetReq = null;
    this.presetState = null;
    return req;
  }

  private succeedPreset(): void {
    const req = this.clearPreset();
    if (!req) return;
    if (!req.records) {
      req.reject(new Error('incomplete preset dump'));
      return;
    }
    req.resolve({ timbre: req.timbre, records: req.records });
  }

  private failPreset(err: Error): void {
    const req = this.clearPreset();
    if (req) req.reject(err);
  }

  private rawPresetDump(timbre: number): Promise<PresetDumpResult> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.presetReq = {
        timbre,
        count: 0,
        records: null,
        resolve,
        reject,
      };
      this.presetState = 'header';
      this.presetTimer = setTimeout(() => this.failPreset(new Error('timeout')), 10000);
      this.sendLine(`dump ${timbre}`).catch((e: Error) => this.failPreset(e));
    });
  }

  /** Dump one timbre's engine parameters and user arp patterns. */
  async dumpPreset(timbre: number): Promise<PresetDumpResult> {
    if (!this.connected) throw new Error('not connected');
    // Do not bail on `busy`: the console may still be running its connect-time
    // commands. `withLock` serialises us behind them.
    this.setBusy(true);
    try {
      return await this.withLock(() => this.rawPresetDump(timbre));
    } finally {
      this.setBusy(false);
    }
  }

  // ── Receive loop ───────────────────────────────────────────────────────────

  private dispatchLine(line: string): void {
    // Unsolicited parameter events may interleave with command responses.
    if (line.startsWith('E ')) {
      const event = parseEventLine(line);
      if (event) {
        debugLog(
          `📥 CONSOLE E ${describeParam(event.ordinal, event.step)} (timbre ${event.timbre})`,
        );
        this.emit('paramEvent', event);
        return;
      }
    }
    if (this.pushReq) {
      if (this.pushState === 'header') {
        if (line.startsWith('ERR ')) {
          this.failPush(new Error(line));
          return;
        }
        const parts = line.split(/\s+/);
        const expected = `P ${this.pushReq.target} ${this.pushReq.bytes} ${this.pushReq.kind}`;
        if (line !== expected || parts.length !== 4) {
          this.failPush(new Error('unexpected push handshake: ' + (line || 'empty')));
          return;
        }
        const req = this.pushReq;
        this.pushState = 'done';
        if (this.pushTimer !== null) {
          clearTimeout(this.pushTimer);
          this.pushTimer = setTimeout(() => this.failPush(new Error('timeout')), 10000);
        }
        this.writeRaw(req.body).catch((e: Error) => this.failPush(e));
        return;
      }
      if (this.pushState === 'done') {
        if (line === 'OK') this.succeedPush();
        else if (line.startsWith('ERR ')) this.failPush(new Error(line));
        return;
      }
      return;
    }
    if (this.presetReq) {
      if (this.presetState === 'header') {
        if (line.startsWith('ERR ')) {
          this.failPreset(new Error(line));
          return;
        }
        const header = parsePresetHeader(line);
        if (!header) {
          this.failPreset(new Error('bad preset header: ' + (line || 'empty')));
          return;
        }
        this.presetReq.count = header.count;
        this.presetState = 'body';
        return;
      }
      if (this.presetState === 'trailer') {
        if (line === 'OK') this.succeedPreset();
        else this.failPreset(new Error('bad trailer: ' + line));
        return;
      }
      return;
    }
    if (this.dumpReq) {
      if (this.dumpState === 'header') {
        if (line.startsWith('ERR ')) {
          this.failDump(new Error(line));
          return;
        }
        const header = parseUserTableHeader(line);
        if (!header) {
          this.failDump(new Error('bad dump header: ' + (line || 'empty')));
          return;
        }
        this.dumpReq.count = header.count;
        this.dumpReq.kind = header.kind;
        this.dumpState = 'body';
        return;
      }
      if (this.dumpState === 'trailer') {
        if (line === 'OK') this.succeedDump();
        else this.failDump(new Error('bad trailer: ' + line));
        return;
      }
      return;
    }
    if (this.shotReq) {
      if (this.shotState === 'header') {
        if (line.startsWith('SHOT ')) {
          const parts = line.split(/\s+/);
          this.shotState = parts[3] === 'rgb565rle' ? 'rle' : 'body';
        } else {
          this.failShot(new Error(line || 'unexpected response'));
        }
        return;
      }
      if (this.shotState === 'trailer') {
        if (line === 'OK') this.succeedShot();
        else this.failShot(new Error('unexpected trailer: ' + line));
        return;
      }
      return;
    }
    if (this.pending) {
      this.pending.lines.push(line);
      if (line === 'OK' || line.startsWith('ERR ')) {
        const entry = this.pending;
        this.pending = null;
        if (entry.timer) clearTimeout(entry.timer);
        entry.resolve(entry.lines);
      }
      return;
    }
    this.log(line);
  }

  private async pumpLoop(sid: number): Promise<void> {
    try {
      while (this.connected && sid === this.session && this.queue) {
        const queue = this.queue;
        if (this.presetState === 'body' && this.presetReq) {
          const body = await queue.readExactly(this.presetReq.count * 4, 10000);
          this.presetReq.records = parsePresetRecords(body, this.presetReq.count);
          this.presetState = 'trailer';
          continue;
        }
        if (this.dumpState === 'body' && this.dumpReq) {
          const total = 4 + this.dumpReq.count * 4;
          const body = await queue.readExactly(total, 10000);
          this.dumpReq.body = body;
          this.dumpState = 'trailer';
          continue;
        }
        if (this.shotState === 'body') {
          const body = await queue.readExactly(SHOT_BYTES, 10000);
          this.setScreenshot({
            width: SHOT_W,
            height: SHOT_H,
            rgba: decodeRawShot(body, SHOT_W, SHOT_H),
          });
          this.shotState = 'trailer';
          continue;
        }
        if (this.shotState === 'rle') {
          const packets = await this.readRle();
          this.setScreenshot({
            width: SHOT_W,
            height: SHOT_H,
            rgba: decodeRleShot(packets, SHOT_W, SHOT_H),
          });
          this.shotState = 'trailer';
          continue;
        }
        let line: string;
        try {
          line = await queue.readLine(LONG_MS);
        } catch (e) {
          if (!this.connected || sid !== this.session) break;
          if ((e as Error).message === 'timeout') continue;
          throw e;
        }
        this.dispatchLine(line);
      }
    } catch (e) {
      if (this.connected && sid === this.session) {
        this.log('Reader error: ' + (e as Error).message, 'err');
      }
    }
  }

  private async readRle(): Promise<Uint8Array> {
    const queue = this.queue;
    if (!queue) throw new Error('not connected');
    const total = SHOT_W * SHOT_H;
    const chunks: Uint8Array[] = [];
    let size = 0;
    let pixel = 0;
    while (pixel < total) {
      const packet = await queue.readExactly(3, 10000);
      const count = packet[0];
      if (count === 0) throw new Error('bad RLE count');
      chunks.push(packet);
      size += 3;
      pixel += count;
    }
    const out = new Uint8Array(size);
    let off = 0;
    for (const chunk of chunks) {
      out.set(chunk, off);
      off += chunk.length;
    }
    return out;
  }

  // ── Connection lifecycle ───────────────────────────────────────────────────

  async connect(filtered: boolean): Promise<void> {
    if (this.connected || !isSerialSupported()) return;
    // Wait for any in-flight teardown so it cannot close the port we open below.
    if (this.disconnectPromise) await this.disconnectPromise;
    const serial = navigator.serial;
    if (!serial) return;
    let selected: SerialPort;
    try {
      selected = await serial.requestPort(filtered ? { filters: PREFILTER } : {});
    } catch (e) {
      const err = e as Error & { name?: string };
      if (err.name === 'AbortError' || err.name === 'NotFoundError') {
        this.log('No port selected. Try "Show all ports".', 'warn');
      } else {
        this.log('Port selection failed: ' + err.message, 'err');
      }
      return;
    }
    await this.openPort(selected);
  }

  private async openPort(selected: SerialPort): Promise<void> {
    this.port = selected;
    try {
      await selected.open({ baudRate: 115200 });
    } catch (e) {
      this.log('Could not open port: ' + (e as Error).message, 'err');
      this.log('Close miniterm/pyserial if it is using the port.', 'warn');
      this.port = null;
      return;
    }

    try {
      await selected.setSignals({ dataTerminalReady: true, requestToSend: true });
    } catch {
      try {
        await selected.setSignals({ dataTerminalReady: true });
      } catch (e2) {
        this.log('Could not assert DTR: ' + (e2 as Error).message, 'warn');
      }
    }

    this.queue = new ByteQueue();
    this.reader = selected.readable ? selected.readable.getReader() : null;
    this.writer = selected.writable ? selected.writable.getWriter() : null;
    if (!this.reader || !this.writer) {
      this.log('Port is not readable/writable.', 'err');
      await this.disconnect();
      return;
    }

    this.connected = true;
    this.busy = false;
    this.pending = null;
    this.shotReq = null;
    this.shotState = null;
    this.dumpReq = null;
    this.dumpState = null;
    this.pushReq = null;
    this.pushState = null;
    this.presetReq = null;
    this.presetState = null;
    this.cmdChain = Promise.resolve();
    this.session += 1;
    const sid = this.session;
    const info = typeof selected.getInfo === 'function' ? selected.getInfo() : {};
    const ids: string[] = [];
    if (info.usbVendorId !== undefined) {
      ids.push('0x' + info.usbVendorId.toString(16).padStart(4, '0'));
    }
    if (info.usbProductId !== undefined) {
      ids.push('0x' + info.usbProductId.toString(16).padStart(4, '0'));
    }
    const label = ids.length ? ids.join(':') : 'serial port';
    this.setConn('Connected ' + label, 'ok');
    this.log('Connected ' + label, 'ok');

    this.attachDisconnect();
    void this.readLoop();
    void this.pumpLoop(sid);
    void (async () => {
      await this.runTextCommand('status', true);
      await this.runTextCommand('stats', true);
      await this.loadPresets('dump 10');
    })();
  }

  private attachDisconnect(): void {
    const serial = navigator.serial;
    if (!serial || this.detachDisconnect) return;
    const handler = (event: Event) => {
      if (this.port && (event.target as unknown) === this.port) {
        this.log('Device disconnected.', 'warn');
        void this.disconnect();
      }
    };
    serial.addEventListener('disconnect', handler);
    this.detachDisconnect = () => serial.removeEventListener('disconnect', handler);
  }

  private async readLoop(): Promise<void> {
    try {
      for (;;) {
        const { value, done } = await this.reader!.read();
        if (done) break;
        if (value && value.length && this.queue) this.queue.push(value);
      }
    } catch (e) {
      if (this.connected) this.log('Read error: ' + (e as Error).message, 'err');
    } finally {
      if (this.connected) {
        this.log('Serial port closed.', 'warn');
        await this.disconnect();
      }
    }
  }

  async disconnect(): Promise<void> {
    if (this.disconnectPromise) return this.disconnectPromise;
    if (this.disconnecting) return;
    this.disconnectPromise = this.runDisconnect().finally(() => {
      this.disconnectPromise = null;
    });
    return this.disconnectPromise;
  }

  private async runDisconnect(): Promise<void> {
    this.disconnecting = true;
    this.connected = false;
    this.session += 1;
    this.busy = false;
    if (this.pending) {
      const entry = this.pending;
      this.pending = null;
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(new Error('closed'));
    }
    if (this.shotReq) this.failShot(new Error('closed'));
    if (this.dumpReq) this.failDump(new Error('closed'));
    if (this.pushReq) this.failPush(new Error('closed'));
    if (this.presetReq) this.failPreset(new Error('closed'));
    if (this.queue) this.queue.close();
    try {
      if (this.reader) await this.reader.cancel();
    } catch {
      /* no-op */
    }
    try {
      if (this.reader) this.reader.releaseLock();
    } catch {
      /* no-op */
    }
    this.reader = null;
    try {
      if (this.writer) this.writer.releaseLock();
    } catch {
      /* no-op */
    }
    this.writer = null;
    try {
      if (this.port) await this.port.close();
    } catch {
      /* no-op */
    }
    this.port = null;
    this.queue = null;
    if (this.detachDisconnect) {
      this.detachDisconnect();
      this.detachDisconnect = null;
    }
    this.setConn('Not connected', 'muted');
    this.disconnecting = false;
  }

  dispose(): void {
    void this.disconnect();
    this.listeners.clear();
  }
}

let singleton: Preenfm3Serial | null = null;

/**
 * Shared console client. A single instance keeps the serial connection alive
 * across React remounts (StrictMode, tab switches) and avoids disposing an
 * in-flight session.
 */
export function getPreenfm3Serial(): Preenfm3Serial {
  if (!singleton) singleton = new Preenfm3Serial();
  return singleton;
}
