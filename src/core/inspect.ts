// Looking before writing (design §5.2, §6.2.2 step 4, §6.2.8): resolve destinations,
// detect conflicts (including items hidden from listings) and shared locations.
// Nothing here writes.

import type { CallOptions, FileBrowserClient } from "../client/api.js";
import { ToolError } from "../client/errors.js";
import { checkNewName, foldName, invalidName } from "./names.js";
import { joinPath } from "./paths.js";
import type { ServerFacts } from "./state.js";

export type Probe =
  | { kind: "absent" }
  | { kind: "present"; type: string; size: number; modified: string; childCount?: number }
  /** Exists but cannot be inspected (e.g. 500 "not viewable" for excluded items). */
  | { kind: "unknown"; status?: number };

export interface Resolved {
  /** Path to send: existing segments as on the server, new segments NFC-normalized. */
  path: string;
  /** Parent folders that do not exist yet, top-down. */
  missing: string[];
}

export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i <= 0 ? "/" : path.slice(0, i);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A per-call view of the server. A fresh instance (no cache) is used for rechecks. */
export class Inspector {
  private readonly listings = new Map<string, Promise<string[] | null>>();
  private readonly probes = new Map<string, Promise<Probe>>();
  private shares: Promise<Map<string, string[]>> | undefined;

  constructor(
    private readonly client: FileBrowserClient,
    private readonly facts: ServerFacts,
    private readonly opts: CallOptions,
  ) {}

  /** Direct GET. Failures that say nothing about existence (timeouts, ...) abort the call. */
  probe(source: string, path: string): Promise<Probe> {
    const key = JSON.stringify([source, path]);
    let p = this.probes.get(key);
    if (!p) {
      p = this.doProbe(source, path);
      this.probes.set(key, p);
    }
    return p;
  }

  private async doProbe(source: string, path: string): Promise<Probe> {
    try {
      const res = await this.client.getResource(source, path, this.opts);
      const probe: Probe = {
        kind: "present",
        type: res.type,
        size: res.size,
        modified: res.modified,
      };
      if (res.type === "directory") {
        probe.childCount = (res.files?.length ?? 0) + (res.folders?.length ?? 0);
      }
      return probe;
    } catch (err) {
      if (!(err instanceof ToolError)) throw err;
      if (err.kind === "not_found") return { kind: "absent" };
      if (err.kind === "permission_denied") {
        return err.status === undefined
          ? { kind: "unknown" }
          : { kind: "unknown", status: err.status };
      }
      throw err;
    }
  }

  /** Names in a folder (files and folders), or null if it is not a folder. */
  list(source: string, path: string): Promise<string[] | null> {
    const key = JSON.stringify([source, path]);
    let p = this.listings.get(key);
    if (!p) {
      p = this.client.getResource(source, path, this.opts).then(
        (res) =>
          res.type === "directory"
            ? [...(res.folders ?? []), ...(res.files ?? [])].map((e) => e.name)
            : null,
        (err: unknown) => {
          if (err instanceof ToolError && err.kind === "not_found") return null;
          throw err;
        },
      );
      this.listings.set(key, p);
    }
    return p;
  }

  /**
   * Resolve a destination path segment by segment (design §5.2): existing segments are
   * kept byte-for-byte; the first missing segment and everything after it are new, so
   * they are NFC-normalized and checked against the OS rules and for case-only clashes.
   */
  async resolve(source: string, rawPath: string): Promise<Resolved> {
    const segments = rawPath.split("/").filter((s) => s !== "");
    if (segments.length === 0) {
      throw new ToolError("invalid_argument", "The destination cannot be the root of the source.");
    }
    let prefix = "/";
    const out: string[] = [];
    const missing: string[] = [];
    let isNew = false;
    for (const [i, raw] of segments.entries()) {
      const last = i === segments.length - 1;
      if (!isNew) {
        const names = (await this.list(source, prefix)) ?? [];
        const nfc = raw.normalize("NFC");
        const existingName = names.includes(raw) ? raw : names.includes(nfc) ? nfc : undefined;
        let exists = existingName !== undefined;
        let name = existingName ?? raw;
        if (!exists) {
          // Not listed: hidden or excluded items are only found by a direct GET.
          const direct = await this.probe(source, joinPath(prefix, raw));
          if (direct.kind !== "absent") {
            exists = true;
            name = raw;
          }
        }
        if (exists) {
          const here = joinPath(prefix, name);
          if (!last) {
            const p = await this.probe(source, here);
            if (p.kind !== "present" || p.type !== "directory") {
              throw new ToolError(
                "invalid_argument",
                p.kind === "present"
                  ? "A parent of the destination is a file, not a folder."
                  : "A parent of the destination exists but cannot be inspected.",
                { source, path: here },
              );
            }
          }
          out.push(name);
          prefix = here;
          continue;
        }
        isNew = true;
        // Case-only (or normalization-only) clash with a different existing name.
        const folded = foldName(nfc);
        const clash = names.find((n) => foldName(n) === folded);
        if (clash !== undefined) throw invalidName(nfc, "case_conflict", `Existing: "${clash}".`);
      }
      const name = raw.normalize("NFC");
      const rule = checkNewName(name);
      if (rule) throw invalidName(name, rule);
      out.push(name);
      prefix = joinPath(prefix, name);
      if (!last) missing.push(prefix);
    }
    return { path: prefix, missing };
  }

  /**
   * Own share paths in a source, made relative to the user's scope (design §6.2.8).
   * Empty when the token cannot list shares (warned at startup).
   */
  async sharedPaths(source: string): Promise<string[]> {
    if (!this.facts.tokenCanShare) return [];
    if (!this.shares) {
      this.shares = this.client.listShares(this.opts).then((list) => {
        const bySource = new Map<string, string[]>();
        for (const share of list) {
          if (share.username !== this.facts.username || !share.source || !share.path) continue;
          const info = this.facts.sources.find((s) => s.name === share.source);
          if (!info) continue;
          const scope = info.scope.replace(/\/+$/, "") || "/";
          const path = share.path.replace(/\/+$/, "") || "/";
          let relative: string;
          if (scope === "/") relative = path;
          else if (path === scope) relative = "/";
          else if (path.startsWith(`${scope}/`)) relative = path.slice(scope.length);
          else continue; // outside the user's scope
          bySource.set(share.source, [...(bySource.get(share.source) ?? []), relative]);
        }
        return bySource;
      });
    }
    return (await this.shares).get(source) ?? [];
  }

  async isShared(source: string, path: string): Promise<boolean> {
    for (const shared of await this.sharedPaths(source)) {
      if (shared === "/" || path === shared || path.startsWith(`${shared}/`)) return true;
    }
    return false;
  }
}

/** Equality of two probes for the recheck before sending (design §6.2.10). */
export function sameProbe(a: Probe, b: Probe): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "present" && b.kind === "present") {
    return (
      a.type === b.type &&
      a.size === b.size &&
      a.modified === b.modified &&
      a.childCount === b.childCount
    );
  }
  return true;
}
