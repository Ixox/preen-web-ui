#!/usr/bin/env node
/**
 * Regenerate src/serial/pfm3Params.ts from the preenfm3 firmware parameter table.
 *
 * Usage:
 *   node utils/genPfm3Params.mjs [path-to-Pfm3ParamTable.cpp]
 *
 * Default source:
 *   /home/xavier/git/preenfm3/firmware/src/app/engine/pfm3/Pfm3ParamTable.cpp
 *
 * The generated table maps the console protocol ordinal (0..244) to the
 * parameter name, min, max and step, so the editor can convert a UI float value
 * to a step index (and back) exactly like the firmware does.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_SRC =
  '/home/xavier/git/preenfm3/firmware/src/app/engine/pfm3/Pfm3ParamTable.cpp';
const OUT = resolve(__dirname, '../src/serial/pfm3Params.ts');

const src = readFileSync(process.argv[2] || DEFAULT_SRC, 'utf8');

/**
 * Count elements of every `const char* NAME[] = { ... };` string array in the
 * source, so PARAM_ENUM ranges can be derived from their names table.
 */
function collectStringArrayCounts(text) {
  const counts = new Map();
  const re = /const\s+char\s*\*\s*(\w+)\s*\[\s*\]\s*=\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    const name = m[1];
    const braceStart = text.indexOf('{', m.index);
    let depth = 0;
    let end = braceStart;
    for (let i = braceStart; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}') {
        depth--;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = text.slice(braceStart + 1, end);
    // Count top-level string literals.
    const literals = body.match(/"[^"]*"/g);
    counts.set(name, literals ? literals.length : 0);
  }
  return counts;
}

const enumCounts = collectStringArrayCounts(src);

const BLOCK_NAMES = [
  'Engine1', 'Engine2', 'Mod', 'OscMix', 'Osc', 'EnvTime', 'EnvLevel',
  'EnvCurve', 'Matrix', 'Performance', 'LfoOsc', 'LfoPhase', 'LfoEnv1',
  'LfoEnv2', 'LfoSeq', 'MidiCurve', 'StepSeq',
];

const COMMON_BLOCK_NAMES = [
  'Arp1', 'Arp2', 'ArpPattern', 'Effect1', 'Effect2', 'PresetName',
];

/** Common ordinals start here (firmware PFM3_COMMON_BASE). */
const PFM3_COMMON_BASE = 1000;

/** Extract the body text of `name[...] ... = { ... };`. */
function arrayBody(text, name) {
  const start = text.indexOf(name + '[');
  if (start < 0) throw new Error(`array ${name}[...] not found`);
  const braceStart = text.indexOf('{', start);
  let depth = 0;
  for (let i = braceStart; i < text.length; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(braceStart + 1, i);
    }
  }
  throw new Error(`unterminated array ${name}`);
}

