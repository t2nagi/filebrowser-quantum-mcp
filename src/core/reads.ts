// Records how much of each file version was read from the start (design §6.3 fb_read_file).
// fb_write_file uses it to warn before overwriting a file that was not read in full.

const TTL_MS = 60 * 60 * 1000;

interface Entry {
  /** Bytes read contiguously from offset 0. */
  readUpTo: number;
  full: boolean;
  at: number;
}

export class ReadTracker {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly now: () => number = Date.now) {}

  record(
    source: string,
    path: string,
    modified: string,
    start: number,
    end: number,
    reachedEnd: boolean,
  ): void {
    this.prune();
    const key = keyOf(source, path, modified);
    const entry = this.entries.get(key) ?? { readUpTo: 0, full: false, at: 0 };
    if (start <= entry.readUpTo) {
      entry.readUpTo = Math.max(entry.readUpTo, end);
      if (reachedEnd) entry.full = true;
    }
    entry.at = this.now();
    // Re-insert so that the Map's order is the order of `at` (prune can stop early).
    this.entries.delete(key);
    this.entries.set(key, entry);
  }

  isFullyRead(source: string, path: string, modified: string): boolean {
    this.prune();
    return this.entries.get(keyOf(source, path, modified))?.full === true;
  }

  private prune(): void {
    const limit = this.now() - TTL_MS;
    for (const [key, entry] of this.entries) {
      if (entry.at >= limit) break;
      this.entries.delete(key);
    }
  }
}

function keyOf(source: string, path: string, modified: string): string {
  return JSON.stringify([source, path, modified]);
}
