import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { MessageScheduler } from '../scheduler';
import type { EncodedMessage } from '../types';

function msg(dedupeKey?: string): EncodedMessage {
  return { bytes: new Uint8Array([1]), dedupeKey };
}

describe('MessageScheduler', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('sends immediate messages synchronously', () => {
    const sent: EncodedMessage[] = [];
    const scheduler = new MessageScheduler((m) => sent.push(m));
    scheduler.enqueue({ bytes: new Uint8Array([9]), immediate: true });
    expect(sent).toHaveLength(1);
  });

  it('coalesces messages sharing a dedupe key (last value wins)', async () => {
    const sent: EncodedMessage[] = [];
    const scheduler = new MessageScheduler((m) => sent.push(m), { flushIntervalMs: 5, gapMs: 1 });

    const first = msg('op1');
    const second = msg('op1');
    scheduler.enqueue(first);
    scheduler.enqueue(second);

    await vi.advanceTimersByTimeAsync(10);
    expect(sent).toEqual([second]);
  });

  it('drains the queue and resolves', async () => {
    const sent: EncodedMessage[] = [];
    const scheduler = new MessageScheduler((m) => sent.push(m), { flushIntervalMs: 5, gapMs: 1 });

    scheduler.enqueue(msg());
    scheduler.enqueue(msg());
    const drained = scheduler.drain();
    await vi.advanceTimersByTimeAsync(20);
    await drained;
    expect(sent).toHaveLength(2);
  });

  it('clear empties the queue and resolves pending drains', async () => {
    const sent: EncodedMessage[] = [];
    const scheduler = new MessageScheduler((m) => sent.push(m), { flushIntervalMs: 1000 });

    scheduler.enqueue(msg());
    const drained = scheduler.drain();
    scheduler.clear();
    await drained;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent).toHaveLength(0);
  });
});
