import { memo, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { usePreenfm3Serial } from '../../serial/usePreenfm3Serial';
import type { LogEntry } from '../../serial/Preenfm3Serial';
import type { KV } from '../../serial/preenfm3Parse';
import { useSynthStore } from '../../stores/synthStore';
import { useUIStore } from '../../stores/uiStore';
import { FlashFirmwareModal } from './FlashFirmwareModal';
import { FirmwareDumpModal } from './FirmwareDumpModal';
import { SDBenchmarkModal } from './SDBenchmarkModal';

const SHOT_W = 240;
const SHOT_H = 320;

/** How many command lines the console input remembers. */
const COMMAND_HISTORY_MAX = 50;

const Page = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px;
  color: ${(p) => p.theme.colors.text};
  font-family: var(--app-font-family);
`;

const Presets = styled.div`
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: 10px;

  @media (max-width: 760px) {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
`;

const PresetCard = styled.button<{ $active: boolean }>`
  position: relative;
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => (p.$active ? p.theme.colors.primary : p.theme.colors.border)};
  border-radius: 8px;
  padding: 10px 16px 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  height: auto;
  text-align: left;
  cursor: pointer;
  color: inherit;
  font: inherit;
  overflow: hidden;
  transition: border-color 0.15s, background 0.15s;

  &:hover {
    border-color: ${(p) => p.theme.colors.primary};
  }

  ${(p) => p.$active && `box-shadow: 0 0 0 1px ${p.theme.colors.primary} inset;`}
`;

const MeterTrack = styled.div`
  position: absolute;
  top: 6px;
  bottom: 6px;
  right: 5px;
  width: 10px;
  border-radius: 3px;
  background: rgba(0, 0, 0, 0.35);
  overflow: hidden;
  display: flex;
  align-items: flex-end;
  pointer-events: none;
`;

const MeterFill = styled.div<{ $pct: number }>`
  width: 100%;
  height: ${(p) => p.$pct}%;
  border-radius: 3px;
  background: linear-gradient(
    to top,
    #3ad16b 0%,
    #3ad16b 55%,
    #f0c64a 78%,
    #ff5a5a 100%
  );
  transition: height 0.12s linear;
`;

const PresetNum = styled.span`
  display: block;
  font-size: 28px;
  font-weight: 700;
  line-height: 1;
  color: ${(p) => p.theme.colors.primary};
`;

const PresetName = styled.span`
  display: block;
  font-size: 13px;
  color: ${(p) => p.theme.colors.text};
  overflow-wrap: anywhere;
`;

const PresetField = styled.span`
  display: block;
  font-size: 11px;
  color: ${(p) => p.theme.colors.textMuted};
  text-transform: uppercase;
  letter-spacing: 0.06em;
`;

const Header = styled.header`
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-bottom: 12px;

  h1 {
    margin: 0 0 4px;
    font-size: 20px;
    font-weight: 600;
    color: ${(p) => p.theme.colors.text};
  }
`;

const ConnLabel = styled.div<{ $level: 'muted' | 'ok' | 'err' }>`
  color: ${(p) =>
    p.$level === 'ok'
      ? '#7ddc8b'
      : p.$level === 'err'
        ? '#ff7f7f'
        : p.theme.colors.textMuted};
`;

const Hint = styled.div`
  color: ${(p) => p.theme.colors.textMuted};
  font-size: 12px;
`;

const Bar = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
`;

const Button = styled.button`
  font: inherit;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.button};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 7px 10px;
  cursor: pointer;

  &:hover:not(:disabled) {
    background: ${(p) => p.theme.colors.buttonHover};
    border-color: ${(p) => p.theme.colors.borderHover};
  }

  &:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
`;

const AutoLabel = styled.label`
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: ${(p) => p.theme.colors.textMuted};
  cursor: pointer;
  user-select: none;
`;

const Main = styled.main`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 280px);
  gap: 18px;
  align-items: start;

  @media (max-width: 760px) {
    grid-template-columns: 1fr;
  }
`;

const SideColumn = styled.div`
  display: flex;
  flex-direction: column;
  gap: 18px;
  min-width: 0;
`;

const Panel = styled.section`
  background: ${(p) => p.theme.colors.panel};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 8px;
  padding: 12px;
`;

const PanelTitle = styled.h2`
  margin: 18px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: ${(p) => p.theme.colors.textMuted};
  text-transform: uppercase;
  letter-spacing: 0.08em;

  &:first-child {
    margin-top: 0;
  }
`;

const LogBox = styled.div`
  margin: 12px 0 0;
  min-height: 360px;
  height: calc(34vh + 200px);
  display: flex;
  flex-direction: column;
  background: #000;
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  font-family: var(--app-font-digit);
  font-size: 11.5px;
  line-height: 1.45;
  cursor: text;

  @media (max-width: 760px) {
    min-height: 320px;
    height: calc(28vh + 200px);
  }
`;

/** Scrollable log lines plus the inline prompt. */
const LogScroll = styled.div`
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 10px 10px 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

/** Prompt line, inline with the log: `pfm3>` plus an invisible input. */
const PromptRow = styled.div`
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding-bottom: 10px;
`;

const PromptLabel = styled.span`
  color: #7ddc8b;
  white-space: nowrap;
`;

const PromptInput = styled.input`
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  padding: 0;
  font: inherit;
  color: #d7e0ea;
  caret-color: #d7e0ea;
  background: transparent;
  border: none;
  outline: none;

  &::placeholder {
    color: #5a6572;
  }

  &:disabled {
    cursor: not-allowed;
  }
`;

/** Log colours. The log has a black background in both themes. */
const LOG_GREEN = '#7ddc8b';
const LOG_YELLOW = '#f0c66a';
const LOG_RED = '#ff7f7f';
const LOG_DEBUG = '#8a97a8';
const LOG_TEXT = '#d7e0ea';
const LOG_LIGHT_BLUE = '#90cdf4';
const LOG_BLUE = '#4299e1';
const LOG_CYAN = '#4fd1c5';

/**
 * Colour a log line: commands are green, directory listings get their own
 * blues/cyan, everything else follows its level.
 */
function logLineColor(text: string, level: LogEntry['level']): string {
  if (text.startsWith('pfm3 > ') || text.startsWith('> ')) return LOG_GREEN;
  // Directory listings are logged without the `< ` prefix.
  if (text.startsWith('dir ')) return LOG_CYAN;
  if (text.startsWith('d ')) return LOG_BLUE;
  if (text.startsWith('f ')) return LOG_LIGHT_BLUE;
  if (level === 'ok') return LOG_GREEN;
  if (level === 'warn') return LOG_YELLOW;
  if (level === 'err') return LOG_RED;
  if (level === 'debug') return LOG_DEBUG;
  return LOG_TEXT;
}

const LogLine = styled.span<{ $color: string }>`
  display: block;
  color: ${(p) => p.$color};
`;

const StatusCols = styled.div`
  display: flex;
  flex-direction: column;
  gap: 18px;
  align-items: stretch;
`;

const KVGrid = styled.div`
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr);
  gap: 4px 14px;
