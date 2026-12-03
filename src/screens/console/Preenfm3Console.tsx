import { memo, useEffect, useRef, useState } from 'react';
import styled from 'styled-components';
import { usePreenfm3Serial } from '../../serial/usePreenfm3Serial';
import type { LogEntry } from '../../serial/Preenfm3Serial';
import type { KV } from '../../serial/preenfm3Parse';
import { useSynthStore } from '../../stores/synthStore';

const SHOT_W = 240;
const SHOT_H = 320;

const Page = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 14px;
  color: ${(p) => p.theme.colors.text};
  font-family: var(--app-font-digit);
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
`;

const Select = styled.select`
  font: inherit;
  color: ${(p) => p.theme.colors.text};
  background: ${(p) => p.theme.colors.button};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  padding: 6px 8px;

  &:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }
`;

const Main = styled.main`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
  gap: 18px;
  align-items: start;

  @media (max-width: 760px) {
    grid-template-columns: 1fr;
  }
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

const CmdRow = styled.div`
  display: flex;
  gap: 8px;
  margin-top: 8px;

  input {
    flex: 1 1 180px;
    font: inherit;
    color: ${(p) => p.theme.colors.text};
    background: ${(p) => p.theme.colors.background};
    border: 1px solid ${(p) => p.theme.colors.border};
    border-radius: 6px;
    padding: 7px 10px;
    width: 100%;
  }
`;

const LogBox = styled.pre`
  margin: 0;
  padding: 10px;
  min-height: 160px;
  height: 34vh;
  overflow: auto;
  background: ${(p) => p.theme.colors.background};
  border: 1px solid ${(p) => p.theme.colors.border};
  border-radius: 6px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-family: var(--app-font-digit);
  font-size: 13px;

  @media (max-width: 760px) {
    height: 28vh;
  }
`;

const LogLine = styled.span<{ $level: LogEntry['level'] }>`
  display: block;
  color: ${(p) =>
    p.$level === 'ok'
      ? '#7ddc8b'
      : p.$level === 'warn'
        ? '#f0c66a'
        : p.$level === 'err'
          ? '#ff7f7f'
          : p.theme.colors.text};
`;

const StatusCols = styled.div`
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 18px;
  align-items: start;

  @media (max-width: 760px) {
    grid-template-columns: 1fr;
  }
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
const ConsoleLog = memo(function ConsoleLog({ log }: { log: LogEntry[] }) {
  const logRef = useRef<HTMLPreElement | null>(null);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);
  return (
    <LogBox ref={logRef}>
      {log.map((entry, i) => (
        <LogLine key={i} $level={entry.level}>
          {entry.text}
        </LogLine>
      ))}
    </LogBox>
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
  const {
    state,
    autoStatus,
    autoInterval,
    setAutoStatus,
    setAutoInterval,
    connect,
    disconnect,
    runTextCommand,
    loadPresets,
    takeScreenshot,
    clearLog,
    pollMeters,
  } = usePreenfm3Serial();

  const [cmd, setCmd] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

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

  // Poll `dump 13` every 250 ms while this page is mounted and connected.
  // Self-scheduled so a slow reply never piles up requests.
  useEffect(() => {
    if (!connected) return;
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
  }, [connected, pollMeters]);

  // Pull one screenshot when a connection is established, using the page's
  // existing screenshot feature. Waits for the connect-time command chain to
  // finish (busy=false) before firing, and only fires on the edge to connected.
  const prevConnectedRef = useRef(false);
  useEffect(() => {
    if (!connected) {
      prevConnectedRef.current = false;
      return;
    }
    if (prevConnectedRef.current) return;
    prevConnectedRef.current = true;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const attempt = (tries: number) => {
      if (cancelled) return;
      if (busy && tries > 0) {
        timer = setTimeout(() => attempt(tries - 1), 250);
        return;
      }
      void takeScreenshot(true);
    };
    attempt(40);
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [connected, busy, takeScreenshot]);

  const dbByNum = new Map<number, number>();
  for (const m of meters) dbByNum.set(m.num, m.db);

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

  const submit = () => {
    const value = cmd.trim();
    if (!value) return;
    setCmd('');
    const lower = value.toLowerCase();
    if (lower === 'pc' || lower === 'compressed' || lower === 'c') {
      void takeScreenshot(true);
    } else if (lower === 'ps' || lower === 'shot' || lower === 'p') {
      void takeScreenshot(false);
    } else if (lower === 'dump 10' || lower === 'd 10') {
      // Preset-name list has a dedicated parsed view.
      void loadPresets(value);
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

  const displayPresets = presets.length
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
            checked={autoStatus}
            disabled={!connected}
            onChange={(e) => setAutoStatus(e.target.checked)}
          />
          Auto status
        </AutoLabel>
        <Select
          value={autoInterval}
          disabled={!connected || !autoStatus}
          onChange={(e) => setAutoInterval(Number(e.target.value))}
        >
          <option value={2000}>2 s</option>
          <option value={5000}>5 s</option>
        </Select>
      </Bar>

      <Main className="Preenfm3Console__Main">
        <Panel className="Preenfm3Console__Panel">
          <Header>
            <h1>preenfm3 console</h1>
            <ConnLabel $level={connectionLevel}>{connectionLabel}</ConnLabel>
            <Hint>
              Chromium desktop + Web Serial. Serve from http://localhost; the preenfm3
              has no web server.
            </Hint>
          </Header>
          <Bar>
            <Button onClick={() => void runTextCommand('help', false)} disabled={disabled}>
              Help
            </Button>
            <Button onClick={() => void runTextCommand('status', false)} disabled={disabled}>
              Status
            </Button>
            <Button onClick={() => void runTextCommand('stats', false)} disabled={disabled}>
              Stats
            </Button>
            <Button style={{ marginLeft: 'auto' }} onClick={clearLog}>
              Clear
            </Button>
          </Bar>
          <CmdRow>
            <input
              value={cmd}
              placeholder="console command"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
              onChange={(e) => setCmd(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <Button onClick={submit} disabled={disabled}>
              Send
            </Button>
          </CmdRow>

          <PanelTitle>Log</PanelTitle>
          <ConsoleLog log={log} />

          <StatusStats status={status} stats={stats} />
        </Panel>

        <Panel>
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
      </Main>
    </Page>
  );
}
