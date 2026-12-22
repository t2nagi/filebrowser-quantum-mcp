// FileBrowser API endpoints used by the tools. Tools depend on this class, not on fetch.
// Server quirks are absorbed here, so callers always get absolute paths and real content.

import { toAbsolutePath } from "../core/paths.js";
import { errorFromHttp } from "./errors.js";
import type { HttpClient } from "./http.js";
import type {
  DuplicateFile,
  DuplicatesResponse,
  Resource,
  SearchResult,
  SelfUser,
} from "./types.js";

export interface CallOptions {
  signal?: AbortSignal | undefined;
}

export interface SearchParams {
  query?: string | undefined;
  terms?: string[] | undefined;
  termJoin?: "and" | "or" | undefined;
  useWildcard?: boolean | undefined;
  /** Sources to search. Results from other sources are dropped. */
  sources: string[];
  /** Folder to search in. Only with exactly one source. */
  path?: string | undefined;
  /** Always sent: without it the server switches to "quick search", a different kind of search. */
  limit: number;
  newerThan?: number | undefined;
  olderThan?: number | undefined;
}

/** What v2.1.0-stable and v2.1.1-stable return as `content` for a 0-byte file (verified). */
const EMPTY_FILE_PLACEHOLDER = "empty-file-x6OlSil";

export type FileText =
  | { kind: "text"; text: string; type: string; size: number; modified: string }
  | { kind: "directory" }
  /** content: null — binary, or text that is not valid UTF-8. */
  | { kind: "unreadable"; type: string }
  /** The response had no content field at all. */
  | { kind: "missing" };

export interface SearchResults {
  results: Required<SearchResult>[];
  /** How many results the server returned, before dropping other sources (for `truncated`). */
  serverCount: number;
}

export interface Duplicates {
  groups: { count: number; size: number; files: DuplicateFile[] }[];
  incomplete: boolean;
  reason: string | null;
}

export interface MoveCopyItem {
  fromSource: string;
  fromPath: string;
  toSource: string;
  toPath: string;
  message?: string;
}

export interface MoveCopyResult {
  succeeded: MoveCopyItem[];
  failed: MoveCopyItem[];
}

export interface BulkDeleteItem {
  source: string;
  path: string;
  message?: string;
}

export interface BulkDeleteResult {
  succeeded: BulkDeleteItem[];
  failed: BulkDeleteItem[];
}

export interface ArchiveRequest {
  fromSource: string;
  toSource: string;
  paths: string[];
  destination: string;
  format: "zip" | "tar.gz";
  compression?: number;
}

export interface UnarchiveRequest {
  fromSource: string;
  toSource: string;
  path: string;
  destination: string;
  filenameEncoding?: string;
}

export interface ShareEntry {
  hash?: string;
  source?: string;
  /** From the source root, not the user's scope (verified). */
  path?: string;
  username?: string;
  expire?: number;
  hasPassword?: boolean;
  downloads?: number;
  downloadsLimit?: number;
  /**
   * v2.1.1-stable and later: true when the public page cannot open the share (expired but
   * kept, owner lost the share permission, or path outside the owner's scope). Omitted when
   * false, and absent on v2.1.0-stable (verified).
   */
  disabled?: boolean;
}

export class FileBrowserClient {
  constructor(
    private readonly http: HttpClient,
    private readonly longTimeoutMs: number,
  ) {}

  getSelf(opts: CallOptions = {}): Promise<SelfUser> {
    return this.http.json<SelfUser>({
      method: "GET",
      path: "/api/users",
      query: { username: "self" },
      signal: opts.signal,
    });
  }

  /** Used at startup to find out whether the token has the "share" permission (403 if not). */
  async probeShareList(opts: CallOptions = {}): Promise<void> {
    // Only the status matters: the body (possibly every user's shares) is not parsed.
    await this.http.request({ method: "GET", path: "/api/share/list", signal: opts.signal });
  }

