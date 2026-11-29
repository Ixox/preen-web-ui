import type { BaseSynthClient } from './SynthClient';

let activeClient: BaseSynthClient | null = null;

export function registerSynthClient(client: BaseSynthClient): void {
  activeClient = client;
}

export function getSynthClient(): BaseSynthClient {
  if (!activeClient) {
    throw new Error('No synth client registered');
  }
  return activeClient;
}

export function resetSynthClient(): void {
  activeClient = null;
}
