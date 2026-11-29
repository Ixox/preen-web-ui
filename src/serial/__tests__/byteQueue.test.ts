import { describe, expect, it } from 'vitest';
import { ByteQueue } from '../ByteQueue';

const enc = (s: string) => new TextEncoder().encode(s);

describe('ByteQueue', () => {
  it('reads CRLF-terminated lines', async () => {
    const q = new ByteQueue();
    q.push(enc('hello\r\nworld\n'));
    expect(await q.readLine(100)).toBe('hello');
    expect(await q.readLine(100)).toBe('world');
  });

  it('assembles a line split across chunks', async () => {
    const q = new ByteQueue();
    q.push(enc('par'));
    const pending = q.readLine(100);
    q.push(enc('tial\r\n'));
    expect(await pending).toBe('partial');
  });

  it('reads an exact number of bytes', async () => {
    const q = new ByteQueue();
    q.push(new Uint8Array([1, 2, 3, 4, 5]));
    expect(Array.from(await q.readExactly(3, 100))).toEqual([1, 2, 3]);
    expect(Array.from(await q.readExactly(2, 100))).toEqual([4, 5]);
  });

  it('rejects with closed after close', async () => {
    const q = new ByteQueue();
    q.close();
    await expect(q.readLine(100)).rejects.toThrow('closed');
  });

  it('times out when no data arrives', async () => {
    const q = new ByteQueue();
    await expect(q.readLine(10)).rejects.toThrow('timeout');
  });

  it('keeps a partial line for the next read', async () => {
    const q = new ByteQueue();
    q.push(enc('abc'));
    await expect(q.readLine(10)).rejects.toThrow('timeout');
    q.push(enc('def\n'));
    expect(await q.readLine(100)).toBe('abcdef');
  });
});
