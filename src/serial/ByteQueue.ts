const decoder = new TextDecoder('utf-8');

type Waiter = () => void;

/**
 * Growable byte ring buffer with line- and length-based readers.
 * Ported from the standalone preenfm3 console.
 */
export class ByteQueue {
  private buf = new Uint8Array(8192);
  private r = 0;
  private w = 0;
  private waiters: Waiter[] = [];
  private closed = false;

  get length(): number {
    return this.w - this.r;
  }

  close(): void {
    this.closed = true;
    this.wake();
  }

  push(chunk: Uint8Array | null | undefined): void {
    if (this.closed || !chunk || chunk.length === 0) return;
    this.ensure(chunk.length);
    this.buf.set(chunk, this.w);
    this.w += chunk.length;
    this.wake();
  }

  private ensure(n: number): void {
    if (this.w + n <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < this.w + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(this.r, this.w));
    this.w -= this.r;
    this.r = 0;
    this.buf = next;
  }

  private wake(): void {
    const waiters = this.waiters;
    this.waiters = [];
    for (const wake of waiters) wake();
  }

  private wait(timeoutMs: number): Promise<void> {
    if (this.closed) return Promise.reject(new Error('closed'));
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error('timeout'));
      }, timeoutMs);
      this.waiters.push(() => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      });
    });
  }

  private compact(): void {
    if (this.r === 0) return;
    if (this.r === this.w) {
      this.r = 0;
      this.w = 0;
      return;
    }
    if (this.r > 4096 && this.r * 2 > this.w) {
      this.buf.copyWithin(0, this.r, this.w);
      this.w -= this.r;
      this.r = 0;
    }
  }

  async readLine(timeoutMs: number): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.closed) throw new Error('closed');
      for (let i = this.r; i < this.w; i++) {
        if (this.buf[i] === 0x0a) {
          let end = i;
          if (end > this.r && this.buf[end - 1] === 0x0d) end -= 1;
          const line = decoder.decode(this.buf.subarray(this.r, end));
          this.r = i + 1;
          this.compact();
          return line;
        }
      }
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error('timeout');
      await this.wait(remain);
    }
  }

  async readExactly(n: number, timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.length < n) {
      if (this.closed) throw new Error('closed');
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error('timeout');
      await this.wait(remain);
    }
    const out = this.buf.slice(this.r, this.r + n);
    this.r += n;
    this.compact();
    return out;
  }

  /** Return whatever is buffered (at least 1 byte), or reject on timeout. */
  async readAvailable(timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.length === 0) {
      if (this.closed) throw new Error('closed');
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error('timeout');
      await this.wait(remain);
    }
    const out = this.buf.slice(this.r, this.w);
    this.r = this.w;
    this.compact();
    return out;
  }

  /** Discard every buffered byte. */
  clear(): void {
    this.r = 0;
    this.w = 0;
  }
}
