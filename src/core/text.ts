// UTF-8 slicing that keeps character boundaries (design §6.3 fb_read_file).

export interface Slice {
  text: string;
  /** Byte offset actually used as the start (moved forward to a character boundary). */
  start: number;
  /** Number of bytes returned. */
  bytes: number;
  /** Next offset, or null when the end was reached. */
  nextOffset: number | null;
}

function isContinuation(byte: number | undefined): boolean {
  return byte !== undefined && (byte & 0xc0) === 0x80;
}

/** Length in bytes of the UTF-8 character that starts with this lead byte. */
function charLength(lead: number): number {
  if (lead < 0x80) return 1;
  if (lead >= 0xf0) return 4;
  if (lead >= 0xe0) return 3;
  if (lead >= 0xc0) return 2;
  return 1;
}

export function sliceUtf8(buffer: Buffer, offset: number, maxBytes: number): Slice {
  const length = buffer.length;
  if (offset >= length) {
    return { text: "", start: offset, bytes: 0, nextOffset: null };
  }
  let start = offset;
  while (start < length && isContinuation(buffer[start])) start++;
  if (start >= length) {
    return { text: "", start, bytes: 0, nextOffset: null };
  }

  let end = Math.min(start + maxBytes, length);
  if (end < length) {
    // Move back to the start of the character that would be cut.
    while (end > start && isContinuation(buffer[end])) end--;
  }
  if (end === start) {
    // maxBytes is smaller than the first character: return that one character anyway.
    end = Math.min(start + charLength(buffer[start] ?? 0), length);
  }
  return {
    text: buffer.subarray(start, end).toString("utf8"),
    start,
    bytes: end - start,
    nextOffset: end < length ? end : null,
  };
}
