// Startup checks and the facts they establish (design §3.2, §5.1, §6.1).
// If FileBrowser cannot be reached at startup, the checks are retried before the
// first tool call; until they pass, every tool answers network_error.

import type { FileBrowserClient } from "../client/api.js";
import { ToolError } from "../client/errors.js";
import type { SelfUser, SourcePermissions, UserScope } from "../client/types.js";
import type { Config } from "../config.js";
import type { Logger } from "../log.js";

export class FatalStartupError extends Error {
  override name = "FatalStartupError";
}

export interface SourceInfo {
  name: string;
  scope: string;
  permissions: SourcePermissions;
  writable: boolean;
}

export interface ServerFacts {
  username: string;
  isAdmin: boolean;
  userCanShare: boolean;
  tokenCanShare: boolean;
  /** Sources the user can access, filtered by FILEBROWSER_ALLOWED_SOURCES. */
  sources: SourceInfo[];
  /** Resolved per design §5.1 (null when it cannot be decided). */
  defaultSource: string | null;
}

export class ServerState {
  private facts: ServerFacts | undefined;
  private readonly readyListeners: (() => void)[] = [];

  /** Facts if the startup checks have passed, else undefined. */
  get current(): ServerFacts | undefined {
    return this.facts;
  }

  /** Called once when the checks pass (also when they pass late, on a retry). */
  onReady(listener: () => void): void {
    this.readyListeners.push(listener);
  }
  private pending: Promise<ServerFacts> | undefined;

  constructor(
    private readonly config: Config,
    private readonly client: FileBrowserClient,
    private readonly log: Logger,
    /** Called when a later check finds an admin token: the process must stop. */
    private readonly onFatal: (err: FatalStartupError) => void,
  ) {}

  /**
   * Startup check. Fatal problems (admin token, bad default source) throw
   * FatalStartupError. Connection problems are logged and retried later.
   */
  async initialize(): Promise<void> {
    try {
      await this.load();
    } catch (err) {
      if (err instanceof FatalStartupError) throw err;
      if (err instanceof ToolError && err.kind === "unauthorized") {
        throw new FatalStartupError(err.message);
      }
      const reason = isTransportFailure(err)
        ? "Could not reach FileBrowser at startup"
        : `The startup checks failed (${err instanceof ToolError ? `${err.kind}: ${err.message}` : "unexpected error"})`;
      this.log.warn(
        `${reason}. Share tools stay hidden; the checks run again before the first tool call.`,
      );
    }
  }

  /** Facts for tool handlers. Retries the startup check if it has not passed yet. */
  async ready(): Promise<ServerFacts> {
    if (this.facts) return this.facts;
    try {
      return await this.load();
    } catch (err) {
      if (err instanceof FatalStartupError) {
        this.onFatal(err);
        throw new ToolError("permission_denied", err.message);
      }
      // Keep the real cause (unauthorized, unexpected_redirect, server_error, ...): only
      // failures to reach the server become the generic network_error below.
      if (err instanceof ToolError && !isTransportFailure(err)) throw err;
      if (!(err instanceof ToolError)) {
        this.log.error(
          `startup checks: unexpected error: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Carry the cause of the failed check (for example ENOTFOUND: the host name could not
      // be resolved), so that the reason is visible without reading the server log.
      throw new ToolError(
        "network_error",
        "The startup checks against FileBrowser have not passed yet, so no tool can run. Check FILEBROWSER_URL, that the server is running, and that its host name resolves (see details.cause).",
        err instanceof ToolError
          ? { details: { checkError: err.kind, ...(err.details ?? {}) } }
          : {},
      );
    }
  }

  private load(): Promise<ServerFacts> {
    if (!this.pending) {
      this.pending = this.check().then(
        (facts) => {
          this.facts = facts;
          for (const listener of this.readyListeners) listener();
          return facts;
        },
        (err: unknown) => {
          this.pending = undefined;
          throw err;
        },
      );
    }
    return this.pending;
  }

  private async check(): Promise<ServerFacts> {
    // Independent GETs: send the share probe alongside, and settle it without leaving
    // an unhandled rejection if getSelf fails first.
    const probe = this.client.probeShareList().then(
      () => ({ ok: true as const }),
      (err: unknown) => ({ ok: false as const, err }),
    );
    const self = await this.client.getSelf();
    const isAdmin = checkAdmin(self, this.config, this.log);
    const sources = buildSources(self.scopes ?? [], this.config);
    const userCanShare = self.permissions?.share === true;

    if (this.config.defaultSource && !sources.some((s) => s.name === this.config.defaultSource)) {
      throw new FatalStartupError(
        `FILEBROWSER_DEFAULT_SOURCE "${this.config.defaultSource}" is not one of the sources this user can access.`,
      );
    }

    const shared = await probe;
    const tokenCanShare = shared.ok;
    if (!shared.ok) {
      if (!(shared.err instanceof ToolError && shared.err.status === 403)) throw shared.err;
      this.log.warn(
        'The API token has no "share" permission (share/list returned 403): writes into shared folders cannot be detected.',
      );
    }

    const defaultSource =
      this.config.defaultSource ?? (sources.length === 1 ? (sources[0]?.name ?? null) : null);

    return {
      username: self.username,
      isAdmin,
      userCanShare,
      tokenCanShare,
      sources,
      defaultSource,
    };
  }
}

function isTransportFailure(err: unknown): boolean {
  return !(err instanceof ToolError) || err.kind === "network_error" || err.kind === "timeout";
}

function checkAdmin(self: SelfUser, config: Config, log: Logger): boolean {
  const admin = self.permissions?.admin;
  if (admin === false) return false;
  if (admin === true && config.allowAdminUser) {
    log.warn("Running with an admin user's token (FILEBROWSER_ALLOW_ADMIN_USER=true).");
    return true;
  }
  if (admin === true) {
    throw new FatalStartupError(
      "The API token belongs to an admin user. Create a dedicated non-admin user for MCP, or set FILEBROWSER_ALLOW_ADMIN_USER=true if you accept the risk.",
    );
  }
  throw new FatalStartupError(
    "Could not tell whether the API token belongs to an admin user (permissions.admin is missing). Refusing to start.",
  );
}

function buildSources(scopes: UserScope[], config: Config): SourceInfo[] {
  const allowed = config.allowedSources;
  const writable = config.writableSources ?? allowed;
  return scopes
    .filter((s) => typeof s.name === "string" && (!allowed || allowed.includes(s.name)))
    .map((s) => ({
      name: s.name,
      scope: s.scope,
      permissions: {
        view: s.permissions?.view === true,
        download: s.permissions?.download === true,
        modify: s.permissions?.modify === true,
        create: s.permissions?.create === true,
        delete: s.permissions?.delete === true,
      },
      writable: !config.readOnly && (!writable || writable.includes(s.name)),
    }));
}
