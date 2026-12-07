export type KV = [string, string];

export interface PresetEntry {
  num: string;
  field: string;
  name: string;
}

/**
 * Parse a list of `key value` lines into KV pairs.
 * Skips empty lines, `OK` and `ERR …` trailers.
 */
export function parseKV(lines: string[]): KV[] {
  const out: KV[] = [];
  for (const line of lines) {
    if (!line || line === 'OK' || line.startsWith('ERR ')) continue;
    const i = line.indexOf(' ');
    if (i < 0) out.push([line, '']);
    else out.push([line.slice(0, i), line.slice(i + 1)]);
  }
  return out;
}

/**
 * Parse preset lines of the form `T <n> <field> <name>`.
 * Example: `T 1 PFM3 Lead Unison` → { num: '1', field: 'PFM3', name: 'Lead Unison' }.
 */
export function parsePresets(lines: string[]): PresetEntry[] {
  const items: PresetEntry[] = [];
  for (const line of lines) {
    const match = line.match(/^T\s+(\d+)\s+(.*)$/);
    if (!match) continue;
    const rest = match[2].trim();
    const sp = rest.indexOf(' ');
    const field = sp < 0 ? rest : rest.slice(0, sp);
    const name = sp < 0 ? '' : rest.slice(sp + 1);
    items.push({ num: match[1], field, name });
  }
  return items;
}

export interface DirEntry {
  name: string;
  size: number;
  isDir: boolean;
}

/**
 * Parse `ls` output lines. Files are `f <name> <size>`, directories `d <name>/`.
 * Skips empty lines, `OK` and `ERR …` trailers.
 */
export function parseDirEntries(lines: string[]): DirEntry[] {
  const out: DirEntry[] = [];
  for (const line of lines) {
    if (!line || line === 'OK' || line.startsWith('ERR ')) continue;
    const file = line.match(/^f\s+(\S+)\s+(\d+)\s*$/);
    if (file) {
      out.push({ name: file[1], size: Number(file[2]), isDir: false });
      continue;
    }
    const dir = line.match(/^d\s+(.+?)\/?\s*$/);
    if (dir) {
      out.push({ name: dir[1], size: 0, isDir: true });
    }
  }
  return out;
}

/** Expand an RGB565 value to 8-bit RGBA. */
export function rgb565ToRgba(v: number, out: Uint8ClampedArray, offset: number): void {
  const r = (v >> 11) & 0x1f;
  const g = (v >> 5) & 0x3f;
  const b = v & 0x1f;
  out[offset] = (r << 3) | (r >> 2);
  out[offset + 1] = (g << 2) | (g >> 4);
  out[offset + 2] = (b << 3) | (b >> 2);
  out[offset + 3] = 255;
}

/**
 * Decode a raw RGB565 screenshot body into an RGBA buffer.
 * The body is little-endian per pixel: `body[2p] << 8 | body[2p+1]`.
 */
export function decodeRawShot(
  body: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  for (let p = 0, s = 0; p < total; p += 1, s += 2) {
    rgb565ToRgba((body[s] << 8) | body[s + 1], out, p * 4);
  }
  return out;
}

/**
 * Decode an RGB565 RLE stream into an RGBA buffer.
 * Each packet is 3 bytes: count, valueHi, valueLo.
 */
export function decodeRleShot(
  packets: Uint8Array,
  width: number,
  height: number,
): Uint8ClampedArray {
  const total = width * height;
  const out = new Uint8ClampedArray(total * 4);
  let pixel = 0;
  for (let i = 0; i + 2 < packets.length && pixel < total; i += 3) {
    const count = packets[i];
    if (count === 0) throw new Error('bad RLE count');
    const v = (packets[i + 1] << 8) | packets[i + 2];
    const end = Math.min(pixel + count, total);
    for (; pixel < end; pixel++) {
      rgb565ToRgba(v, out, pixel * 4);
    }
  }
  return out;
}

export type UserTableKind = 'wave' | 'env';

export interface UserTableDump {
  target: number;
  kind: UserTableKind;
  name: string;
  samples: number[];
}

/**
 * Parse a user-table dump body: 4 raw name bytes (NUL→space) followed by
 * `count` little-endian float32 samples.
 */
