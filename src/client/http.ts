// fetch wrapper: auth header, timeouts, cancellation, no redirects, response size cap (design §4, §5.4, §5.8).

import type { Logger } from "../log.js";
import { errorFromHttp, type HttpErrorContext, ToolError } from "./errors.js";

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
      throw this.transportError(err, timeout, opts);
    }

    if (response.status < 200 || response.status >= 300) {
      throw errorFromHttp(response.status, extractServerMessage(text), opts.errorContext);
    }
    return { status: response.status, text };
  }

  async json<T>(opts: RequestOptions): Promise<T> {
    const { text } = await this.request(opts);
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ToolError("server_error", "The server returned a response that is not valid JSON.");
    }
  }

  private transportError(err: unknown, timeout: AbortSignal, opts: RequestOptions): ToolError {
    const init = opts.errorContext ?? {};
    if (timeout.aborted) {
      return new ToolError("timeout", "The request to FileBrowser timed out.", init);
    }
    if (opts.signal?.aborted) {
      return new ToolError("cancelled", "The request was cancelled.", init);
    }
    const detail = err instanceof Error ? err.message : String(err);
    this.log.debug(`network error: ${detail}`);
    return new ToolError(
      "network_error",
      "Could not reach FileBrowser. Check FILEBROWSER_URL and that the server is running.",
      init,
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
