// Process-wide serialization of "recheck + execute" for writes, and reservation of
// alternative names (design §6.2.2 step 6, §6.2.9).

import { ToolError } from "../client/errors.js";

export class WriteLock {
  private tail: Promise<void> = Promise.resolve();
  private readonly reserved = new Set<string>();

  /**
   * Run fn while holding the lock. If the signal aborts while waiting, fn is not run.
   * Note: fn must not wait for user confirmation (design §6.2.2).
   */
  async run<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const mine = new Promise<void>((resolve) => {
      release = resolve;
    });
    const previous = this.tail;
    this.tail = previous.then(() => mine);
    try {
      await previous;
      if (signal?.aborted) {
        throw new ToolError("cancelled", "The request was cancelled before anything was sent.");
      }
      return await fn();
    } finally {
      release();
    }
  }

  /** Wait for the running and queued writes, at most `timeoutMs` (used at shutdown). */
  async drain(timeoutMs: number): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    const done = this.tail.then(() => true);
    try {
      return await Promise.race([done, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  isReserved(source: string, path: string): boolean {
    return this.reserved.has(key(source, path));
  }

  reserve(source: string, path: string): () => void {
    const k = key(source, path);
    this.reserved.add(k);
    return () => this.reserved.delete(k);
  }
}

function key(source: string, path: string): string {
  return JSON.stringify([source, path.normalize("NFC").toLowerCase()]);
}
