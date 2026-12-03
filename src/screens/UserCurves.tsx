import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import styled from 'styled-components';
import { useTranslation } from 'react-i18next';
import { usePreenfm3Serial } from '../serial/usePreenfm3Serial';
import { useUserTablesStore } from '../stores/userTablesStore';
import type { UserTableDump } from '../serial/preenfm3Parse';
import {
  ENV_LEN,
  OSC_LEN,
  BUILTIN_WAVE_NAMES,
  downmixToMono,
  normalize,
  resampleToLength,
} from '../serial/wavImport';
import {
  loopByAmount,
  softenByAmount,
  tiltByAmount,
  type LoopAmount,
  type SoftenAmount,
  type TiltAmount,
} from '../serial/waveOps';
import { magnitudeSpectrumDb } from '../serial/fft';
import { anchorEnds, gaussianSmooth, isAnchored, linearRamp } from '../serial/envOps';

const OSC_PLOT_W = 1024;
const ENV_PLOT_W = 640;
const SPECTRUM_H = 140;
const SPECTRUM_FLOOR_DB = -80;
const EMPTY_SAMPLES: number[] = [];

interface UserCurveDef {
  id: string;
  label: string;
  target: number;
  kind: 'wave' | 'env';
  group: 'osc' | 'env' | 'builtin';
}

const WAVE_COLOR = '#ffd400';
const ENV_COLOR = '#7fd4ff';

const curveColor = (kind: 'wave' | 'env') => (kind === 'wave' ? WAVE_COLOR : ENV_COLOR);

const curveTitle = (curve: UserCurveDef) => {
  const n = curve.id.replace(/\D/g, '');
  if (curve.group === 'builtin') {
    return `Built-in waveform ${n} — ${curve.label}`;
  }
  return curve.kind === 'wave' ? `Oscillator User ${n}` : `Envelope User ${n}`;
};

const CURVES: UserCurveDef[] = [
  { id: 'osc1', label: 'Osc Usr 1', target: 21, kind: 'wave', group: 'osc' },
  { id: 'osc2', label: 'Osc Usr 2', target: 22, kind: 'wave', group: 'osc' },
  { id: 'osc3', label: 'Osc Usr 3', target: 23, kind: 'wave', group: 'osc' },
  { id: 'osc4', label: 'Osc Usr 4', target: 24, kind: 'wave', group: 'osc' },
  { id: 'osc5', label: 'Osc Usr 5', target: 25, kind: 'wave', group: 'osc' },
  { id: 'osc6', label: 'Osc Usr 6', target: 26, kind: 'wave', group: 'osc' },
  { id: 'env1', label: 'Env Usr 1', target: 31, kind: 'env', group: 'env' },
  { id: 'env2', label: 'Env Usr 2', target: 32, kind: 'env', group: 'env' },
  { id: 'env3', label: 'Env Usr 3', target: 33, kind: 'env', group: 'env' },
  { id: 'env4', label: 'Env Usr 4', target: 34, kind: 'env', group: 'env' },
  { id: 'builtin1', label: BUILTIN_WAVE_NAMES[41], target: 41, kind: 'wave', group: 'builtin' },
  { id: 'builtin2', label: BUILTIN_WAVE_NAMES[42], target: 42, kind: 'wave', group: 'builtin' },
  { id: 'builtin3', label: BUILTIN_WAVE_NAMES[43], target: 43, kind: 'wave', group: 'builtin' },
  { id: 'builtin4', label: BUILTIN_WAVE_NAMES[44], target: 44, kind: 'wave', group: 'builtin' },
  { id: 'builtin5', label: BUILTIN_WAVE_NAMES[45], target: 45, kind: 'wave', group: 'builtin' },
  { id: 'builtin6', label: BUILTIN_WAVE_NAMES[46], target: 46, kind: 'wave', group: 'builtin' },
];

const Container = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: auto;
`;

const SubTabs = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  justify-content: space-between;
`;

const SubTabGroup = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
`;

const SubTab = styled.button<{ $active: boolean }>`
  background: ${(p) => (p.$active ? p.theme.colors.navActive : p.theme.colors.button)};
  color: ${(p) => (p.$active ? p.theme.colors.primary : p.theme.colors.text)};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 6px 12px;
  font-size: 0.85rem;
  font-weight: ${(p) => (p.$active ? 700 : 500)};
  cursor: pointer;
  transition: background 0.15s, color 0.15s;

  &:hover {
    background: ${(p) => (p.$active ? p.theme.colors.navActive : p.theme.colors.buttonHover)};
  }
`;

const Panel = styled.div`
  display: flex;
  flex-direction: column;
  gap: 10px;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  padding: 16px;
`;

const Toolbar = styled.div`
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 8px;
`;

const ToolbarLeft = styled.div`
  display: flex;
  gap: 8px;
  justify-self: start;
`;

const ToolbarRight = styled.div`
  display: flex;
  gap: 8px;
  justify-self: end;
`;

const ToolbarCenter = styled.div`
  display: flex;
  justify-content: center;