export function parseUserTableBody(
  body: Uint8Array,
  count: number,
  kind: UserTableKind,
  target: number,
): UserTableDump {
  const nameBytes = body.slice(0, 4);
  let name = '';
  for (const b of nameBytes) name += b === 0 ? ' ' : String.fromCharCode(b);
  name = name.replace(/\s+$/, '');
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const samples: number[] = new Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = view.getFloat32(4 + i * 4, true);
  }
  return { target, kind, name, samples };
}

/**
 * Parse a user-table dump header (`D <target> <count> wave|env`).
 * Returns null if the line is not a valid user-table header.
 */
export function parseUserTableHeader(
  line: string,
): { target: number; count: number; kind: UserTableKind } | null {
  const parts = line.split(/\s+/);
  if (parts.length !== 4 || parts[0] !== 'D') return null;
  const target = Number(parts[1]);
  const count = Number(parts[2]);
  const kind = parts[3];
  if (!Number.isFinite(target) || !Number.isFinite(count)) return null;
  if (kind !== 'wave' && kind !== 'env') return null;
  if (count < 0) return null;
  return { target, count, kind };
}

export interface MeterReading {
  num: number;
  db: number;
}

/**
 * Parse meter lines `V <n> <db> <ignored>` from `dump 13`.
 * Only the first value (dB) is used; the second value is skipped.
 * Missing instruments are simply absent from the returned list.
 */
export function parseMeters(lines: string[]): MeterReading[] {
  const out: MeterReading[] = [];
  for (const line of lines) {
    const m = line.match(/^V\s+(\d+)\s+(-?\d+(?:\.\d+)?)/);
    if (!m) continue;
    const num = Number(m[1]);
    const db = Number(m[2]);
    if (!Number.isFinite(num) || !Number.isFinite(db)) continue;
    out.push({ num, db });
  }
  return out;
}

export interface ParamEvent {
  timbre: number;
  ordinal: number;
  step: number;
}

/** Parse an unsolicited event line `E <timbre> <ord> <step>`. */
export function parseEventLine(line: string): ParamEvent | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 4 || parts[0] !== 'E') return null;
  const timbre = Number(parts[1]);
  const ordinal = Number(parts[2]);
  const step = Number(parts[3]);
  if (!Number.isFinite(timbre) || !Number.isFinite(ordinal) || !Number.isFinite(step)) {
    return null;
  }
  return { timbre, ordinal, step };
}

export type NotificationKind = 'load' | 'engine' | 'name';

export interface StateNotification {
  kind: NotificationKind;
  /** 1-based timbre. */
  timbre: number;
}

/**
 * Parse an unsolicited state notification `N <kind> <timbre>`.
 * The device emits these when a preset is loaded, an engine changes, or a
 * preset name is committed; the host refetches what it needs.
 */
export function parseNotificationLine(line: string): StateNotification | null {
  const parts = line.trim().split(/\s+/);
  if (parts.length !== 3 || parts[0] !== 'N') return null;
  const kind = parts[1];
  if (kind !== 'load' && kind !== 'engine' && kind !== 'name') return null;
  const timbre = Number(parts[2]);
  if (!Number.isInteger(timbre) || timbre < 1) return null;
  return { kind, timbre };
}

/** Parse a preset-dump header `D <timbre> <count> preset`. */export function parsePresetHeader(
  line: string,
): { timbre: number; count: number } | null {
  const parts = line.split(/\s+/);
  if (parts.length !== 4 || parts[0] !== 'D' || parts[3] !== 'preset') return null;
  const timbre = Number(parts[1]);
  const count = Number(parts[2]);
  if (!Number.isFinite(timbre) || !Number.isFinite(count) || count < 0) return null;
  return { timbre, count };
}

/**
 * Parse the v6 preset-dump parameter body:
 * `count` × (u16 LE ordinal, u16 LE step), i.e. 4 bytes per record.
 * Engine ordinals are `0..244`, common ordinals `1000..1163`.
 */
export function parsePresetRecords(
  body: Uint8Array,
  count: number,
): { ordinal: number; step: number }[] {
  const out: { ordinal: number; step: number }[] = [];
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let i = 0; i < count; i++) {
    const off = i * 4;
    out.push({
      ordinal: view.getUint16(off, true),
      step: view.getUint16(off + 2, true),
    });
  }
  return out;
}
