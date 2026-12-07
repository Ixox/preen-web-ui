import { ByteQueue } from './ByteQueue';
import type { SerialPort } from './webSerial';
import { BUILTIN_WAVE_MAX, isBuiltinWaveTarget } from './wavImport';
import { debugLog } from '../utils/debug';
import { describeParam } from './pfm3Params';
import {
  decodeRawShot,
  decodeRleShot,
  parseDirEntries,
  parseEventLine,
  parseKV,
  parseMeters,
  parseNotificationLine,
  parsePresetHeader,
  parsePresetRecords,
  parsePresets,
  parseUserTableBody,
  parseUserTableHeader,
  type DirEntry,
  type KV,
  type MeterReading,
  type ParamEvent,
  type PresetEntry,
  type StateNotification,
  type UserTableDump,
  type UserTableKind,
} from './preenfm3Parse';

export const SHOT_W = 240;
export const SHOT_H = 320;
export const SHOT_BYTES = SHOT_W * SHOT_H * 2;
const LONG_MS = 3600000;
const textDecoder = new TextDecoder('utf-8');
const MAX_LOG_ENTRIES = 2000;
const PREFILTER = [{ usbVendorId: 0x0483, usbProductId: 0x5723 }];

const encoder = new TextEncoder();

export type LogLevel = '' | 'ok' | 'warn' | 'err' | 'debug';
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
  logAll: boolean;
}

export interface Preenfm3SerialEvents {
  log: LogEntry;
  connection: { label: string; level: ConnLevel };
  busy: boolean;
  logAll: boolean;
  status: KV[];
  stats: KV[];
  presets: PresetEntry[];
  screenshot: ScreenshotData;
  paramEvent: ParamEvent;
  notification: StateNotification;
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

/** Reports transfer progress as `loaded` out of `total` bytes. */
export type TransferProgress = (loaded: number, total: number) => void;

interface FilePushEntry {
  bytes: number;
  body: Uint8Array;
  onProgress: TransferProgress | null;
  resolve: () => void;
  reject: (err: Error) => void;
}

type FilePushState = 'header' | 'done' | null;

interface PullEntry {
  count: number;
  body: Uint8Array | null;
  onProgress: TransferProgress | null;
  resolve: (body: Uint8Array) => void;
  reject: (err: Error) => void;
}

type PullState = 'header' | 'body' | 'trailer' | null;

/** A transfer was abandoned by the user (or the device replied `ERR cancelled`). */
export class TransferCancelledError extends Error {
  constructor(message = 'cancelled') {
    super(message);
    this.name = 'TransferCancelledError';
  }
}

/** Result of `firmware dump`. */
export interface FirmwareDump {
  bytes: Uint8Array;
  version: string;
  crc: string;
}

interface FirmwareDumpEntry {
  count: number;
  version: string;
  crc: string;
  body: Uint8Array | null;
  onProgress: TransferProgress | null;
  resolve: (dump: FirmwareDump) => void;
  reject: (err: Error) => void;
}

type FirmwareDumpState = 'header' | 'body' | 'crc' | 'ok' | null;

const FILE_PUSH_MAX_BYTES = 32 * 1024 * 1024;
const FILE_PUSH_CHUNK = 4096;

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
  private filePushReq: FilePushEntry | null = null;
  private filePushState: FilePushState = null;
  private filePushTimer: ReturnType<typeof setTimeout> | null = null;
  private pullReq: PullEntry | null = null;
  private pullState: PullState = null;
  private pullTimer: ReturnType<typeof setTimeout> | null = null;
  private fwDumpReq: FirmwareDumpEntry | null = null;
  private fwDumpState: FirmwareDumpState = null;
  private fwDumpTimer: ReturnType<typeof setTimeout> | null = null;
  private cancelRequested = false;
  private logAllEnabled = false;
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
      logAll: this.logAllEnabled,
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

  /** Mirror every byte-level exchange (TX lines, RX lines) into the log. */
  setLogAll(value: boolean): void {
    if (this.logAllEnabled === value) return;
    this.logAllEnabled = value;
    this.emit('logAll', value);
    this.log(value ? 'Log all: on' : 'Log all: off', 'debug');
  }