`;

const EnvWarning = styled.div`
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  font-size: 0.8rem;
  font-weight: 600;
  color: #f0b429;
  background: rgba(40, 32, 10, 0.9);
  border: 1px solid rgba(240, 180, 41, 0.5);
  border-radius: 6px;
  padding: 4px 10px;
  white-space: nowrap;
  pointer-events: none;
`;

const BuiltinHint = styled.div`
  font-size: 0.78rem;
  color: ${(p) => p.theme.colors.textMuted};
  background: rgba(240, 180, 41, 0.08);
  border: 1px solid rgba(240, 180, 41, 0.35);
  border-radius: 6px;
  padding: 6px 10px;
  margin-top: 8px;
`;

const Popup = styled.div<{ $ok: boolean }>`
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, calc(-50% - 200px));
  z-index: 1000;
  padding: 14px 22px;
  border-radius: 8px;
  font-size: 1rem;
  font-weight: 600;
  color: ${(p) => (p.$ok ? '#7ddc8b' : '#ff7f7f')};
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => (p.$ok ? '#7ddc8b' : '#ff7f7f')};
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45);
  pointer-events: none;
`;

const ActionButton = styled.button`
  background: ${(p) => p.theme.colors.button};
  color: ${(p) => p.theme.colors.text};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 7px 14px;
  font-size: 0.85rem;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;

  &:hover:not(:disabled) {
    background: ${(p) => p.theme.colors.buttonHover};
    border-color: ${(p) => p.theme.colors.borderHover};
  }

  &:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
`;

const BottomBar = styled.div`
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: center;
  padding-top: 4px;
`;

const NameInput = styled.input`
  width: 5.5ch;
  font-family: var(--app-font-digit);
  font-size: 1.35rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-align: center;
  text-transform: uppercase;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 4px 6px;

  &:focus {
    outline: none;
    border-color: ${(p) => p.theme.colors.borderHover};
  }

  &:read-only {
    opacity: 0.6;
    cursor: default;
  }
`;

const MenuWrap = styled.div`
  position: relative;
`;

const BuiltinMenuWrap = styled(MenuWrap)`
  margin-left: auto;
`;

const Menu = styled.div<{ $down?: boolean }>`
  position: absolute;
  ${(p) => (p.$down ? 'top: calc(100% + 6px);' : 'bottom: calc(100% + 6px);')}
  left: 0;
  z-index: 10;
  min-width: 180px;
  display: flex;
  flex-direction: column;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 4px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35);

  /* Invisible bridge covering the 6px gap to the button, so moving the pointer
     from the button to the menu never leaves the wrapper. */
  &::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    ${(p) => (p.$down ? 'bottom: 100%;' : 'top: 100%;')}
    height: 6px;
  }
`;

const MenuItem = styled.button`
  text-align: left;
  background: transparent;
  color: ${(p) => p.theme.colors.text};
  border: none;
  border-radius: 4px;
  padding: 7px 10px;
  font-size: 0.85rem;
  cursor: pointer;

  &:hover {
    background: ${(p) => p.theme.colors.buttonHover};
  }
`;

const CurveScroll = styled.div`
  width: 100%;
  overflow-x: auto;
  overflow-y: hidden;
`;

const SpectrumArea = styled.div<{ $width: number }>`
  position: relative;
  width: ${(p) => p.$width}px;
  margin: 0 auto;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  height: 140px;
  overflow: hidden;
`;

const SpecScaleButtons = styled.div`
  position: absolute;
  top: 4px;
  right: 6px;
  z-index: 2;
  display: flex;
  gap: 4px;
`;

const SpecScaleButton = styled.button<{ $active: boolean }>`
  background: ${(p) => (p.$active ? p.theme.colors.navActive : p.theme.colors.button)};
  color: ${(p) => (p.$active ? p.theme.colors.primary : p.theme.colors.text)};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 4px;
  padding: 2px 7px;
  font-size: 0.72rem;
  font-weight: ${(p) => (p.$active ? 700 : 500)};
  cursor: pointer;
  opacity: 0.9;
  transition: background 0.15s, color 0.15s;

  &:hover {
    background: ${(p) => (p.$active ? p.theme.colors.navActive : p.theme.colors.buttonHover)};
  }
`;

const SpectrumSvg = styled.svg`
  display: block;
  width: 100%;
  height: 100%;
  color: ${(p) => p.theme.colors.textMuted};
`;

const CurveArea = styled.div<{ $width: number }>`
  position: relative;
  width: ${(p) => p.$width}px;
  margin: 0 auto;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  min-height: 320px;
  height: 45vh;
  overflow: hidden;
`;

const CurveSvg = styled.svg`
  display: block;
  width: 100%;
  height: 100%;
  color: ${(p) => p.theme.colors.textMuted};
`;

const CurveTitle = styled.div<{ $color: string }>`
  position: absolute;
  top: 8px;
  left: 12px;
  font-size: 0.85rem;
  font-weight: 600;
  color: ${(p) => p.$color};
`;

const BarGap = styled.div`
  width: 16px;
`;

const StatusLine = styled.div`
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  font-size: 0.8rem;
  color: ${(p) => p.theme.colors.textMuted};
