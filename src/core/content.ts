// Reading a text file safely: check the size first, then fetch the content (design §6.3).
// Shared by fb_read_file and, later, the write tools that need the current content.

import type { CallOptions, FileBrowserClient } from "../client/api.js";
import { ToolError } from "../client/errors.js";

/** Files larger than this are not fetched at all. */
const MAX_FETCH_SIZE = 10 * 1024 * 1024;

export interface TextFile {
  text: string;
  type: string;
  size: number;
  modified: string;
}

export async function readTextFile(
  client: FileBrowserClient,
  source: string,
  path: string,
  opts: CallOptions = {},
): Promise<TextFile> {
  const where = { source, path };
  const folder = () =>
    new ToolError("invalid_argument", "The path is a folder. Use fb_list_dir.", where);

  const info = await client.getResource(source, path, opts);
  if (info.type === "directory") throw folder();
  if (info.size > MAX_FETCH_SIZE) {
    throw new ToolError(
      "too_large",
      `The file is larger than ${MAX_FETCH_SIZE} bytes and cannot be read.`,
      { ...where, details: { size: info.size, max: MAX_FETCH_SIZE } },
    );
  }

  const res = await client.getText(source, path, opts);
  switch (res.kind) {
    case "text":
      return res;
    case "directory":
      throw folder();
    case "missing":
      throw new ToolError("server_error", "The server did not return the file content.", where);
    case "unreadable":
      throw new ToolError(
        "unsupported_content",
        res.type.startsWith("text/")
          ? "The file could not be read as UTF-8. It may use another encoding (for example Shift_JIS) or contain invalid bytes."
          : "Binary files cannot be read.",
        { ...where, details: { type: res.type } },
      );
  }
}