/** Split a string on top-level commas (ignoring commas inside parens). */
function splitTopLevel(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of s) {
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Collect top-level macro calls `NAME(...)` from an array body. */
function collectEntries(body) {
  const entries = [];
  let i = 0;
  while (i < body.length) {
    // Skip whitespace, comments, braces.
    if (/\s/.test(body[i]) || body[i] === '{' || body[i] === '}') {
      i++;
      continue;
    }
    if (body.startsWith('/*', i)) {
      const end = body.indexOf('*/', i);
      i = end < 0 ? body.length : end + 2;
      continue;
    }
    if (body.startsWith('//', i)) {
      const end = body.indexOf('\n', i);
      i = end < 0 ? body.length : end + 1;
      continue;
    }
    // Parse an identifier.
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(body.slice(i));
    if (!m) {
      i++;
      continue;
    }
    const name = m[0];
    let j = i + name.length;
    while (j < body.length && /\s/.test(body[j])) j++;
    if (body[j] !== '(') {
      i = j;
      continue;
    }
    // Match balanced parens.
    let depth = 0;
    let k = j;
    for (; k < body.length; k++) {
      if (body[k] === '(') depth++;
      else if (body[k] === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    const argsText = body.slice(j + 1, k);
    entries.push({ name, args: splitTopLevel(argsText) });
    i = k + 1;
  }
  return entries;
}

/** Evaluate a numeric literal (handles `1.0f / 12.0f`, `0.01f`, `-9`). */
function num(expr) {
  if (expr === undefined) return 0;
  const cleaned = expr
    .replace(/f\b/g, '')
    .replace(/\(float\)/g, '')
    .trim();
  // Only allow digits, signs, dots, spaces, and a single '/'.
  if (!/^[-+*/.\d\s]+$/.test(cleaned)) return NaN;
  try {
    const v = Function(`"use strict"; return (${cleaned});`)();
    return typeof v === 'number' && Number.isFinite(v) ? v : NaN;
  } catch {
    return NaN;
  }
}

/** Describe a single field macro into { name, min, max, step, raw }. */
function describeField(entry) {
  const { name, args } = entry;
  switch (name) {
    case 'PARAM_FLOAT':
    case 'PARAM_INTEGER':
    case 'PARAM_STEP_BPM': {
      const pname = unquote(args[0]);
      const min = num(args[1]);
      const max = num(args[2]);
      const step = num(args[3]);
      return { name: pname, min, max, step: step > 0 ? step : 0 };
    }
    case 'PARAM_ENUM':
    case 'PARAM_ENUM_ORDERED': {
      const pname = unquote(args[0]);
      const namesArray = (args[4] || '').trim();
      const count = enumCounts.get(namesArray);
      const max = count && count > 0 ? count - 1 : Math.max(0, num(args[1]));
      return { name: pname, min: 0, max, step: 1, enum: true };
    }
    case 'PARAM_CHAR':
      return { name: unquote(args[0]), min: 0, max: 127, step: 0 };
    case 'PARAM_STEP':
      return { name: unquote(args[0]), min: 0, max: 15, step: 0 };
    case 'PARAM_CUSTOM': {
      const pname = unquote(args[0]);
      return { name: pname, min: num(args[1]), max: num(args[2]), step: 0 };
    }
    case 'PARAM_ARP_STATE':
      return { name: unquote(args[0]), min: 0, max: 2, step: 1 };
    case 'PARAM_ARP_ACTION':
      return { name: unquote(args[0]), min: 0, max: 7, step: 1 };
    default:
      return null;
  }
}

function unquote(s) {
  if (s === undefined) return '';
  const m = /"([^"]*)"/.exec(s);
  return m ? m[1] : s.trim();
}

/** Collect top-level `{ ... }` groups from an array body. */
function collectBraceGroups(body) {
  const groups = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '{') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (c === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        groups.push(body.slice(start, i));
        start = -1;
      }
    }
  }
  return groups;
}

// ── Parse engineBlocks: count and fieldCount per block ───────────────────────
const blocksBody = arrayBody(src, 'engineBlocks');
const blockGroups = collectBraceGroups(blocksBody);
const blocks = blockGroups.map((g, idx) => {
  const parts = splitTopLevel(g);
  return {
    name: BLOCK_NAMES[idx],
    count: Number(parts[3]),
    fieldCount: Number(parts[4]),
  };
});
if (blocks.length !== BLOCK_NAMES.length) {
  throw new Error(`expected ${BLOCK_NAMES.length} blocks, got ${blocks.length}`);
}

// ── Parse engine param field descriptors ─────────────────────────────────────
const paramsBody = arrayBody(src, 'pfm3EngineParams');
const paramEntries = collectEntries(paramsBody);
const fields = paramEntries.map(describeField);
if (fields.some((f) => f === null)) {
  throw new Error('unrecognized PARAM_* macro in pfm3EngineParams');
}

// ── Expand blocks x elements x fields into ordinal-indexed descriptors ────────
const out = [];
let fieldCursor = 0;
let ordinalBase = 0;
for (const block of blocks) {
  for (let e = 0; e < block.count; e++) {
    for (let f = 0; f < block.fieldCount; f++) {
      const desc = fields[fieldCursor + f];
      const ordinal = ordinalBase + e * block.fieldCount + f;
      out.push({
        ordinal,
        name: desc.name,
        min: desc.min,
        max: desc.max,
        step: desc.step,
        block: block.name,
      });
    }
  }
  fieldCursor += block.fieldCount;
  ordinalBase += block.count * block.fieldCount;
}

if (fieldCursor !== fields.length) {
  throw new Error(`field count mismatch: used ${fieldCursor}, have ${fields.length}`);
}

// ── Parse commonBlocks + pfm3CommonParams ────────────────────────────────────
const commonBlocksBody = arrayBody(src, 'commonBlocks');
const commonBlockGroups = collectBraceGroups(commonBlocksBody);
const commonBlocks = commonBlockGroups.map((g, idx) => {
  const parts = splitTopLevel(g);
  return {
    name: COMMON_BLOCK_NAMES[idx],
    count: Number(parts[3]),
    fieldCount: Number(parts[4]),
  };
});
if (commonBlocks.length !== COMMON_BLOCK_NAMES.length) {
  throw new Error(
    `expected ${COMMON_BLOCK_NAMES.length} common blocks, got ${commonBlocks.length}`,
  );
}

