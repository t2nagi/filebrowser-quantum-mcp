// fetch wrapper: auth header, timeouts, cancellation, no redirects, response size cap (design §4, §5.4, §5.8).

import type { Logger } from "../log.js";
import {
  errorFromHttp,
  type HttpErrorContext,
  sanitizeServerMessage,
  ToolError,
} from "./errors.js";

export type QueryValue = string | number | boolean | undefined | readonly string[];

export interface RequestOptions {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** API path starting with "/api/". */
  path: string;
  query?: Record<string, QueryValue>;
  body?: string | Uint8Array;
  contentType?: string;
  timeoutMs?: number;
  signal?: AbortSignal | undefined;
  /** Response size cap in bytes. Default: 64 MiB. */
  maxBytes?: number;
  errorContext?: HttpErrorContext;
  /** Non-2xx statuses whose body should be returned instead of thrown (PATCH 207 / 500). */
  okStatuses?: readonly number[];
}

export interface HttpResponse {
  status: number;
  text: string;
}

const DEFAULT_MAX_BYTES = 64 * 1024 * 1024;

/** Build a query string with encodeURIComponent (not URLSearchParams, which turns spaces into "+"). */
export function buildQuery(query: Record<string, QueryValue> | undefined): string {
  if (!query) return "";
  const parts: string[] = [];
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue;
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(v))}`);
    }
  }
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class HttpClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly defaultTimeoutMs: number,
    private readonly log: Logger,
    private readonly fetchImpl: FetchLike = fetch,
  ) {}

  async request(opts: RequestOptions): Promise<HttpResponse> {
    const url = `${this.baseUrl}${opts.path}${buildQuery(opts.query)}`;
    // Log method and API path only: never the query (file paths, share hashes) or headers.
    this.log.debug(`${opts.method} ${opts.path}`);

    const timeout = AbortSignal.timeout(opts.timeoutMs ?? this.defaultTimeoutMs);
    const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: "application/json",
    };
    if (opts.contentType) headers["Content-Type"] = opts.contentType;

    let response: Response;
    try {
      const init: RequestInit = { method: opts.method, headers, redirect: "manual", signal };
      if (opts.body !== undefined) init.body = opts.body;
      response = await this.fetchImpl(url, init);
    } catch (err) {
      throw this.transportError(err, timeout, opts);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = stripQueryAndFragment(response.headers.get("location") ?? "");
      await response.body?.cancel().catch(() => {});
      throw new ToolError(
        "unexpected_redirect",
        "The server answered with a redirect. FILEBROWSER_URL may not point at the FileBrowser API directly (for example, a proxy login page). Set FILEBROWSER_URL to the final address.",
        { status: response.status, details: location ? { location } : {} },
      );
    }

    let text: string;
    try {
      text = await readLimited(response, opts.maxBytes ?? DEFAULT_MAX_BYTES);
    } catch (err) {
      if (err instanceof ToolError) throw err;
      throw this.transportError(err, timeout, opts, response.status);
    }

    const accepted = opts.okStatuses?.includes(response.status) === true;
    if (!accepted && (response.status < 200 || response.status >= 300)) {
      throw errorFromHttp(response.status, extractServerMessage(text), opts.errorContext);
    }
    return { status: response.status, text };
  }

  async json<T>(opts: RequestOptions): Promise<T> {
    return (await this.jsonWithStatus<T>(opts)).body;
  }

  async jsonWithStatus<T>(opts: RequestOptions): Promise<{ status: number; body: T }> {
    const { status, text } = await this.request(opts);
    try {
      return { status, body: JSON.parse(text) as T };
    } catch {
      throw new ToolError("server_error", "The server returned a response that is not valid JSON.");
    }
  }

  /**
   * @param status set when the response headers arrived and reading the body failed:
   *   the server was reached, but the connection broke mid-response.
   */
  private transportError(
    err: unknown,
    timeout: AbortSignal,
    opts: RequestOptions,
    status?: number,
  ): ToolError {
    const init = opts.errorContext ?? {};
    if (timeout.aborted) {
      return new ToolError("timeout", "The request to FileBrowser timed out.", init);
    }
    if (opts.signal?.aborted) {
      return new ToolError("cancelled", "The request was cancelled.", init);
    }
    // fetch only says "fetch failed"; the useful part (ECONNRESET, "other side closed", ...)
    // is in err.cause. It never contains the token, but may contain a host name or path.
    const cause = describeCause(err);
    this.log.warn(`${opts.method} ${opts.path} failed: ${cause}`);
    const details = { cause, phase: status === undefined ? "connect" : "read_body" };
    if (status !== undefined) {
      return new ToolError(
        "network_error",
        `FileBrowser answered (HTTP ${status}), but the connection broke while the response was being read. A proxy in front of FileBrowser may have cut it off, or the server may have failed mid-response.`,
        { ...init, status, details },
      );
    }
    return new ToolError(
      "network_error",
      "Could not reach FileBrowser, or the connection was closed before a response arrived. Check FILEBROWSER_URL, that the server is running, and any proxy in front of it.",
      { ...init, details },
    );
  }
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ToolError(
        "too_large",
        `The response from FileBrowser is larger than ${maxBytes} bytes.`,
      );
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function extractServerMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === "object" && "message" in parsed) {
      const message = (parsed as { message: unknown }).message;
      if (typeof message === "string") return message;
    }
  } catch {
    // Not JSON: fall through and use the start of the body.
  }
  return text.slice(0, 500);
}

function stripQueryAndFragment(location: string): string {
  return location.replace(/[?#].*$/, "");
}

/** "fetch failed" plus the codes and messages of err.cause, sanitized (design §5.6). */
function describeCause(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; current !== undefined && current !== null && depth < 4; depth++) {
    if (current instanceof Error) {
      const code = (current as { code?: unknown }).code;
      parts.push(typeof code === "string" ? `${code}: ${current.message}` : current.message);
      current = (current as { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return sanitizeServerMessage(parts.join(" <- "));
}

/**
 * True when a failed request certainly never reached the server (name lookup failed or
 * the connection was refused), so a write was not sent. Anything else may have been sent.
 */
export function certainlyNotSent(err: unknown): boolean {
  if (!(err instanceof ToolError) || err.kind !== "network_error") return false;
  if (err.details?.phase !== "connect") return false;
  return /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED)\b/.test(String(err.details?.cause ?? ""));
}