`;

export function UserCurves() {
  const { t } = useTranslation();
  const { state, dumpUserTable, pushUserTable, persistUserTable } = usePreenfm3Serial();
  const [active, setActive] = useState<UserCurveDef>(CURVES[0]);
  const [selectedOsc, setSelectedOsc] = useState(0);
  const [selectedEnv, setSelectedEnv] = useState(0);
  const [selectedBuiltin, setSelectedBuiltin] = useState(0);
  const [dump, setDump] = useState<UserTableDump | null>(null);
  const [edited, setEdited] = useState<number[] | null>(null);
  const [waveName, setWaveName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [openMenu, setOpenMenu] = useState<
    'osc' | 'env' | 'builtin' | 'smooth' | 'loop' | 'tilt' | null
  >(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const topMenusRef = useRef<HTMLDivElement | null>(null);
  const messageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const paintingRef = useRef(false);
  const lastPaintRef = useRef<{ idx: number; value: number } | null>(null);
  const strokeStartRef = useRef<number[] | null>(null);
  const historyRef = useRef<number[][]>([]);
  const [historyDepth, setHistoryDepth] = useState(0);
  const [height, setHeight] = useState(320);
  const [specHarmonics, setSpecHarmonics] = useState<number>(512);

  const connected = state.connected;

  const isBuiltin = active.group === 'builtin';
  const targetLen = isBuiltin
    ? edited?.length ?? dump?.samples.length ?? OSC_LEN
    : active.kind === 'wave'
      ? OSC_LEN
      : ENV_LEN;
  const plotW = active.kind === 'wave' ? OSC_PLOT_W : ENV_PLOT_W;

  const HISTORY_LIMIT = 10;

  const pushHistory = useCallback((snapshot: number[] | null | undefined) => {
    if (!snapshot) return;
    const stack = historyRef.current;
    stack.push(snapshot.slice());
    if (stack.length > HISTORY_LIMIT) stack.shift();
    setHistoryDepth(stack.length);
  }, []);

  const clearAll = useCallback(() => {
    setEdited((prev) => {
      if (!prev || prev.length === 0) return prev;
      pushHistory(prev);
      return new Array<number>(prev.length).fill(0);
    });
    lastPaintRef.current = null;
  }, [pushHistory]);

  const undo = useCallback(() => {
    const stack = historyRef.current;
    const prev = stack.pop();
    setHistoryDepth(stack.length);
    if (prev) {
      setEdited(prev.slice());
      lastPaintRef.current = null;
    }
  }, []);

  const showMessage = useCallback((text: string, ok: boolean) => {
    if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
    setMessage({ text, ok });
    messageTimerRef.current = setTimeout(() => {
      setMessage(null);
      messageTimerRef.current = null;
    }, 2000);
  }, []);

  useEffect(
    () => () => {
      if (messageTimerRef.current) clearTimeout(messageTimerRef.current);
    },
    [],
  );

  // Standard dismissal: close the menu on outside click or Escape.
  useEffect(() => {
    if (!openMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        !menuWrapRef.current?.contains(target) &&
        !topMenusRef.current?.contains(target)
      ) {
        setOpenMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    // Defer so the click that opened the menu does not immediately close it.
    const id = setTimeout(() => {
      document.addEventListener('pointerdown', onPointerDown);
    }, 0);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(id);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenu]);

  const load = useCallback(
    async (options?: { undoable?: boolean }) => {
      if (!connected) {
        setError('Not connected. Open the Preenfm3 tab and connect first.');
        setDump(null);
        setEdited(null);
        showMessage('ERROR: not connected', false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const result = await dumpUserTable(active.target);
        if (options?.undoable) pushHistory(edited);
        setDump(result);
        setWaveName((result.name ?? '').slice(0, 4));
        // Built-in waves keep the device-reported (power-of-two) size as-is.
        setEdited(
          isBuiltin
            ? result.samples.slice()
            : resampleToLength(result.samples, targetLen),
        );
        showMessage('Pull successful', true);
      } catch (e) {
        setError((e as Error).message);
        setDump(null);
        setEdited(null);
        showMessage('ERROR: ' + (e as Error).message, false);
      } finally {
        setLoading(false);
      }
    },
    [connected, active.target, isBuiltin, targetLen, dumpUserTable, showMessage, pushHistory, edited],
  );

  const push = useCallback(async () => {
    if (!connected) {
      setError('Not connected. Open the Preenfm3 tab and connect first.');
      showMessage('ERROR: not connected', false);
      return;
    }
    const data = edited ?? dump?.samples;
    if (!data || data.length === 0) {
      setError('No data to push.');
      showMessage('ERROR: no data to push', false);
      return;
    }
    const n = active.id.replace(/\D/g, '');
    const fallbackName = isBuiltin
      ? active.label
      : `${active.kind === 'wave' ? 'W' : 'E'}${n}`;
    const name = (waveName.trim() || fallbackName).slice(0, 4).padEnd(4, ' ');
    setPushing(true);
    setError(null);
    try {
      await pushUserTable(active.target, name, data);
      showMessage('Push successful', true);
    } catch (e) {
      setError((e as Error).message);
      showMessage('ERROR: ' + (e as Error).message, false);
    } finally {
      setPushing(false);
    }
  }, [connected, edited, dump, active, isBuiltin, pushUserTable, showMessage, waveName]);

  const saveOnSd = useCallback(async () => {
    if (!connected) {
      setError('Not connected. Open the Preenfm3 tab and connect first.');
      showMessage('ERROR: not connected', false);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await persistUserTable(active.target);
      showMessage('Save successful', true);
    } catch (e) {
      setError((e as Error).message);
      showMessage('ERROR: ' + (e as Error).message, false);
    } finally {
      setSaving(false);
    }
  }, [connected, active.target, persistUserTable, showMessage]);

  const applyLoop = useCallback(
    (amount: LoopAmount) => {
      setOpenMenu(null);
      setEdited((prev) => {
        if (!prev || prev.length === 0) return prev;
        pushHistory(prev);
        return loopByAmount(prev, amount);
      });
    },
    [pushHistory],
  );

  const applySoften = useCallback(
    (amount: SoftenAmount) => {
      setOpenMenu(null);
      setEdited((prev) => {
        if (!prev || prev.length === 0) return prev;
        pushHistory(prev);
        return softenByAmount(prev, amount);
      });
    },
    [pushHistory],
  );

  const applyTilt = useCallback(
    (amount: TiltAmount) => {
      setOpenMenu(null);
      setEdited((prev) => {
        if (!prev || prev.length === 0) return prev;
        pushHistory(prev);
        return tiltByAmount(prev, amount);
      });
    },
    [pushHistory],
  );

  const applyNormalize = useCallback(() => {
    setEdited((prev) => {
      if (!prev || prev.length === 0) return prev;
      pushHistory(prev);
      return normalize(prev);
    });
    lastPaintRef.current = null;
  }, [pushHistory]);

  const applyEnvTransform = useCallback(
    (fn: (samples: number[]) => number[]) => {
      setOpenMenu(null);
      setEdited((prev) => {
        if (!prev || prev.length === 0) return prev;
        pushHistory(prev);
        return fn(prev);
      });
      lastPaintRef.current = null;
    },
    [pushHistory],
  );

  const handleImportFile = useCallback(
    async (file: File) => {
      if (active.kind !== 'wave') {
        showMessage('ERROR: import is only for oscillators', false);
        return;
      }
      const lower = file.name.toLowerCase();
      if (!lower.endsWith('.wav') && file.type !== 'audio/wav' && file.type !== 'audio/x-wav') {
        showMessage('ERROR: only .wav files are supported', false);
        return;
      }
      try {
        const arrayBuffer = await file.arrayBuffer();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) throw new Error('Web Audio not supported');
        const ctx = new AudioCtx();
        let audio: AudioBuffer;
        try {
          audio = await ctx.decodeAudioData(arrayBuffer);
        } finally {
          void ctx.close();
        }
        const channels: Float32Array[] = [];
        for (let c = 0; c < audio.numberOfChannels; c++) {
          channels.push(audio.getChannelData(c));
        }
        const mono = downmixToMono(channels);
        const normalized = normalize(mono);
        pushHistory(edited);
        setEdited(resampleToLength(normalized, targetLen));
        const baseName = file.name.replace(/\.[^.]+$/, '');
        if (baseName) setWaveName(baseName.slice(0, 4));
        setError(null);
        showMessage('Import successful', true);
      } catch (e) {
        showMessage('ERROR: ' + (e as Error).message, false);
      }
    },
    [active.kind, targetLen, showMessage, pushHistory, edited],
  );

  // The table index within the shared user-tables store (osc 0..5, env 0..3).
  // Built-in waveforms (41..46) are not part of that store, so index -1.
  const storeIndex =
    active.group === 'osc'
      ? active.target - 21
      : active.group === 'env'
        ? active.target - 31
        : -1;
  const cachedTable = useUserTablesStore((st) =>
    active.group === 'osc'
      ? st.osc[storeIndex]
      : active.group === 'env'
        ? st.env[storeIndex]
        : null,
  );
  const cachedName = useUserTablesStore((st) =>
    active.group === 'osc'
      ? st.names.osc[storeIndex]
      : active.group === 'env'
        ? st.names.env[storeIndex]
        : null,
  );
  const setOscTable = useUserTablesStore((st) => st.setOsc);
  const setEnvTable = useUserTablesStore((st) => st.setEnv);
  const oscNames = useUserTablesStore((st) => st.names.osc);
  const envNames = useUserTablesStore((st) => st.names.env);

  // Remember the last selection of each kind so each selector button keeps
  // showing its own label while another kind is being edited.
  useEffect(() => {
    if (active.group === 'osc') setSelectedOsc(active.target - 21);
    else if (active.group === 'env') setSelectedEnv(active.target - 31);
    else setSelectedBuiltin(active.target - 41);
  }, [active]);

  const oscLabel = (index: number) => (oscNames[index] ?? '').trim() || '<empty>';
  const envLabel = (index: number) => (envNames[index] ?? '').trim() || '<empty>';
  const builtinCurves = CURVES.filter((curve) => curve.group === 'builtin');
  const builtinLabel = (index: number) => builtinCurves[index]?.label ?? '';

  // On tab switch, seed from the shared cache when available; otherwise dump.
  // Switching tabs clears the undo history and the auto-load is not undoable.
  useEffect(() => {
    historyRef.current = [];
    setHistoryDepth(0);
    setWaveName('');
    if (cachedTable) {
      setEdited(resampleToLength(cachedTable, targetLen));
      setDump(null);
      setWaveName((cachedName ?? '').slice(0, 4));
      return;
    }
    setEdited(null);
    void load({ undoable: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active.id]);

  // Keep the shared cache in sync with local edits (drawing, transforms,
  // import, pull) so operator panels and the Global tab stay consistent.
  // Built-in waveforms (targets 41..46) live outside the store.
  useEffect(() => {
    if (!edited || storeIndex < 0) return;
    if (active.group === 'osc') setOscTable(storeIndex, edited, waveName || null);
    else if (active.group === 'env') setEnvTable(storeIndex, edited, waveName || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edited, waveName, active.id]);

  // Track the drawing area height for the SVG viewport (width is fixed).
  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      setHeight(el.clientHeight);
    });
    observer.observe(el);
    setHeight(el.clientHeight);
    return () => observer.disconnect();
  }, []);

  const padTop = 36;
  const padBottom = 12;
  const padLeft = 46;
  const padRight = 12;
  const width = plotW + padLeft + padRight;
  const color = curveColor(active.kind);
  const samples = useMemo(() => edited ?? dump?.samples ?? EMPTY_SAMPLES, [edited, dump]);
  const n = samples.length;

  const min = active.kind === 'wave' ? -1 : 0;
  const max = 1;
  const span = max - min;
  const innerW = Math.max(1, plotW);
  const innerH = Math.max(1, height - padTop - padBottom);

  const valueToY = (v: number) => padTop + innerH * (1 - (v - min) / span);

  const paint = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg || n === 0) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const x = ((clientX - rect.left) / rect.width) * width;
      const y = ((clientY - rect.top) / rect.height) * height;
      const step = innerW / Math.max(1, n);
      const idx = Math.floor((x - padLeft) / step);
      if (idx < 0 || idx >= n) return;
      const raw = min + (1 - (y - padTop) / innerH) * span;
      const value = Math.min(max, Math.max(min, raw));

      const last = lastPaintRef.current;
      lastPaintRef.current = { idx, value };

      setEdited((prev) => {
        if (!prev) return prev;
        const next = prev.slice();
        let changed = false;
        // Fill every column between the previous and current position so fast
        // drags do not skip steps. Values are linearly interpolated.
        if (last && Math.abs(last.idx - idx) > 1) {
          const from = Math.min(last.idx, idx);
          const to = Math.max(last.idx, idx);
          for (let i = from; i <= to; i++) {
            const t = (i - last.idx) / (idx - last.idx);
            const v = last.value + (value - last.value) * t;
            if (Math.abs(next[i] - v) > 1e-6) {
              next[i] = v;
              changed = true;
            }
          }
        } else if (Math.abs(next[idx] - value) > 1e-6) {
          next[idx] = value;
          changed = true;
        }
        return changed ? next : prev;
      });
    },
    [width, height, innerW, innerH, padLeft, padTop, min, max, span, n],
  );

  const handlePointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (n === 0) return;
    paintingRef.current = true;
    lastPaintRef.current = null;
    strokeStartRef.current = edited ? edited.slice() : null;
    e.currentTarget.setPointerCapture(e.pointerId);
    paint(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!paintingRef.current) return;
    paint(e.clientX, e.clientY);
  };

  const endPaint = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!paintingRef.current) return;
    paintingRef.current = false;
    lastPaintRef.current = null;
    // A drawing stroke is one undoable action.
    if (strokeStartRef.current && edited) {
      let changed = strokeStartRef.current.length !== edited.length;
      if (!changed) {
        for (let i = 0; i < edited.length; i++) {
          if (strokeStartRef.current[i] !== edited[i]) {
            changed = true;
            break;
          }
        }
      }
      if (changed) pushHistory(strokeStartRef.current);
    }
    strokeStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Vertical axis ticks: oscillators -1..+1 step 0.1, envelopes 0..100% step 10%.
  const ticks: number[] = [];
  for (let v = min; v <= max + 1e-9; v += 0.1) {
    ticks.push(Math.round(v * 10) / 10);
  }
  const tickLabel = (v: number) =>
    active.kind === 'wave' ? v.toFixed(1) : `${Math.round(v * 100)}%`;

  let points = '';
  if (n > 0) {
    const coords: string[] = [];
    if (active.kind === 'env') {
      // Step plot: each sample occupies one column of width innerW / n.
      const step = innerW / n;
      for (let i = 0; i < n; i++) {
        const x0 = padLeft + i * step;
        const x1 = padLeft + (i + 1) * step;
        const clamped = Math.min(max, Math.max(min, samples[i]));
        const y = valueToY(clamped);
        coords.push(`${x0.toFixed(2)},${y.toFixed(2)}`);
        coords.push(`${x1.toFixed(2)},${y.toFixed(2)}`);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const x = padLeft + (innerW * i) / Math.max(1, n - 1);
        const clamped = Math.min(max, Math.max(min, samples[i]));
        const y = valueToY(clamped);
        coords.push(`${x.toFixed(2)},${y.toFixed(2)}`);
      }
    }
    points = coords.join(' ');
  }

  // Vertical separators so the individual envelope steps are visible.
  const envColumns: number[] = [];
  if (active.kind === 'env' && n > 0) {
    const step = innerW / n;
    for (let i = 0; i <= n; i++) {
      envColumns.push(padLeft + i * step);
    }
  }

  const specTop = 8;
  const specBottom = SPECTRUM_H - 24;
  const specH = specBottom - specTop;

  const envNeedsAnchor =
    active.kind === 'env' && n > 1 && !isAnchored(samples);

  const spectrum = useMemo(() => {
    if (active.kind !== 'wave' || samples.length === 0) return { points: '', bins: 0 };
    const db = magnitudeSpectrumDb(samples, SPECTRUM_FLOOR_DB);
    if (db.length === 0) return { points: '', bins: 0 };
    // Rescale to the selected number of harmonics (clamped to available bins).
    const shown = Math.min(specHarmonics, db.length);
    const points = db
      .slice(0, shown)
      .map((v, i) => {
        const x = padLeft + (i / Math.max(1, shown - 1)) * plotW;
        const y = specBottom - ((Math.max(SPECTRUM_FLOOR_DB, v) - SPECTRUM_FLOOR_DB) / -SPECTRUM_FLOOR_DB) * specH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { points, bins: shown };
  }, [active.kind, samples, specHarmonics, padLeft, plotW, specBottom, specH]);

  // Frequency axis ticks (harmonic index of the single-cycle table).
  const specTicks = useMemo(() => {
    if (spectrum.bins === 0) return [];
    const maxHarmonic = spectrum.bins - 1;
    // Adaptive step: aim for roughly 9 ticks across the visible range.
    const step = Math.max(1, Math.round(spectrum.bins / 8));
    const out: { x: number; label: string }[] = [];
    for (let h = 0; h <= maxHarmonic; h += step) {
      out.push({
        x: padLeft + (h / Math.max(1, maxHarmonic)) * plotW,
        label: h === 0 ? 'DC' : `${h}`,
      });
    }
    return out;
  }, [spectrum.bins, padLeft, plotW]);

  return (
    <Container>
      <SubTabs>
        <SubTabGroup ref={topMenusRef}>
          <MenuWrap onPointerLeave={() => setOpenMenu(null)}>
            <SubTab
              type="button"
              $active={active.group === 'osc'}
              onClick={() => setOpenMenu(openMenu === 'osc' ? null : 'osc')}
            >
              {t('user.oscSelector', 'User Osc')}: {oscLabel(selectedOsc)}
            </SubTab>
            {openMenu === 'osc' && (
              <Menu $down>
                {CURVES.filter((curve) => curve.group === 'osc').map(
                  (curve, i) => (
                    <MenuItem
                      type="button"
                      key={curve.id}
                      onClick={() => {
                        setActive(curve);
                        setOpenMenu(null);
                      }}
                    >
                      {i + 1} - {oscLabel(i)}
                    </MenuItem>
                  ),
                )}
              </Menu>
            )}
          </MenuWrap>

          <MenuWrap onPointerLeave={() => setOpenMenu(null)}>
            <SubTab
              type="button"
              $active={active.group === 'env'}
              onClick={() => setOpenMenu(openMenu === 'env' ? null : 'env')}
            >
              {t('user.envSelector', 'User Env')}: {envLabel(selectedEnv)}
            </SubTab>
            {openMenu === 'env' && (
              <Menu $down>
                {CURVES.filter((curve) => curve.group === 'env').map(
                  (curve, i) => (
                    <MenuItem
                      type="button"
                      key={curve.id}
                      onClick={() => {
                        setActive(curve);
                        setOpenMenu(null);
                      }}
                    >
                      {i + 1} - {envLabel(i)}
                    </MenuItem>
                  ),
                )}
              </Menu>
            )}
          </MenuWrap>

          <BuiltinMenuWrap onPointerLeave={() => setOpenMenu(null)}>
            <SubTab
              type="button"
              $active={active.group === 'builtin'}
              onClick={() => setOpenMenu(openMenu === 'builtin' ? null : 'builtin')}
            >
              {t('user.builtinSelector', 'Builtin Osc')}: {builtinLabel(selectedBuiltin)}
            </SubTab>
            {openMenu === 'builtin' && (
              <Menu $down>
                {builtinCurves.map((curve, i) => (
                  <MenuItem
                    type="button"
                    key={curve.id}
                    onClick={() => {
                      setActive(curve);
                      setOpenMenu(null);
                    }}
                  >
                    {i + 1} - {curve.label}
                  </MenuItem>
                ))}
              </Menu>
            )}
          </BuiltinMenuWrap>
        </SubTabGroup>
      </SubTabs>

      <Panel>
        <Toolbar>
          <ToolbarLeft>
            <ActionButton type="button" onClick={() => void load({ undoable: true })} disabled={loading}>
              {t('user.pull', 'Pull')}
            </ActionButton>
            <ActionButton
              type="button"
              onClick={() => void push()}
              disabled={loading || pushing || !connected}
            >
              {t('user.push', 'Push')}
            </ActionButton>
          </ToolbarLeft>
          <ToolbarCenter>
            <NameInput
              type="text"
              value={waveName}
              maxLength={4}
              spellCheck={false}
              autoComplete="off"
              placeholder="NAME"
              readOnly={isBuiltin}
              title={t('user.name', 'Table name (4 chars)')}
              onChange={(e) => setWaveName(e.target.value.slice(0, 4))}
            />
          </ToolbarCenter>
          <ToolbarRight>
            {active.kind === 'wave' && (
              <ActionButton type="button" onClick={() => fileInputRef.current?.click()}>
                {t('user.import', 'Import')}
              </ActionButton>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept=".wav,audio/wav,audio/x-wav"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
                e.target.value = '';
              }}
            />
            {!isBuiltin && (
              <ActionButton
                type="button"
                onClick={() => void saveOnSd()}
                disabled={loading || pushing || saving || !connected}
              >
                {t('user.saveSd', 'Save on SD card')}
              </ActionButton>
            )}
          </ToolbarRight>
        </Toolbar>

        {isBuiltin && (
          <BuiltinHint>
            {t(
              'user.builtinHintLive',
              'Built-in waveforms are live RAM only — pushes are lost on reboot.',
            )}
            {active.target === 41 && (
              <>
                {' '}
                {t(
                  'user.builtinHintShared',
                  'Target 41 is shared with the LFO and FX (distortion, BP filter) — changing it affects those too.',
                )}
              </>
            )}
          </BuiltinHint>
        )}

        <CurveScroll>
          <CurveArea ref={areaRef} $width={width}>
          {envNeedsAnchor && (
            <EnvWarning>
              {t(
                'user.envWarning',
                'Envelope must start at 0% and end at 100% — use Anchor to fix',
              )}
            </EnvWarning>
          )}
          <CurveSvg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            style={{ cursor: n > 0 ? 'crosshair' : 'default', touchAction: 'none' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endPaint}
            onPointerLeave={endPaint}
            onPointerCancel={endPaint}
          >
            {envColumns.map((x, i) => (
              <line
                key={`col-${i}`}
                x1={x}
                y1={padTop}
                x2={x}
                y2={height - padBottom}
                stroke="rgba(128,128,128,0.12)"
                strokeWidth={1}
              />
            ))}
            {ticks.map((v) => {
              const y = valueToY(v);
              const isZero = Math.abs(v) < 1e-9;
              return (
                <g key={v}>
                  <line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke={isZero ? 'rgba(150,150,150,0.55)' : 'rgba(128,128,128,0.3)'}
                    strokeWidth={1}
                  />
                  <text
                    x={padLeft - 6}
                    y={y}
                    textAnchor="end"
                    dominantBaseline="middle"
                    fontSize={9}
                    fill="currentColor"
                  >
                    {tickLabel(v)}
                  </text>
                </g>
              );
            })}
            {n > 0 && (
              <polyline
                points={points}
                fill="none"
                stroke={color}
                strokeWidth={1.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
          </CurveSvg>
          <CurveTitle $color={color}>{curveTitle(active)}</CurveTitle>
          {loading && <StatusLine>Loading…</StatusLine>}
          {!loading && error && <StatusLine>{error}</StatusLine>}
          {!loading && !error && n === 0 && <StatusLine>No data</StatusLine>}
          </CurveArea>
        </CurveScroll>

        {active.kind === 'wave' && (
          <CurveScroll>
            <SpectrumArea $width={width}>
              <SpecScaleButtons>
                {[512, 128, 32].map((h) => (
                  <SpecScaleButton
                    key={h}
                    type="button"
                    $active={specHarmonics === h}
                    onClick={() => setSpecHarmonics(h)}
                  >
                    {h}
                  </SpecScaleButton>
                ))}
              </SpecScaleButtons>
              <SpectrumSvg viewBox={`0 0 ${width} ${SPECTRUM_H}`} preserveAspectRatio="none">
                <line
                  x1={padLeft}
                  y1={specBottom}
                  x2={width - padRight}
                  y2={specBottom}
                  stroke="rgba(128,128,128,0.3)"
                  strokeWidth={1}
                />
                {specTicks.map((tick) => (
                  <g key={tick.label + tick.x}>
                    <line
                      x1={tick.x}
                      y1={specTop}
                      x2={tick.x}
                      y2={specBottom}
                      stroke="rgba(128,128,128,0.12)"
                      strokeWidth={1}
                    />
                    <text
                      x={tick.x}
                      y={SPECTRUM_H - 8}
                      textAnchor="middle"
                      fontSize={9}
                      fill="currentColor"
                    >
                      {tick.label}
                    </text>
                  </g>
                ))}
                {spectrum.points ? (
                  <polyline
                    points={spectrum.points}
                    fill="none"
                    stroke="#00e5ff"
                    strokeWidth={1}
                  />
                ) : null}
              </SpectrumSvg>
            </SpectrumArea>
          </CurveScroll>
        )}

        {active.kind === 'wave' && (
          <BottomBar>
            <ActionButton type="button" onClick={undo} disabled={historyDepth === 0}>
              {t('user.undo', 'Undo')}
            </ActionButton>

            <ActionButton type="button" onClick={clearAll}>
              {t('user.clear', 'Clear')}
            </ActionButton>

            <BarGap />

            <ActionButton type="button" onClick={applyNormalize} disabled={n === 0}>
              {t('user.normalize', 'Normalize')}
            </ActionButton>

            <div ref={menuWrapRef} style={{ display: 'contents' }}>
            <MenuWrap onPointerLeave={() => setOpenMenu(null)}>
              <ActionButton
                type="button"
                onClick={() => setOpenMenu(openMenu === 'smooth' ? null : 'smooth')}
              >
                {t('user.soften', 'Soften')}
              </ActionButton>
              {openMenu === 'smooth' && (
                <Menu>
                  <MenuItem type="button" onClick={() => applySoften('gentle')}>
                    {t('user.softenGentle', 'Gentle')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applySoften('warm')}>
                    {t('user.softenWarm', 'Warm')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applySoften('dark')}>
                    {t('user.softenDark', 'Dark')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applySoften('extra')}>
                    {t('user.softenExtra', 'Extra')}
                  </MenuItem>
                </Menu>
              )}
            </MenuWrap>

            <MenuWrap onPointerLeave={() => setOpenMenu(null)}>
              <ActionButton
                type="button"
                onClick={() => setOpenMenu(openMenu === 'loop' ? null : 'loop')}
              >
                {t('user.loop', 'Loop')}
              </ActionButton>
              {openMenu === 'loop' && (
                <Menu>
                  <MenuItem type="button" onClick={() => applyLoop('light')}>
                    {t('user.loopLight', 'Loop Light')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applyLoop('medium')}>
                    {t('user.loopMedium', 'Loop Medium')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applyLoop('strong')}>
                    {t('user.loopStrong', 'Loop Strong')}
                  </MenuItem>
                </Menu>
              )}
            </MenuWrap>

            <MenuWrap onPointerLeave={() => setOpenMenu(null)}>
              <ActionButton
                type="button"
                onClick={() => setOpenMenu(openMenu === 'tilt' ? null : 'tilt')}
              >
                {t('user.tilt', 'Tilt')}
              </ActionButton>
              {openMenu === 'tilt' && (
                <Menu>
                  <MenuItem type="button" onClick={() => applyTilt('gentle')}>
                    {t('user.tiltGentle', 'Tilt -3 dB/oct')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applyTilt('medium')}>
                    {t('user.tiltMedium', 'Tilt -6 dB/oct')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applyTilt('strong')}>
                    {t('user.tiltStrong', 'Tilt -12 dB/oct')}
                  </MenuItem>
                </Menu>
              )}
            </MenuWrap>
            </div>
          </BottomBar>
        )}

        {active.kind === 'env' && (
          <BottomBar>
            <ActionButton type="button" onClick={undo} disabled={historyDepth === 0}>
              {t('user.undo', 'Undo')}
            </ActionButton>

            <ActionButton
              type="button"
              onClick={() => applyEnvTransform((s) => linearRamp(s.length))}
            >
              {t('user.clear', 'Clear')}
            </ActionButton>

            <div ref={menuWrapRef} style={{ display: 'contents' }}>
            <MenuWrap onPointerLeave={() => setOpenMenu(null)}>
              <ActionButton
                type="button"
                onClick={() => setOpenMenu(openMenu === 'smooth' ? null : 'smooth')}
              >
                {t('user.smooth', 'Smooth')}
              </ActionButton>
              {openMenu === 'smooth' && (
                <Menu>
                  <MenuItem type="button" onClick={() => applyEnvTransform((s) => gaussianSmooth(s, 1))}>
                    {t('user.smoothLight', 'Light')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applyEnvTransform((s) => gaussianSmooth(s, 2))}>
                    {t('user.smoothMedium', 'Medium')}
                  </MenuItem>
                  <MenuItem type="button" onClick={() => applyEnvTransform((s) => gaussianSmooth(s, 3))}>
                    {t('user.smoothStrong', 'Strong')}
                  </MenuItem>
                </Menu>
              )}
            </MenuWrap>
            </div>

            <ActionButton type="button" onClick={() => applyEnvTransform(anchorEnds)}>
              {t('user.anchor', 'Anchor')}
            </ActionButton>
          </BottomBar>
        )}
      </Panel>

      {message && <Popup $ok={message.ok}>{message.text}</Popup>}
    </Container>
  );
}

export default UserCurves;