`;

const KVKey = styled.div`
  color: ${(p) => p.theme.colors.primary};
`;

const KVValue = styled.div`
  color: ${(p) => p.theme.colors.text};
  overflow-wrap: anywhere;
`;

const Muted = styled.div`
  color: ${(p) => p.theme.colors.textMuted};
`;

const Canvas = styled.canvas`
  display: block;
  width: 240px;
  max-width: 100%;
  height: auto;
  image-rendering: pixelated;
  background: #000;
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 4px;
  margin-top: 10px;
`;

const DownloadRow = styled.div`
  margin-top: 10px;
`;

function KVList({ lines }: { lines: KV[] }) {
  if (!lines.length) return <Muted>No data</Muted>;
  return (
    <KVGrid>
      {lines.map(([k, v], i) => (
        <FragmentRow key={`${k}-${i}`} k={k} v={v} />
      ))}
    </KVGrid>
  );
}

function FragmentRow({ k, v }: { k: string; v: string }) {
  return (
    <>
      <KVKey>{k}</KVKey>
      <KVValue>{v}</KVValue>
    </>
  );
}

// Memoized so the 4 Hz meter poll (which re-renders the parent) does not
// re-diff the log/status/stats subtrees unless their data actually changes.
// Memoized so the 4 Hz meter poll (which re-renders the parent) does not
// re-diff the log lines unless their data actually changes. The prompt is
// rendered by the parent, inside the same scroll container.
const ConsoleLog = memo(function ConsoleLog({ log }: { log: LogEntry[] }) {
  return (
    <>
      {log.map((entry, i) => (
        <LogLine key={i} $color={logLineColor(entry.text, entry.level)}>
          {entry.text}
        </LogLine>
      ))}
    </>
  );
});

const StatusStats = memo(function StatusStats({
  status,
  stats,
}: {
  status: KV[];
  stats: KV[];
}) {
  return (
    <StatusCols>
      <div>
        <PanelTitle>Status</PanelTitle>
        <KVList lines={status} />
      </div>
      <div>
        <PanelTitle>Stats</PanelTitle>
        <KVList lines={stats} />
      </div>
    </StatusCols>
  );
});

export function Preenfm3Console() {
  const selectedTimbre = useSynthStore((s) => s.selectedTimbre);
  const setSelectedTimbre = useSynthStore((s) => s.setSelectedTimbre);
  const pullMeters = useUIStore((s) => s.liveMetersEnabled);
  const setPullMeters = useUIStore((s) => s.setLiveMetersEnabled);
  const {
    state,
    connect,
    disconnect,
    runTextCommand,
    loadPresets,
    takeScreenshot,
    clearLog,
    setLogAll,
    pollMeters,
    clearMeters,
    dumpTarget,
  } = usePreenfm3Serial();

  const [cmd, setCmd] = useState('');
  // Command history: newest last, capped at 50 entries.
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef(-1); // -1 = editing a fresh line
  const historyDraftRef = useRef('');
  const [flashOpen, setFlashOpen] = useState(false);
  const [dumpOpen, setDumpOpen] = useState(false);
  const [sdBenchOpen, setSdBenchOpen] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const refocusRef = useRef(false);
  const logScrollRef = useRef<HTMLDivElement | null>(null);

  const {
    connected,
    busy,
    serialAvailable,
    connectionLabel,
    connectionLevel,
    log,
    status,
    stats,
    presets,
    screenshot,
    meters,
  } = state;

  // Poll `dump 13` every 250 ms while enabled, mounted and connected.
  // Self-scheduled so a slow reply never piles up requests.
  useEffect(() => {
    if (!connected || !pullMeters) {
      clearMeters();
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const loop = async () => {
      if (cancelled) return;
      await pollMeters();
      if (!cancelled) timer = setTimeout(loop, 250);
    };
    void loop();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [connected, pullMeters, pollMeters, clearMeters]);

  const dbByNum = new Map<number, number>();
  if (connected) {
    for (const m of meters) dbByNum.set(m.num, m.db);
  }

  // Draw screenshot into canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !screenshot) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(screenshot.width, screenshot.height);
    image.data.set(screenshot.rgba);
    ctx.putImageData(image, 0, 0);
  }, [screenshot]);

  const disabled = !connected || busy;

  // The input is disabled while a command runs, which drops the focus; restore
  // it when the console is idle again so the next line can be typed directly.
  useEffect(() => {
    if (!disabled && refocusRef.current) {
      refocusRef.current = false;
      inputRef.current?.focus();
    }
  }, [disabled]);

  // Keep the newest line and the prompt in view.
  useEffect(() => {
    const el = logScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);

  // Clicking anywhere in the log focuses the prompt, unless the user is
  // selecting text to copy.
  const handleLogMouseDown = (e: React.MouseEvent) => {
    if (e.target === inputRef.current) return;
    if (window.getSelection()?.toString()) return;
    e.preventDefault();
    inputRef.current?.focus();
  };

  const submit = () => {
    const value = cmd.trim();
    if (!value) return;
    // Remember the line (skip a repeat of the previous one), newest last.
    const history = historyRef.current;
    if (history[history.length - 1] !== value) {
      history.push(value);
      if (history.length > COMMAND_HISTORY_MAX) history.shift();
    }
    historyIndexRef.current = -1;
    historyDraftRef.current = '';
    setCmd('');
    // Keep the caret in the command line across the busy round-trip.
    refocusRef.current = true;
    inputRef.current?.focus();
    const lower = value.toLowerCase();
    const dumpMatch = /^(?:dump|d)\s+(\d+)$/.exec(lower);
    if (lower === 'pc' || lower === 'compressed' || lower === 'c') {
      void takeScreenshot(true);
    } else if (lower === 'ps' || lower === 'shot' || lower === 'p') {
      void takeScreenshot(false);
    } else if (lower === 'dump 10' || lower === 'd 10') {
      // Preset-name list has a dedicated parsed view.
      void loadPresets(value, true);
    } else if (dumpMatch) {
      // Route through the binary decoders so the body is consumed and shown as
      // "<N bytes of binary>" instead of being read as text.
      void dumpTarget(Number(dumpMatch[1])).catch(() => undefined);
    } else {
      void runTextCommand(value, false);
    }
  };

  const downloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'preenfm3.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  };

  const displayPresets = connected && presets.length
    ? presets
    : Array.from({ length: 6 }, (_, i) => ({ num: String(i + 1), field: '', name: '' }));

  return (
    <Page>
      <Presets>
        {displayPresets.map((preset) => {
          const num = Number(preset.num);
          // No reading for this instrument means -60 dB (empty).
          const db = dbByNum.get(num) ?? -60;
          // No connection → empty meter (track/border only).
          const pct = connected
            ? Math.max(0, Math.min(100, ((db + 60) / 60) * 100))
            : 0;
          return (
            <PresetCard
              key={preset.num}
              $active={num === selectedTimbre}
              onClick={() => setSelectedTimbre(num)}
            >
              <PresetNum>{preset.num}</PresetNum>
              {preset.name || preset.field ? (
                <PresetName>{preset.name || preset.field}</PresetName>
              ) : null}
              {preset.field ? <PresetField>{preset.field}</PresetField> : null}
              <MeterTrack>
                <MeterFill $pct={pct} />
              </MeterTrack>
            </PresetCard>
          );
        })}
      </Presets>

      <Bar className="Preenfm3Console__Bar">
        <Button onClick={() => void connect(true)} disabled={connected || !serialAvailable}>
          Connect
        </Button>
        <Button onClick={() => void connect(false)} disabled={connected || !serialAvailable}>
          Show all ports
        </Button>
        <Button onClick={() => void disconnect()} disabled={!connected}>
          Disconnect
        </Button>
        <AutoLabel>
          <input
            type="checkbox"
            checked={pullMeters}
            disabled={!connected}
            onChange={(e) => setPullMeters(e.target.checked)}
          />
          Live meters
        </AutoLabel>
      </Bar>

      <Main className="Preenfm3Console__Main">
        <Panel className="Preenfm3Console__Panel">
          <Header>
            <h1>preenfm3 console</h1>
            <ConnLabel $level={connectionLevel}>{connectionLabel}</ConnLabel>
            <Hint>
              Chromium desktop + Web Serial. Serve from http://localhost.
            </Hint>
          </Header>
          <Bar>
            <Button onClick={() => setFlashOpen(true)} disabled={disabled}>
              Firmware flash
            </Button>
            <Button onClick={() => setDumpOpen(true)} disabled={disabled}>
              Firmware dump
            </Button>
            <Button onClick={() => setSdBenchOpen(true)} disabled={disabled}>
              SD benchmark
            </Button>
            <AutoLabel style={{ marginLeft: 'auto' }}>
              <input
                type="checkbox"
                checked={state.logAll}
                onChange={(e) => setLogAll(e.target.checked)}
              />
              Log all
            </AutoLabel>
            <Button onClick={clearLog}>Clear</Button>
          </Bar>

          <LogBox onMouseDown={handleLogMouseDown}>
            <LogScroll ref={logScrollRef}>
              <ConsoleLog log={log} />
              <PromptRow>
                <PromptLabel>pfm3 &gt;</PromptLabel>
                <PromptInput
                  ref={inputRef}
                  value={cmd}
                  autoComplete="off"
                  spellCheck={false}
                  disabled={!connected}
                  onChange={(e) => {
                    setCmd(e.target.value);
                    // Typing leaves history browsing mode.
                    historyIndexRef.current = -1;
                    historyDraftRef.current = e.target.value;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      submit();
                      return;
                    }
                    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                      const history = historyRef.current;
                      if (history.length === 0) return;
                      e.preventDefault();
                      let index = historyIndexRef.current;
                      if (e.key === 'ArrowUp') {
                        if (index === -1) {
                          // Start browsing: keep the half-typed line for later.
                          historyDraftRef.current = cmd;
                          index = history.length - 1;
                        } else if (index > 0) {
                          index -= 1;
                        }
                      } else if (index === -1) {
                        return;
                      } else if (index < history.length - 1) {
                        index += 1;
                      } else {
                        // Past the newest entry: back to the draft line.
                        historyIndexRef.current = -1;
                        setCmd(historyDraftRef.current);
                        return;
                      }
                      historyIndexRef.current = index;
                      setCmd(history[index]);
                    }
                  }}
                />
              </PromptRow>
            </LogScroll>
          </LogBox>
        </Panel>

        <SideColumn>
          <Panel className="Preenfm3Console__Panel">
            <PanelTitle>Screenshot</PanelTitle>
            <Bar>
              <Button onClick={() => void takeScreenshot(true)} disabled={disabled}>
                Screenshot
              </Button>
            </Bar>
            <Canvas ref={canvasRef} width={SHOT_W} height={SHOT_H} />
            <DownloadRow>
              <Button onClick={downloadPng} disabled={!screenshot}>
                Download PNG
              </Button>
            </DownloadRow>
          </Panel>

          <Panel className="Preenfm3Console__Panel">
            <StatusStats status={status} stats={stats} />
          </Panel>
        </SideColumn>
      </Main>

      {flashOpen && <FlashFirmwareModal onClose={() => setFlashOpen(false)} />}
      {dumpOpen && <FirmwareDumpModal onClose={() => setDumpOpen(false)} />}
      {sdBenchOpen && <SDBenchmarkModal onClose={() => setSdBenchOpen(false)} />}
    </Page>
  );
}
