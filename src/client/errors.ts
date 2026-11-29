// Tool errors and mapping of FileBrowser HTTP responses to them (design §5.6).

export type ErrorKind =
  | "invalid_argument"
  | "invalid_name"
  | "unauthorized"
  | "source_not_found"
  | "read_only"
  | "permission_denied"
  | "not_found"
  | "already_exists"
  | "unsupported_content"
  | "conflict"
  | "confirmation_required"
  | "too_many_items"
  | "unexpected_redirect"
  | "too_large"
  | "unavailable"
  | "server_error"
  | "timeout"
  | "network_error"
  | "cancelled";

export interface ToolErrorInit {
  status?: number;
  source?: string;
  path?: string;
  details?: Record<string, unknown>;
}

export class ToolError extends Error {
  override name = "ToolError";
  readonly kind: ErrorKind;
  readonly status: number | undefined;
  readonly source: string | undefined;
  readonly path: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(kind: ErrorKind, message: string, init: ToolErrorInit = {}) {
    super(message);
    this.kind = kind;
    this.status = init.status;
    this.source = init.source;
    this.path = init.path;
    this.details = init.details;
  }

  toJSON(): { error: Record<string, unknown> } {
    const error: Record<string, unknown> = { kind: this.kind, message: this.message };
    if (this.status !== undefined) error.status = this.status;
    if (this.source !== undefined) error.source = this.source;
    if (this.path !== undefined) error.path = this.path;
    if (this.details !== undefined) error.details = this.details;
    return { error };
  }
}

const MAX_SERVER_MESSAGE = 300;

/**
 * Server error text is untrusted (design §9): strip control characters, replace
 * absolute server-side paths with "<path>", and cut to 300 characters.
 */
export function sanitizeServerMessage(message: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  const noControls = message.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  // A path starts with "/" (at the start or after whitespace/quote/paren/=) and
  // runs until ": " or the end, so paths containing spaces are fully removed.
  const redacted = noControls.replace(/(^|[\s"'(=])\/[^\n]*?(?=: |$)/g, "$1<path>");
  const collapsed = redacted.replace(/\s+/g, " ").trim();
  return collapsed.length > MAX_SERVER_MESSAGE
    ? `${collapsed.slice(0, MAX_SERVER_MESSAGE)}…`
    : collapsed;
}

export interface HttpErrorContext {
  source?: string;
  path?: string;
  /** Set for DELETE /api/share, where 400 "share not found" means not_found. */
  shareDelete?: boolean;
}

/** Map a non-2xx FileBrowser response to a ToolError. */
export function errorFromHttp(
  status: number,
  rawMessage: string,
  ctx: HttpErrorContext = {},
): ToolError {
  const lower = rawMessage.toLowerCase();
  const init: ToolErrorInit = { status };
  if (ctx.source !== undefined) init.source = ctx.source;
  if (ctx.path !== undefined) init.path = ctx.path;
  const server = sanitizeServerMessage(rawMessage);
  const withServer = (text: string) => (server ? `${text} (server: ${server})` : text);

  if (status === 400) {
    if (ctx.shareDelete && lower.includes("share not found")) {
      return new ToolError("not_found", "The share link does not exist.", init);
    }
    return new ToolError("invalid_argument", withServer("The server rejected the request."), init);
  }
  if (status === 401) {
    return new ToolError(
      "unauthorized",
      "The API token is invalid or expired. Create a new token in FileBrowser (Settings → API Management) and update FILEBROWSER_TOKEN.",
      init,
    );
  }
  if (status === 403) {
    if (lower.includes("source name not found")) {
      return new ToolError(
        "source_not_found",
        "The source does not exist or is not available to this user. Use fb_list_sources to see the available sources.",
        init,
      );
    }
    if (lower.includes("read-only")) {
      return new ToolError("read_only", "The source is read-only.", init);
    }
    return new ToolError(
      "permission_denied",
      withServer("The user or the API token does not have permission for this operation."),
      init,
    );
  }
  if (status === 404) {
    return new ToolError("not_found", "The path does not exist.", init);
  }
  if (status === 405) {
    return new ToolError("invalid_argument", "The path is a folder, not a file.", init);
  }
  if (status === 409) {
    return new ToolError("already_exists", "Something with that name already exists.", init);
  }
  if (status === 413) {
    return new ToolError("too_large", "The archive is larger than the server allows.", init);
  }
  if (status === 503) {
    return new ToolError(
      "unavailable",
      "The server is busy (for example, indexing is in progress). Wait a little and try again.",
      init,
    );
  }
  if (status >= 500) {
    if (lower.includes("no such file or directory")) {
      return new ToolError("not_found", "The path does not exist.", init);
    }
    if (lower.includes("not viewable")) {
      return new ToolError(
        "permission_denied",
        "The item is excluded by the source's rules and cannot be accessed.",
        init,
      );
    }
    return new ToolError("server_error", withServer("The server returned an error."), init);
  }
  return new ToolError("server_error", withServer(`Unexpected HTTP status ${status}.`), init);
}

/** Kind of one failed item of a bulk operation, from its message (design §5.6). */
export function kindFromItemMessage(message: string): ErrorKind {
  const m = message.toLowerCase();
  if (m.includes("no such file or directory") || m.includes("could not resolve source path")) {
    return "not_found";
  }
  if (m.includes("destination directory does not exist")) return "not_found";
  if (m.includes("file exists") || m.includes("is a directory") || m.includes("not a directory")) {
    return "already_exists";
  }
  if (m.includes("read-only")) return "read_only";
  if (m.includes("permission denied") || m.includes("not allowed") || m.includes("not viewable")) {
    return "permission_denied";
  }
  if (m.includes("to itself") || m.includes("within itself") || m.includes("circular reference")) {
    return "invalid_argument";
  }
  return "server_error";
}
