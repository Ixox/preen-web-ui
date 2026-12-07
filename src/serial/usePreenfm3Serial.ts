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
  logAll: boolean;
}

const MAX_LOG = 2000;

export interface UsePreenfm3Serial {
  state: Preenfm3SerialState;
  connect: (filtered: boolean) => Promise<void>;
  disconnect: () => Promise<void>;
  runTextCommand: (cmd: string, quiet?: boolean) => Promise<void>;
  loadPresets: (cmd?: string, echo?: boolean) => Promise<void>;
  takeScreenshot: (compressed?: boolean) => Promise<void>;
  clearLog: () => void;
  setLogAll: (value: boolean) => void;
  pollMeters: () => Promise<void>;
  clearMeters: () => void;
  dumpUserTable: (target: number) => Promise<UserTableDump>;
  dumpTarget: (target: number) => Promise<void>;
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
  const [logAll, setLogAllState] = useState(snapshot.logAll);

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
    const offLogAll = client.on('logAll', setLogAllState);
    return () => {
      offLog();
      offConn();
      offBusy();
      offStatus();
      offStats();
      offPresets();
      offShot();
      offMeters();
      offLogAll();
    };
  }, [client]);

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
    async (cmd?: string, echo?: boolean) => {
      await client.loadPresets(cmd, echo);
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

  const setLogAll = useCallback(
    (value: boolean) => {
      client.setLogAll(value);
      setLogAllState(value);
    },
    [client],
  );

  const pollMeters = useCallback(async () => {
    await client.pollMeters();
  }, [client]);

  const clearMeters = useCallback(() => {
    client.clearMeters();
  }, [client]);

  const dumpUserTable = useCallback(
    async (target: number) => client.dumpUserTable(target),
    [client],
  );

  const dumpTarget = useCallback(
    async (target: number) => client.dumpTarget(target),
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
      logAll,
    },
    connect,
    disconnect,
    runTextCommand,
    loadPresets,
    takeScreenshot,
    clearLog,
    setLogAll,
    pollMeters,
    clearMeters,
    dumpUserTable,
    dumpTarget,
    pushUserTable,
    persistUserTable,
  };
}
