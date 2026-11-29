// Rules for names the MCP server creates (design §5.2), alternative names (§6.2.9)
// and temporary names (§6.2.5).

import { randomBytes } from "node:crypto";
import { ToolError } from "../client/errors.js";

export type NameRule =
  | "empty"
  | "dot_name"
  | "forbidden_character"
  | "control_character"
  | "invisible_character"
  | "reserved_name"
  | "trailing_space_or_dot"
  | "too_long"
  | "case_conflict";

const MAX_NAME_BYTES = 255;
const FORBIDDEN = new Set(["<", ">", ":", '"', "/", "\\", "|", "?", "*"]);
const RESERVED = new Set([
  "CON",
  "PRN",
  "AUX",
  "NUL",
  ...Array.from({ length: 10 }, (_, i) => `COM${i}`),
  ...Array.from({ length: 10 }, (_, i) => `LPT${i}`),
  "COM¹",
  "COM²",
  "COM³",
  "LPT¹",
  "LPT²",
  "LPT³",
]);
// Characters that can fake how a name looks (bidi controls, zero-width, tags, private use,
// unassigned, line/paragraph separators, ignorable code points).
const INVISIBLE = /[\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u;
const SPACE_SEPARATOR = /\p{Zs}/u;

const RULE_TEXT: Record<NameRule, string> = {
  empty: "The name is empty.",
  dot_name:
    '"." and ".." are not allowed as names (they mean the current and parent folder on every OS).',
  forbidden_character:
    'The name contains a character that Windows does not allow (< > : " / \\ | ? *). ":" is also a separator in the macOS Finder.',
  control_character:
    "The name contains a control character (U+0000-U+001F or U+007F, such as a line break or tab). Windows does not allow them.",
  invisible_character:
    "The name contains an invisible or formatting character (for example a bidirectional control or zero-width character) or an unusual space, which can make a name look like something else.",
  reserved_name:
    "The name is a Windows device name (CON, PRN, AUX, NUL, COM0-9, LPT0-9), with or without an extension. Windows cannot use it.",
  trailing_space_or_dot: "The name ends with a space or a dot. Windows removes them silently.",
  too_long: `The name is longer than ${MAX_NAME_BYTES} bytes in UTF-8, the limit on Linux file systems.`,
  case_conflict:
    "A name that differs only in upper/lower case (or Unicode normalization) already exists in this folder. Windows and macOS treat them as the same name, so syncing would clash.",
};

export function invalidName(segment: string, rule: NameRule, extra = ""): ToolError {
  return new ToolError("invalid_name", `${RULE_TEXT[rule]}${extra ? ` ${extra}` : ""}`, {
    details: { segment, rule },
  });
}

/** Return the first rule a new name breaks, or undefined (the name must already be NFC). */
export function checkNewName(name: string): NameRule | undefined {
  if (name === "") return "empty";
  if (name === "." || name === "..") return "dot_name";
  for (const ch of name) {
    const cp = ch.codePointAt(0) ?? 0;
    if (FORBIDDEN.has(ch)) return "forbidden_character";
    if (cp <= 0x1f || cp === 0x7f) return "control_character";
  }
  for (const ch of name) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x80 && cp <= 0x9f) return "control_character";
    if (INVISIBLE.test(ch)) return "invisible_character";
    if (SPACE_SEPARATOR.test(ch) && ch !== " " && ch !== "　") return "invisible_character";
  }
  if (/[ .]$/.test(name)) return "trailing_space_or_dot";
  const base = (name.split(".")[0] ?? "").toUpperCase();
  if (RESERVED.has(base)) return "reserved_name";
  if (Buffer.byteLength(name, "utf8") > MAX_NAME_BYTES) return "too_long";
  return undefined;
}

export function assertNewName(name: string): void {
  const rule = checkNewName(name);
  if (rule) throw invalidName(name, rule);
}

/** Key for "same name on a case-insensitive, normalizing file system". */
export function foldName(name: string): string {
  return name.normalize("NFC").toLowerCase().normalize("NFC");
}

const DOUBLE_EXTENSIONS = [".tar.gz", ".tar.bz2", ".tar.xz", ".tar.zst"];

/** Split "report.txt" -> ["report", ".txt"]; ".env" -> [".env", ""]; "a.tar.gz" -> ["a", ".tar.gz"]. */
export function splitExtension(name: string): [string, string] {
  const lower = name.toLowerCase();
  for (const ext of DOUBLE_EXTENSIONS) {
    if (lower.endsWith(ext) && name.length > ext.length) {
      return [name.slice(0, -ext.length), name.slice(-ext.length)];
    }
  }
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return [name, ""];
  return [name.slice(0, dot), name.slice(dot)];
}

/** Candidates name(1).ext, name(2).ext, ... continuing an existing "(N)" (design §6.2.9). */
export function* alternativeNames(name: string, style: "file" | "folder"): Generator<string> {
  const [stem, ext] = style === "folder" ? [name, ""] : splitExtension(name);
  const numbered = /^(.*)\((\d+)\)$/.exec(stem);
  const base = numbered ? (numbered[1] ?? "") : stem;
  const start = numbered ? Number(numbered[2]) + 1 : 1;
  for (let n = start; n <= 1000; n++) yield `${base}(${n})${ext}`;
}

/** "<stem>.mcp-tmp-<16 hex><ext>" kept within 255 bytes (design §6.2.5). */
export function temporaryName(name: string): string {
  const [stem, ext] = splitExtension(name);
  const marker = `.mcp-tmp-${randomBytes(8).toString("hex")}`;
  let head = stem;
  while (Buffer.byteLength(`${head}${marker}${ext}`, "utf8") > MAX_NAME_BYTES && head.length > 1) {
    head = Array.from(head).slice(0, -1).join("");
  }
  return `${head}${marker}${ext}`;
}

export const TEMP_MARKER = ".mcp-tmp-";
