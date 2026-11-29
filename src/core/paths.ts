// Path validation and normalization for every path argument (design §5.2).
// Rules for *new* names (OS restrictions) live in names.ts and are applied only by write tools.

import { ToolError } from "../client/errors.js";

export const MAX_PATH_BYTES = 4096;

/**
 * Normalize a path inside a source:
 * - add a leading "/", collapse "//", drop a trailing "/" (except for the root)
 * - reject "." and ".." segments, NUL, and "\" (the server treats "\" as a separator)
 * Control characters other than NUL are allowed so that existing odd names stay reachable.
 */
export function normalizePath(input: string, argName = "path"): string {
  if (input.includes("\u0000")) {
    throw new ToolError("invalid_argument", `${argName} must not contain NUL characters.`);
  }
  if (input.includes("\\")) {
    throw new ToolError(
      "invalid_argument",
      `${argName} must not contain "\\". FileBrowser treats it as a folder separator; use "/".`,
    );
  }
  if (Buffer.byteLength(input, "utf8") > MAX_PATH_BYTES) {
    throw new ToolError("invalid_argument", `${argName} is longer than ${MAX_PATH_BYTES} bytes.`);
  }
  const segments = input.split("/").filter((s) => s !== "");
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      throw new ToolError(
        "invalid_argument",
        `${argName} must not contain "." or ".." segments. Use an absolute path inside the source.`,
      );
    }
  }
  return `/${segments.join("/")}`;
}

/** Join a folder path and a child name (both already normalized / plain). */
export function joinPath(parent: string, name: string): string {
  return parent === "/" ? `/${name}` : `${parent}/${name}`;
}

/**
 * Turn a path returned by the server into an absolute path inside the source.
 * Search results have no leading "/", are relative to the scope, and end in "/"
 * for folders (design §5.2, verified).
 */
export function toAbsolutePath(serverPath: string, scope = "/"): string {
  const relative = serverPath.replace(/^\/+|\/+$/g, "");
  return relative === "" ? scope : joinPath(scope, relative);
}
