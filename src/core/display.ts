// Escaping for paths shown on confirmation screens (design §5.7). Display only:
// never apply this to paths sent to the server.

const ESCAPED = /[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}‘-‟＂←-⇿]/u;
const SPACE_SEPARATOR = /\p{Zs}/u;
const MAX_DISPLAY = 120;

function escapeToken(ch: string): string {
  if (ch === "\\") return "\\\\";
  if (ch === '"') return '\\"';
  if (ESCAPED.test(ch) || (SPACE_SEPARATOR.test(ch) && ch !== " ")) {
    const hex = (ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    return `\\u{${hex}}`;
  }
  return ch;
}

/** Escape one path into tokens (one per code point) so shortening never splits an escape. */
function tokens(path: string): string[] {
  return Array.from(path, escapeToken);
}

function shorten(parts: string[][]): string {
  const text = (segs: string[][]) => segs.map((seg) => seg.join("")).join("/");
  const full = text(parts);
  if (full.length <= MAX_DISPLAY) return full;
  // parts[0] is the empty piece before the leading "/". Keep the first folder and the
  // last segment (file name and extension); replace everything between with "…".
  const segments = parts.slice(1);
  const last = segments[segments.length - 1] ?? [];
  const kept = segments.length >= 3 ? [[], segments[0] ?? [], ["…"]] : parts.slice(0, -1);
  const prefix = `${text(kept)}/`;
  if (prefix.length + last.join("").length <= MAX_DISPLAY) return prefix + last.join("");
  // Still too long: cut the middle of the last segment, keeping both ends.
  const keep = Math.max(10, MAX_DISPLAY - prefix.length - 1);
  const head = last.slice(0, Math.ceil(keep / 2));
  const tail = last.slice(last.length - Math.floor(keep / 2));
  return `${prefix}${head.join("")}…${tail.join("")}`;
}

/** A source name escaped and quoted for display (design §5.7). */
export function displaySource(source: string): string {
  return `"${tokens(source).join("")}"`;
}

/** `source:"path"` with both parts escaped, quoted, and shortened when long. */
export function displayPath(source: string, path: string): string {
  const parts = path.split("/").map(tokens);
  return `${tokens(source).join("")}:"${shorten(parts)}"`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** "2026-11-29 10:00 UTC" */
export function formatTime(iso: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(iso);
  return m ? `${m[1]} ${m[2]} UTC` : iso;
}
