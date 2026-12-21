/** A tiny async queue so UI components can consume streamed chunks as they
 *  arrive (AsyncIterable<string>), while the app keeps the full text too. */
export class StreamQueue implements AsyncIterable<string> {
  private buffer: string[] = [];
  private resolvers: Array<(value: IteratorResult<string>) => void> = [];
  private closed = false;

  push(chunk: string): void {
    if (!chunk || this.closed) return;
    const resolve = this.resolvers.shift();
    if (resolve) resolve({ value: chunk, done: false });
    else this.buffer.push(chunk);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const resolve of this.resolvers.splice(0)) resolve({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): AsyncIterator<string> {
    return {
      next: () => {
        const buffered = this.buffer.shift();
        if (buffered !== undefined) return Promise.resolve({ value: buffered, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.resolvers.push(resolve));
      },
    };
  }
}
