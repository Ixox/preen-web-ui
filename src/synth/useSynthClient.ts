import { createContext, useContext } from 'react';
import type { BaseSynthClient } from './SynthClient';

export const SynthClientContext = createContext<BaseSynthClient | null>(null);

export function useSynthClient(): BaseSynthClient {
  const client = useContext(SynthClientContext);
  if (!client) {
    throw new Error('SynthClient provider is missing');
  }
  return client;
}
