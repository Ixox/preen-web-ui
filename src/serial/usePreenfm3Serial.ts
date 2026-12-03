import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getPreenfm3Serial,
  isSerialSupported,
  type ConnLevel,
  type LogEntry,
  type ScreenshotData,
} from './Preenfm3Serial';
import type { KV, MeterReading, PresetEntry, UserTableDump } from './preenfm3Parse';

export interface Preenfm3SerialState {
  connected: boolean;
  busy: boolean;
  serialAvailable: boolean;
  connectionLabel: string;
  connectionLevel: ConnLevel;
  log: LogEntry[];
  status: KV[];
  stats: KV[];
  presets: PresetEntry[];
  screenshot: ScreenshotData | null;
  meters: MeterReading[];
}

const MAX_LOG = 2000;

export interface UsePreenfm3Serial {
  state: Preenfm3SerialState;
  autoStatus: boolean;
  autoInterval: number;
  setAutoStatus: (value: boolean) => void;
  setAutoInterval: (value: number) => void;
  connect: (filtered: boolean) => Promise<void>;
  disconnect: () => Promise<void>;
  runTextCommand: (cmd: string, quiet?: boolean) => Promise<void>;
  loadPresets: (cmd?: string) => Promise<void>;
  takeScreenshot: (compressed?: boolean) => Promise<void>;
  clearLog: () => void;
  pollMeters: () => Promise<void>;
  dumpUserTable: (target: number) => Promise<UserTableDump>;
  pushUserTable: (target: number, name: string, samples: number[]) => Promise<void>;
  persistUserTable: (target: number) => Promise<void>;
}

export function usePreenfm3Serial(): UsePreenfm3Serial {
  const clientRef = useRef(getPreenfm3Serial());
  const client = clientRef.current;

  const serialAvailable = isSerialSupported();

  const [snapshot] = useState(() => client.getSnapshot());
  const [connected, setConnected] = useState(snapshot.connected);
  const [busy, setBusy] = useState(snapshot.busy);
  const [connectionLabel, setConnectionLabel] = useState(snapshot.connectionLabel);
  const [connectionLevel, setConnectionLevel] = useState<ConnLevel>(snapshot.connectionLevel);
  const [log, setLog] = useState<LogEntry[]>(snapshot.log);
  const [status, setStatus] = useState<KV[]>(snapshot.status);
  const [stats, setStats] = useState<KV[]>(snapshot.stats);
  const [presets, setPresets] = useState<PresetEntry[]>(snapshot.presets);
  const [screenshot, setScreenshot] = useState<ScreenshotData | null>(snapshot.screenshot);
  const [meters, setMeters] = useState<MeterReading[]>(snapshot.meters);

  const [autoStatus, setAutoStatus] = useState(false);
  const [autoInterval, setAutoInterval] = useState(2000);
  const autoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const offLog = client.on('log', (entry) => {
      setLog((prev) => {
        const next = [...prev, entry];
        return next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
      });
    });
    const offConn = client.on('connection', ({ label, level }) => {
      setConnectionLabel(label);
      setConnectionLevel(level);
      setConnected(client.isConnected);
    });
    const offBusy = client.on('busy', setBusy);
    const offStatus = client.on('status', setStatus);
    const offStats = client.on('stats', setStats);
    const offPresets = client.on('presets', setPresets);
    const offShot = client.on('screenshot', setScreenshot);
    const offMeters = client.on('meters', setMeters);
    return () => {
      offLog();
      offConn();
      offBusy();
      offStatus();
      offStats();
      offPresets();
      offShot();
      offMeters();
    };
  }, [client]);

  // Auto status polling
  useEffect(() => {
    if (autoTimerRef.current !== null) {
      clearInterval(autoTimerRef.current);
      autoTimerRef.current = null;
    }
    if (!autoStatus || !connected) return;
    autoTimerRef.current = setInterval(() => {
      void client.runTextCommand('status', true);
    }, autoInterval || 2000);
    return () => {
      if (autoTimerRef.current !== null) {
        clearInterval(autoTimerRef.current);
        autoTimerRef.current = null;
      }
    };
  }, [autoStatus, autoInterval, connected, client]);

  const connect = useCallback(
    async (filtered: boolean) => {
      await client.connect(filtered);
      setConnected(client.isConnected);
    },
    [client],
  );

  const disconnect = useCallback(async () => {
    await client.disconnect();
    setConnected(false);
  }, [client]);

  const runTextCommand = useCallback(
    async (cmd: string, quiet?: boolean) => {
      await client.runTextCommand(cmd, quiet);
    },
    [client],
  );

  const loadPresets = useCallback(
    async (cmd?: string) => {
      await client.loadPresets(cmd);
    },
    [client],
  );

  const takeScreenshot = useCallback(
    async (compressed?: boolean) => {
      await client.takeScreenshot(compressed);
    },
    [client],
  );

  const clearLog = useCallback(() => {
    client.clearLog();
    setLog([]);
  }, [client]);

  const pollMeters = useCallback(async () => {
    await client.pollMeters();
  }, [client]);

  const dumpUserTable = useCallback(
    async (target: number) => client.dumpUserTable(target),
    [client],
  );

  const pushUserTable = useCallback(
    async (target: number, name: string, samples: number[]) =>
      client.pushUserTable(target, name, samples),
    [client],
  );

  const persistUserTable = useCallback(
    async (target: number) => client.persistUserTable(target),
    [client],
  );

  return {
    state: {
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
    },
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
    dumpUserTable,
    pushUserTable,
    persistUserTable,
  };
}
