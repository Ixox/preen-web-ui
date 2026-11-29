import type { EncodedMessage } from './types';

export interface SchedulerOptions {
  gapMs?: number;
  flushIntervalMs?: number;
}

type SendFn = (message: EncodedMessage) => void;

export class MessageScheduler {
  private queue: EncodedMessage[] = [];
  private pending = new Map<string, EncodedMessage>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private draining = false;
  private drainResolvers: Array<() => void> = [];
  private readonly send: SendFn;
  private readonly gapMs: number;
  private readonly flushIntervalMs: number;

  constructor(send: SendFn, options: SchedulerOptions = {}) {
    this.send = send;
    this.gapMs = options.gapMs ?? 10;
    this.flushIntervalMs = options.flushIntervalMs ?? 50;
  }

  enqueue(message: EncodedMessage): void {
    if (message.immediate) {
      this.send(message);
      return;
    }

    if (message.dedupeKey) {
      const existing = this.pending.get(message.dedupeKey);
      if (existing) {
        this.queue = this.queue.filter((item) => item !== existing);
      }
      this.pending.set(message.dedupeKey, message);
    }

    this.queue.push(message);
    this.scheduleFlush();
  }

  clear(): void {
    this.queue = [];
    this.pending.clear();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.resolveDrain();
  }

  drain(): Promise<void> {
    if (this.queue.length === 0 && !this.timer) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.drainResolvers.push(resolve);
    });
  }

  private scheduleFlush(): void {
    if (this.timer || this.draining) return;
    this.timer = setTimeout(() => this.process(), this.flushIntervalMs);
  }

  private process(): void {
    this.timer = null;
    const message = this.queue.shift();

    if (!message) {
      this.resolveDrain();
      return;
    }

    if (message.dedupeKey && this.pending.get(message.dedupeKey) === message) {
      this.pending.delete(message.dedupeKey);
    }

    this.draining = true;
    try {
      this.send(message);
    } finally {
      this.draining = false;
    }

    if (this.queue.length > 0) {
      this.timer = setTimeout(() => this.process(), message.gapMs ?? this.gapMs);
    } else {
      this.resolveDrain();
    }
  }

  private resolveDrain(): void {
    const resolvers = this.drainResolvers.splice(0);
    for (const resolve of resolvers) {
      resolve();
    }
  }
}