  get logAll(): boolean {
    return this.logAllEnabled;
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
    if (!quiet) {
      debugLog(`🖥️ CONSOLE TX: ${cmd}`);
      if (this.logAllEnabled) this.log('pfm3 > ' + cmd, 'debug');
    }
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
    // Commands are serialised by `withLock`, so a line sent while another
    // command is still running simply queues instead of being dropped.
    this.setBusy(true);
    const key = cmd.trim().toLowerCase();
    try {
      if (!quiet && !this.logAllEnabled) this.log('pfm3 > ' + cmd);
      const lines = await this.withLock(() => this.rawCommand(cmd));
      const hasError = lines.some((line) => line.startsWith('ERR '));
      if (!quiet && !this.logAllEnabled) {
        for (const line of lines) this.log(line, line.startsWith('ERR ') ? 'err' : '');
      } else if (hasError && !this.logAllEnabled) {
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

  async loadPresets(cmd = 'dump 10', echo = false): Promise<void> {
    if (!this.connected) return;
    // Serialised by withLock; do not bail on `busy` so the connect-time dump
    // and the timbre dump can queue behind each other.
    this.setBusy(true);
    try {
      if (echo && !this.logAllEnabled) this.log('pfm3 > ' + cmd);
      const lines = await this.withLock(() => this.rawCommand(cmd));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) {
        this.log(err, 'err');
        return;
      }
      if (echo && !this.logAllEnabled) {
        for (const line of lines) this.log(line);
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

  /** Drop the current meter readings (e.g. when polling is switched off). */
  clearMeters(): void {
    if (this.metersList.length === 0) return;
    this.setMeters([]);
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

  async takeScreenshot(compressed = true, quiet = false): Promise<void> {
    if (!this.connected) return;
    if (this.busy) {
      if (!quiet) this.log('Busy.', 'warn');
      return;
    }
    this.setBusy(true);
    const cmd = compressed ? 'pc' : 'ps';
    if (!quiet) this.log('pfm3 > ' + cmd);
    try {
      await this.withLock(() => this.rawShot(cmd));
      if (!quiet) this.log('Screenshot: ' + (compressed ? 'compressed' : 'raw'), 'ok');
    } catch (e) {
      // A failed capture is not fatal: keep the connection and let the caller
      // retry. The console screen shows the last good frame.
      const err = e as Error;
      if (!quiet) this.log('Screenshot failed: ' + err.message, 'err');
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

  /** Summarise a binary body in the log instead of dumping every byte. */
  private traceBody(label: string, bytes: number): void {
    if (this.logAllEnabled) this.log(`< ${label}: ${bytes} bytes`, 'debug');
  }

  /** Summarise a binary body in the log, always (dump/preset bodies). */
  private logBinaryBody(bytes: number): void {
    this.log(`<${bytes} bytes of binary>`, 'debug');
  }

  // ── SD file upload (`push <remote> <bytes>`) ───────────────────────────────

  private clearFilePush(): FilePushEntry | null {
    if (this.filePushTimer !== null) {
      clearTimeout(this.filePushTimer);
      this.filePushTimer = null;
    }
    const req = this.filePushReq;
    this.filePushReq = null;
    this.filePushState = null;
    this.cancelRequested = false;
    return req;
  }

  private succeedFilePush(): void {
    const req = this.clearFilePush();
    if (req) req.resolve();
  }

  private failFilePush(err: Error): void {
    const req = this.clearFilePush();
    if (req) req.reject(err);
  }

  private async writeFileBytes(
    bytes: Uint8Array,
    onProgress: TransferProgress | null,
  ): Promise<void> {
    if (this.logAllEnabled) this.log(`> file body: ${bytes.length} bytes`, 'debug');
    for (let offset = 0; offset < bytes.length; offset += FILE_PUSH_CHUNK) {
      if (this.cancelRequested) {
        // Stop sending: the firmware times out after 1 s of silence, deletes
        // its temporary file and replies `ERR cancelled`.
        this.log('Upload cancelled, waiting for the device…', 'warn');
        return;
      }
      const chunk = bytes.subarray(offset, offset + FILE_PUSH_CHUNK);
      await this.writeRaw(chunk);
      onProgress?.(Math.min(offset + FILE_PUSH_CHUNK, bytes.length), bytes.length);
      if (this.filePushTimer !== null) {
        clearTimeout(this.filePushTimer);
        this.filePushTimer = setTimeout(
          () => this.failFilePush(new Error('timeout')),
          10000,
        );
      }
    }
  }

  private rawFilePush(
    remotePath: string,
    bytes: Uint8Array,
    onProgress: TransferProgress | null,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.filePushReq = { bytes: bytes.length, body: bytes, onProgress, resolve, reject };
      this.filePushState = 'header';
      this.filePushTimer = setTimeout(
        () => this.failFilePush(new Error('timeout')),
        10000,
      );
      this.sendLine(`push ${remotePath} ${bytes.length}`).catch((e: Error) =>
        this.failFilePush(e),
      );
    });
  }

  /**
   * Upload a file to the device SD card (`push <remote> <bytes>`).
   * The firmware replies `PUSH <bytes>`, expects exactly that many raw bytes,
   * then replies `OK`. An existing file is overwritten.
   */
  async pushFile(
    remotePath: string,
    bytes: Uint8Array,
    onProgress?: TransferProgress,
  ): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    if (bytes.length > FILE_PUSH_MAX_BYTES) {
      throw new Error('file too big (32 MB max)');
    }
    if (!/^[\x20-\x7e]+$/.test(remotePath)) {
      throw new Error('invalid remote path');
    }
    this.setBusy(true);
    try {
      await this.withLock(() => this.rawFilePush(remotePath, bytes, onProgress ?? null));
    } finally {
      this.setBusy(false);
    }
  }

  // ── SD directory listing (`ls`) and file download (`pull`) ─────────────────

  /** Create a directory on the device SD card (`mkdir <path>`). */
  async makeDir(path: string): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    this.setBusy(true);
    try {
      const lines = await this.withLock(() => this.rawCommand(`mkdir ${path}`, 10000));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) throw new Error(err);
    } finally {
      this.setBusy(false);
    }
  }

  /** Delete a file on the device SD card (`del <path>`). */
  async deleteFile(path: string): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    this.setBusy(true);
    try {
      const lines = await this.withLock(() => this.rawCommand(`del ${path}`, 10000));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) throw new Error(err);
    } finally {
      this.setBusy(false);
    }
  }

  /** Rename/move a file on the device SD card (`rename <from> <to>`). */
  async renameFile(from: string, to: string): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    if (!/^[\x20-\x7e]+$/.test(from) || !/^[\x20-\x7e]+$/.test(to)) {
      throw new Error('invalid path');
    }
    this.setBusy(true);
    try {
      const lines = await this.withLock(() => this.rawCommand(`rename ${from} ${to}`, 10000));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) throw new Error(err);
    } finally {
      this.setBusy(false);
    }
  }

  /** List a directory on the device SD card (`ls [path]`). */
  async listDir(path = '0:/samples'): Promise<DirEntry[]> {
    if (!this.connected) throw new Error('not connected');
    this.setBusy(true);
    try {
      const lines = await this.withLock(() => this.rawCommand(`ls ${path}`, 10000));
      const err = lines.find((line) => line.startsWith('ERR '));
      if (err) throw new Error(err);
      return parseDirEntries(lines);
    } finally {
      this.setBusy(false);
    }
  }

  private clearPull(): PullEntry | null {
    if (this.pullTimer !== null) {
      clearTimeout(this.pullTimer);
      this.pullTimer = null;
    }
    const req = this.pullReq;
    this.pullReq = null;
    this.pullState = null;
    this.cancelRequested = false;
    return req;
  }

  private succeedPull(): void {
    const req = this.clearPull();
    if (!req) return;
    if (!req.body) {
      req.reject(new Error('incomplete pull'));
      return;
    }
    req.resolve(req.body);
  }

  private failPull(err: Error): void {
    const req = this.clearPull();
    if (req) req.reject(err);
  }

  private rawPull(
    remotePath: string,
    onProgress: TransferProgress | null,
  ): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.pullReq = { count: 0, body: null, onProgress, resolve, reject };
      this.pullState = 'header';
      this.pullTimer = setTimeout(() => this.failPull(new Error('timeout')), 15000);
      this.sendLine(`pull ${remotePath}`).catch((e: Error) => this.failPull(e));
    });
  }

  /**
   * Download a file from the device SD card (`pull <path>`).
   * The firmware replies `PULL <bytes>`, streams exactly that many raw bytes,
   * then replies `OK`.
   */
  async pullFile(
    remotePath: string,
    onProgress?: TransferProgress,
  ): Promise<Uint8Array> {
    if (!this.connected) throw new Error('not connected');
    this.cancelRequested = false;
    this.setBusy(true);
    try {
      return await this.withLock(() => this.rawPull(remotePath, onProgress ?? null));
    } finally {
      this.setBusy(false);
    }
  }

  // ── Firmware image dump (`firmware dump`) ──────────────────────────────────

  private clearFirmwareDump(): FirmwareDumpEntry | null {
    if (this.fwDumpTimer !== null) {
      clearTimeout(this.fwDumpTimer);
      this.fwDumpTimer = null;
    }
    const req = this.fwDumpReq;
    this.fwDumpReq = null;
    this.fwDumpState = null;
    this.cancelRequested = false;
    return req;
  }

  private succeedFirmwareDump(): void {
    const req = this.clearFirmwareDump();
    if (!req) return;
    if (!req.body) {
      req.reject(new Error('incomplete firmware dump'));
      return;
    }
    req.resolve({ bytes: req.body, version: req.version, crc: req.crc });
  }

  private failFirmwareDump(err: Error): void {
    const req = this.clearFirmwareDump();
    if (req) req.reject(err);
  }

  private rawFirmwareDump(onProgress: TransferProgress | null): Promise<FirmwareDump> {
    return new Promise((resolve, reject) => {
      if (!this.connected) {
        reject(new Error('not connected'));
        return;
      }
      this.fwDumpReq = {
        count: 0,
        version: '',
        crc: '',
        body: null,
        onProgress,
        resolve,
        reject,
      };
      this.fwDumpState = 'header';
      this.fwDumpTimer = setTimeout(
        () => this.failFirmwareDump(new Error('timeout')),
        15000,
      );
      this.sendLine('firmware dump').catch((e: Error) => this.failFirmwareDump(e));
    });
  }

  /**
   * Download the running application image (`firmware dump`):
   * `FW <bytes> <version>`, the raw body, `C <crc32>`, then `OK`.
   */
  async dumpFirmware(onProgress?: TransferProgress): Promise<FirmwareDump> {
    if (!this.connected) throw new Error('not connected');
    this.cancelRequested = false;
    this.setBusy(true);
    try {
      return await this.withLock(() => this.rawFirmwareDump(onProgress ?? null));
    } finally {
      this.setBusy(false);
    }
  }

  // ── Transfer cancellation ──────────────────────────────────────────────────

  /**
   * Ask the active transfer to stop. Returns false when nothing is in flight.
   * Device-to-host streams get the in-band `0x18` (CAN) byte; uploads simply
   * stop sending and let the firmware time out and reply `ERR cancelled`.
   */
  requestCancel(): boolean {
    const deviceToHost = this.pullReq !== null || this.fwDumpReq !== null;
    const hostToDevice = this.filePushReq !== null;
    if (!deviceToHost && !hostToDevice) return false;
    this.cancelRequested = true;
    if (deviceToHost) void this.sendCancelByte();
    return true;
  }

  private async sendCancelByte(): Promise<void> {
    if (!this.writer) return;
    try {
      await this.writer.write(new Uint8Array([0x18]));
      debugLog('🖥️ CONSOLE TX: <0x18 cancel>');
      if (this.logAllEnabled) this.log('pfm3 > <0x18 cancel>', 'debug');
    } catch {
      /* the port may already be gone */
    }
  }

  /**
   * Discard the rest of an aborted device-to-host stream until the device's
   * `ERR cancelled` line, then drop anything else that was buffered.
   */
  private async drainCancelled(timeoutMs = 5000): Promise<void> {
    const queue = this.queue;
    if (!queue) return;
    const deadline = Date.now() + timeoutMs;
    let tail = '';
    while (Date.now() < deadline) {
      let chunk: Uint8Array;
      try {
        chunk = await queue.readAvailable(Math.max(deadline - Date.now(), 1));
      } catch {
        break;
      }
      tail = (tail + textDecoder.decode(chunk)).slice(-64);
      if (tail.includes('ERR cancelled')) break;
    }
    queue.clear();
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
    if (this.logAllEnabled) this.log('pfm3 > ' + line.trimEnd(), 'debug');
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

  /**
   * Run a `dump <target>` from the console input, using the right decoder so
   * binary bodies are consumed instead of being read as text.
   */
  async dumpTarget(target: number): Promise<void> {
    if (!this.connected) throw new Error('not connected');
    if (target >= 1 && target <= 6) {
      await this.dumpPreset(target);
      return;
    }
    if ((target >= 21 && target <= 26) || (target >= 31 && target <= 34)) {
      await this.dumpUserTable(target);
      return;
    }
    // Text dumps (10, 11, 12, 13) and anything else: plain command.
    await this.runTextCommand(`dump ${target}`, false);
  }

  // ── Receive loop ───────────────────────────────────────────────────────────

  private dispatchLine(line: string): void {
    if (this.logAllEnabled) this.log('< ' + line, 'debug');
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
    // Unsolicited state notifications must be consumed before any pending
    // command sees the line, or they end up inside its response.
    if (line.startsWith('N ')) {
      const notification = parseNotificationLine(line);
      if (notification) {
        debugLog(`📥 CONSOLE N ${notification.kind} (timbre ${notification.timbre})`);
        this.log(`N ${notification.kind} ${notification.timbre}`, 'debug');
        this.emit('notification', notification);
        return;
      }
    }
    // A dump header arriving outside a pending text command comes from one of
    // the binary state machines; show it so the console reflects the exchange.
    if (!this.logAllEnabled && !this.pending && line.startsWith('D ')) {
      this.log(line, 'debug');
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
    if (this.filePushReq) {
      if (this.filePushState === 'header') {
        if (line.startsWith('ERR ')) {
          this.failFilePush(new Error(line));
          return;
        }
        const match = /^PUSH\s+(\d+)$/.exec(line);
        if (!match || Number(match[1]) !== this.filePushReq.bytes) {
          this.failFilePush(new Error('unexpected push handshake: ' + (line || 'empty')));
          return;
        }
        const req = this.filePushReq;
        this.filePushState = 'done';
        if (this.filePushTimer !== null) {
          clearTimeout(this.filePushTimer);
          this.filePushTimer = setTimeout(
            () => this.failFilePush(new Error('timeout')),
            10000,
          );
        }
        req.onProgress?.(0, req.bytes);
        this.writeFileBytes(req.body, req.onProgress).catch((e: Error) =>
          this.failFilePush(e),
        );
        return;
      }
      if (this.filePushState === 'done') {
        if (line === 'OK') this.succeedFilePush();
        else if (line === 'ERR cancelled') this.failFilePush(new TransferCancelledError());
        else if (line.startsWith('ERR ')) this.failFilePush(new Error(line));
        return;
      }
      return;
    }
    if (this.pullReq) {
      if (this.pullState === 'header') {
        if (line.startsWith('ERR ')) {
          this.failPull(new Error(line));
          return;
        }
        const match = /^PULL\s+(\d+)$/.exec(line);
        if (!match) {
          this.failPull(new Error('unexpected pull handshake: ' + (line || 'empty')));
          return;
        }
        this.pullReq.count = Number(match[1]);
        this.pullReq.onProgress?.(0, this.pullReq.count);
        this.pullState = 'body';
        if (this.pullTimer !== null) {
          clearTimeout(this.pullTimer);
          this.pullTimer = setTimeout(() => this.failPull(new Error('timeout')), 15000);
        }
        return;
      }
      if (this.pullState === 'trailer') {
        if (line === 'OK') this.succeedPull();
        else if (line === 'ERR cancelled') this.failPull(new TransferCancelledError());
        else this.failPull(new Error('unexpected trailer: ' + line));
        return;
      }
      return;
    }
    if (this.fwDumpReq) {
      if (this.fwDumpState === 'header') {
        if (line.startsWith('ERR ')) {
          this.failFirmwareDump(new Error(line));
          return;
        }
        const match = /^FW\s+(\d+)\s+(\S+)$/.exec(line);
        if (!match) {
          this.failFirmwareDump(
            new Error('unexpected firmware dump header: ' + (line || 'empty')),
          );
          return;
        }
        this.fwDumpReq.count = Number(match[1]);
        this.fwDumpReq.version = match[2];
        this.fwDumpReq.onProgress?.(0, this.fwDumpReq.count);
        this.fwDumpState = 'body';
        if (this.fwDumpTimer !== null) {
          clearTimeout(this.fwDumpTimer);
          this.fwDumpTimer = setTimeout(
            () => this.failFirmwareDump(new Error('timeout')),
            30000,
          );
        }
        return;
      }
      if (this.fwDumpState === 'crc') {
        const match = /^C\s+([0-9A-Fa-f]+)$/.exec(line);
        if (!match) {
          this.failFirmwareDump(new Error('bad firmware CRC line: ' + (line || 'empty')));
          return;
        }
        this.fwDumpReq.crc = match[1].toUpperCase();
        this.fwDumpState = 'ok';
        return;
      }
      if (this.fwDumpState === 'ok') {
        if (line === 'OK') this.succeedFirmwareDump();
        else if (line === 'ERR cancelled') this.failFirmwareDump(new TransferCancelledError());
        else this.failFirmwareDump(new Error('unexpected firmware dump trailer: ' + line));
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
    if (!this.logAllEnabled) this.log(line);
  }

  private async pumpLoop(sid: number): Promise<void> {
    try {
      while (this.connected && sid === this.session && this.queue) {
        const queue = this.queue;
        if (this.presetState === 'body' && this.presetReq) {
          const body = await queue.readExactly(this.presetReq.count * 4, 10000);
          this.logBinaryBody(body.length);
          this.presetReq.records = parsePresetRecords(body, this.presetReq.count);
          this.presetState = 'trailer';
          continue;
        }
        if (this.dumpState === 'body' && this.dumpReq) {
          const total = 4 + this.dumpReq.count * 4;
          const body = await queue.readExactly(total, 10000);
          this.logBinaryBody(body.length);
          this.dumpReq.body = body;
          this.dumpState = 'trailer';
          continue;
        }
        if (this.pullState === 'body' && this.pullReq) {
          const req = this.pullReq;
          const total = req.count;
          if (total === 0) {
            req.body = new Uint8Array(0);
            req.onProgress?.(0, 0);
          } else {
            const chunks: Uint8Array[] = [];
            let received = 0;
            let idleDeadline = Date.now() + 15000;
            let cancelled = false;
            while (received < total) {
              if (this.cancelRequested) {
                cancelled = true;
                break;
              }
              const want = Math.min(FILE_PUSH_CHUNK, total - received);
              let part: Uint8Array;
              try {
                part = await queue.readExactly(want, 500);
              } catch (e) {
                if (this.cancelRequested) {
                  cancelled = true;
                  break;
                }
                if ((e as Error).message === 'timeout' && Date.now() < idleDeadline) {
                  continue;
                }
                throw e;
              }
              idleDeadline = Date.now() + 15000;
              chunks.push(part);
              received += part.length;
              req.onProgress?.(received, total);
            }
            if (cancelled) {
              await this.drainCancelled();
              this.failPull(new TransferCancelledError());
              continue;
            }
            const body = new Uint8Array(received);
            let offset = 0;
            for (const chunk of chunks) {
              body.set(chunk, offset);
              offset += chunk.length;
            }
            req.body = body;
          }
          this.traceBody('pull body', req.body ? req.body.length : 0);
          this.pullState = 'trailer';
          continue;
        }
        if (this.fwDumpState === 'body' && this.fwDumpReq) {
          const req = this.fwDumpReq;
          const total = req.count;
          const chunks: Uint8Array[] = [];
          let received = 0;
          let idleDeadline = Date.now() + 30000;
          let cancelled = false;
          while (received < total) {
            if (this.cancelRequested) {
              cancelled = true;
              break;
            }
            const want = Math.min(FILE_PUSH_CHUNK, total - received);
            let part: Uint8Array;
            try {
              part = await queue.readExactly(want, 500);
            } catch (e) {
              if (this.cancelRequested) {
                cancelled = true;
                break;
              }
              if ((e as Error).message === 'timeout' && Date.now() < idleDeadline) {
                continue;
              }
              throw e;
            }
            idleDeadline = Date.now() + 30000;
            chunks.push(part);
            received += part.length;
            req.onProgress?.(received, total);
          }
          if (cancelled) {
            await this.drainCancelled();
            this.failFirmwareDump(new TransferCancelledError());
            continue;
          }
          const body = new Uint8Array(received);
          let offset = 0;
          for (const chunk of chunks) {
            body.set(chunk, offset);
            offset += chunk.length;
          }
          req.body = body;
          this.traceBody('firmware body', body.length);
          this.fwDumpState = 'crc';
          continue;
        }
        if (this.shotState === 'body') {
          const body = await queue.readExactly(SHOT_BYTES, 10000);
          this.traceBody('raw screenshot', body.length);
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
          this.traceBody('rle screenshot', packets.length);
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
    this.filePushReq = null;
    this.filePushState = null;
    this.pullReq = null;
    this.pullState = null;
    this.fwDumpReq = null;
    this.fwDumpState = null;
    this.cancelRequested = false;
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
      await this.takeScreenshot(true, true);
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
    if (this.filePushReq) this.failFilePush(new Error('closed'));
    if (this.pullReq) this.failPull(new Error('closed'));
    if (this.fwDumpReq) this.failFirmwareDump(new Error('closed'));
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
    // Drop everything that describes the device, so the UI falls back to the
    // empty/disconnected state instead of showing stale values.
    this.metersList = [];
    this.emit('meters', []);
    this.presetsList = [];
    this.emit('presets', []);
    this.screenshotData = null;
    this.statusKV = [];
    this.emit('status', []);
    this.statsKV = [];
    this.emit('stats', []);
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