const commonParamsBody = arrayBody(src, 'pfm3CommonParams');
const commonParamEntries = collectEntries(commonParamsBody);
const commonFields = commonParamEntries.map(describeField);
if (commonFields.some((f) => f === null)) {
  throw new Error('unrecognized PARAM_* macro in pfm3CommonParams');
}

// ── Expand common blocks x elements x fields into ordinal-indexed descriptors ─
const commonOut = [];
let commonFieldCursor = 0;
let commonIndex = 0;
for (const block of commonBlocks) {
  for (let e = 0; e < block.count; e++) {
    for (let f = 0; f < block.fieldCount; f++) {
      const desc = commonFields[commonFieldCursor + f];
      commonOut.push({
        ordinal: PFM3_COMMON_BASE + commonIndex,
        name: desc.name,
        min: desc.min,
        max: desc.max,
        step: desc.step,
        block: block.name,
      });
      commonIndex++;
    }
  }
  commonFieldCursor += block.fieldCount;
}

if (commonFieldCursor !== commonFields.length) {
  throw new Error(
    `common field count mismatch: used ${commonFieldCursor}, have ${commonFields.length}`,
  );
}

// ── Emit TypeScript ──────────────────────────────────────────────────────────
const header = `// AUTO-GENERATED by utils/genPfm3Params.mjs — do not edit by hand.
// Source: firmware/src/app/engine/pfm3/Pfm3ParamTable.cpp
// Engine ordinals 0..${out.length - 1} (${out.length} parameters).
// Common ordinals ${PFM3_COMMON_BASE}..${PFM3_COMMON_BASE + commonOut.length - 1} (${commonOut.length} parameters).

export interface Pfm3ParamDesc {
  ordinal: number;
  name: string;
  min: number;
  max: number;
  step: number;
  block: string;
}

export const PFM3_PARAM_COUNT = ${out.length};

export const PFM3_PARAMS: Pfm3ParamDesc[] = [
`;

const formatRow = (p) =>
  `  { ordinal: ${p.ordinal}, name: ${JSON.stringify(p.name)}, min: ${p.min}, max: ${p.max}, step: ${p.step}, block: ${JSON.stringify(p.block)} },`;

const rows = out.map(formatRow).join('\n');
const commonRows = commonOut.map(formatRow).join('\n');

const commonBlock = `
];

export const PFM3_COMMON_BASE = ${PFM3_COMMON_BASE};

export const PFM3_COMMON_PARAMS: Pfm3ParamDesc[] = [
${commonRows}
];

/** Resolve an engine (0..244) or common (>= 1000) ordinal to its descriptor. */
function descFor(ordinal: number): Pfm3ParamDesc | undefined {
  if (ordinal >= PFM3_COMMON_BASE) return PFM3_COMMON_PARAMS[ordinal - PFM3_COMMON_BASE];
  return PFM3_PARAMS[ordinal];
}
`;

const footer = `
/** Convert a UI value to the protocol step index for an ordinal. */
export function valueToStep(ordinal: number, value: number): number {
  const d = descFor(ordinal);
  if (!d || d.step <= 0) return Math.round(value);
  const n = Math.round((value - d.min) / d.step);
  const maxN = Math.round((d.max - d.min) / d.step);
  return Math.max(0, Math.min(maxN, n));
}

/** Convert a protocol step index back to a UI value for an ordinal. */
export function stepToValue(ordinal: number, stepIndex: number): number {
  const d = descFor(ordinal);
  if (!d) return stepIndex;
  if (d.step <= 0) return stepIndex;
  return d.min + stepIndex * d.step;
}

/** Human-readable description of a param change, for debug logging. */
export function describeParam(ordinal: number, step: number): string {
  const d = descFor(ordinal);
  if (!d) return \`ord=\${ordinal} step=\${step} (unknown)\`;
  const name = d.name ? \`\${d.block}/\${d.name}\` : d.block;
  return \`\${name} ord=\${ordinal} step=\${step} value=\${stepToValue(ordinal, step)}\`;
}
`;

writeFileSync(OUT, header + rows + commonBlock + footer);
console.log(
  `Wrote ${OUT} (${out.length} engine + ${commonOut.length} common parameters)`,
);