  getResource(source: string, path: string, opts: CallOptions = {}): Promise<Resource> {
    return this.http.json<Resource>({
      method: "GET",
      path: "/api/resources",
      query: { source, path, skipExtendedAttrs: "true" },
      signal: opts.signal,
      errorContext: { source, path },
    });
  }

  async getText(source: string, path: string, opts: CallOptions = {}): Promise<FileText> {
    const res = await this.http.json<Resource>({
      method: "GET",
      path: "/api/resources",
      // Do not add skipExtendedAttrs here: with it the server omits `content` entirely (verified).
      query: { source, path, content: "true" },
      signal: opts.signal,
      errorContext: { source, path },
    });
    if (res.type === "directory") return { kind: "directory" };
    if (res.content === undefined) return { kind: "missing" };
    if (res.content === null) return { kind: "unreadable", type: res.type };
    const text = res.size === 0 && res.content === EMPTY_FILE_PLACEHOLDER ? "" : res.content;
    return { kind: "text", text, type: res.type, size: res.size, modified: res.modified };
  }

  /** Search results with absolute paths and a filled-in source (the server returns scope-relative paths). */
  async search(params: SearchParams, opts: CallOptions = {}): Promise<SearchResults> {
    const single = params.sources.length === 1 ? params.sources[0] : undefined;
    const scope = params.path !== undefined && single !== undefined ? params.path : undefined;
    const result = await this.http.json<SearchResult[] | null>({
      method: "GET",
      path: "/api/tools/search",
      query: {
        query: params.query,
        terms: params.terms,
        termJoin: params.termJoin === "and" ? "and" : undefined,
        useWildcard: params.useWildcard ? "true" : undefined,
        ...(scope !== undefined
          ? { scope: `${single}:${scope}` }
          : { sources: params.sources.join(",") }),
        limit: params.limit,
        newerThan: params.newerThan,
        olderThan: params.olderThan,
      },
      signal: opts.signal,
    });
    const raw = result ?? [];
    const wanted = new Set(params.sources);
    const results = raw.flatMap((r) => {
      const source = r.source ?? single;
      if (source === undefined || !wanted.has(source)) return [];
      return [{ ...r, source, path: toAbsolutePath(r.path, scope ?? "/") }];
    });
    return { results, serverCount: raw.length };
  }

  async findDuplicates(
    source: string,
    scope: string,
    minSizeMb: number,
    opts: CallOptions = {},
  ): Promise<Duplicates> {
    const res = await this.http.json<DuplicatesResponse>({
      method: "GET",
      path: "/api/tools/duplicate-finder",
      query: { source, scope, minSizeMb },
      timeoutMs: this.longTimeoutMs,
      signal: opts.signal,
      errorContext: { source, path: scope },
    });
    return {
      groups: (res.groups ?? []).map((g) => {
        // Paths start with "/" but are relative to `scope`, not the source root (verified).
        const files = (g.files ?? []).map((f) => ({ ...f, path: toAbsolutePath(f.path, scope) }));
        return { count: g.count ?? files.length, size: g.size, files };
      }),
      incomplete: res.incomplete === true,
      reason: res.reason || null,
    };
  }

  // ---- Writes -------------------------------------------------------------

  /** POST a new file (no override: 409 if something already exists). */
  async createFile(
    source: string,
    path: string,
    content: Uint8Array,
    opts: CallOptions & { timeoutMs?: number } = {},
  ): Promise<void> {
    await this.http.request({
      method: "POST",
      path: "/api/resources",
      query: { source, path },
      body: content,
      contentType: "application/octet-stream",
      timeoutMs: opts.timeoutMs,
      signal: opts.signal,
      errorContext: { source, path },
    });
  }

  /** POST ?isDir=true. The server creates missing parents. 409 if it exists. */
  async createFolder(source: string, path: string, opts: CallOptions = {}): Promise<void> {
    await this.http.request({
      method: "POST",
      path: "/api/resources",
      query: { source, path: path.endsWith("/") ? path : `${path}/`, isDir: "true" },
      signal: opts.signal,
      errorContext: { source, path },
    });
  }

