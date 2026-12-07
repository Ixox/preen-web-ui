import { useEffect, useState } from 'react';
import { getPreenfm3Serial } from './Preenfm3Serial';

/** Read-only view of the shared serial client's connection state. */
export function useSerialConnection(): boolean {
  const client = getPreenfm3Serial();
  const [connected, setConnected] = useState(() => client.isConnected);

  useEffect(() => {
    setConnected(client.isConnected);
    return client.on('connection', ({ level }) => setConnected(level === 'ok'));
  }, [client]);

  return connected;
}
