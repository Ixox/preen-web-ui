import type { EncodedMessage } from '../synth/types';

/**
 * Reference transport for a proprietary protocol over USB (WebSerial).
 *
 * Stub only: it documents the shape a non-WebMIDI transport must expose so a
 * `BaseSynthClient` can be built on top of it. `write` is the only primitive the
 * scheduler needs; incoming bytes are pushed to `onData` subscribers.
 */
export interface WebSerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

export class WebSerialTransport {
  private writer: { write(data: Uint8Array): Promise<void> } | null = null;
  private dataListeners = new Set<(data: Uint8Array) => void>();

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  async open(port: unknown): Promise<void> {
    if (!WebSerialTransport.isSupported()) {
      throw new Error('WebSerial is not supported in this browser');
    }
    void port;
    // TODO: port.open({ baudRate: 115200 }) and attach a reader loop that
    // forwards chunks to this.emitData().
  }

  async write(message: EncodedMessage): Promise<void> {
    if (!this.writer) {
      throw new Error('WebSerialTransport: port is not open');
    }
    await this.writer.write(message.bytes);
  }

  onData(listener: (data: Uint8Array) => void): () => void {
    this.dataListeners.add(listener);
    return () => this.dataListeners.delete(listener);
  }

  async close(): Promise<void> {
    this.writer = null;
    this.dataListeners.clear();
  }

  /** Forward a chunk received from the port to data listeners. */
  emitData(data: Uint8Array): void {
    for (const listener of this.dataListeners) listener(data);
  }
}