  async deleteResource(source: string, path: string, opts: CallOptions = {}): Promise<void> {
    await this.http.request({
      method: "DELETE",
      path: "/api/resources",
      query: { source, path },
      signal: opts.signal,
      errorContext: { source, path },
    });
  }

  /**
   * PATCH /api/resources (copy / move / rename). The server overwrites existing
   * destinations unconditionally, so callers must have checked for conflicts.
   * 200 / 207 / 500 all carry {succeeded, failed}.
   */
  async moveCopy(
    action: "copy" | "move" | "rename",
    items: MoveCopyItem[],
    opts: CallOptions = {},
  ): Promise<MoveCopyResult> {
    const { status, body } = await this.http.jsonWithStatus<
      Partial<MoveCopyResult> & { message?: string }
    >({
      method: "PATCH",
      path: "/api/resources",
      body: JSON.stringify({ action, items }),
      contentType: "application/json",
      timeoutMs: this.longTimeoutMs,
      signal: opts.signal,
      okStatuses: [207, 500],
    });
    if (!Array.isArray(body.succeeded) && !Array.isArray(body.failed)) {
      // A plain {status, message} error (for example a 500 before any item ran).
      throw errorFromHttp(status, typeof body.message === "string" ? body.message : "");
    }
    return { succeeded: body.succeeded ?? [], failed: body.failed ?? [] };
  }

  async archive(req: ArchiveRequest, opts: CallOptions = {}): Promise<void> {
    await this.http.request({
      method: "POST",
      path: "/api/resources/archive",
      body: JSON.stringify({ ...req, deleteAfter: false }),
      contentType: "application/json",
      timeoutMs: this.longTimeoutMs,
      signal: opts.signal,
      errorContext: { source: req.toSource, path: req.destination },
    });
  }

  async unarchive(req: UnarchiveRequest, opts: CallOptions = {}): Promise<void> {
    await this.http.request({
      method: "POST",
      path: "/api/resources/unarchive",
      body: JSON.stringify({ ...req, deleteAfter: false }),
      contentType: "application/json",
      timeoutMs: this.longTimeoutMs,
      signal: opts.signal,
      errorContext: { source: req.toSource, path: req.destination },
    });
  }

  /** DELETE /api/resources/bulk. The body is a bare array. 200 / 207 carry {succeeded, failed}. */
  async bulkDelete(
    items: { source: string; path: string }[],
    opts: CallOptions = {},
  ): Promise<BulkDeleteResult> {
    const { status, body } = await this.http.jsonWithStatus<
      Partial<BulkDeleteResult> & { message?: string }
    >({
      method: "DELETE",
      path: "/api/resources/bulk",
      body: JSON.stringify(items),
      contentType: "application/json",
      timeoutMs: this.longTimeoutMs,
      signal: opts.signal,
      okStatuses: [207, 500],
    });
    if (!Array.isArray(body.succeeded) && !Array.isArray(body.failed)) {
      throw errorFromHttp(status, typeof body.message === "string" ? body.message : "");
    }
    return { succeeded: body.succeeded ?? [], failed: body.failed ?? [] };
  }

  /** POST /api/share. */
  createShare(
    body: Record<string, unknown>,
    opts: CallOptions = {},
  ): Promise<ShareEntry & { shareURL?: string }> {
    return this.http.json({
      method: "POST",
      path: "/api/share",
      body: JSON.stringify(body),
      contentType: "application/json",
      signal: opts.signal,
      errorContext: { source: String(body.source), path: String(body.path) },
    });
  }

  /** DELETE /api/share?hash. 400 "share not found" means not_found. */
  async deleteShare(hash: string, opts: CallOptions = {}): Promise<void> {
    await this.http.request({
      method: "DELETE",
      path: "/api/share",
      query: { hash },
      signal: opts.signal,
      errorContext: { shareDelete: true },
    });
  }

  listShares(opts: CallOptions = {}): Promise<ShareEntry[]> {
    return this.http
      .json<ShareEntry[] | null>({ method: "GET", path: "/api/share/list", signal: opts.signal })
      .then((list) => list ?? []);
  }
}
