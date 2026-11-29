import { useEffect } from 'react';
import type { IncomingEvent } from './events';
import { useSynthClient } from './useSynthClient';

export function useSynthEvents(listener: (event: IncomingEvent) => void): void {
  const client = useSynthClient();
  useEffect(() => client.onEvent(listener), [client, listener]);
}
