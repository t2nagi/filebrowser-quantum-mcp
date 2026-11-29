// Share-link ids (design §6.3 fb_list_shares). The hash is an anonymous access key, so it
// never leaves the process: tools return a random id that maps to it here.

import { randomBytes } from "node:crypto";
import type { ShareEntry } from "../client/api.js";
import type { ServerFacts } from "./state.js";

export class ShareIds {
  private readonly byId = new Map<string, string>();
  private readonly byHash = new Map<string, string>();

  idFor(hash: string): string {
    let id = this.byHash.get(hash);
    if (!id) {
      id = `share_${randomBytes(6).toString("hex")}`;
      this.byHash.set(hash, id);
      this.byId.set(id, hash);
    }
    return id;
  }

  hashFor(id: string): string | undefined {
    return this.byId.get(id);
  }
}

export interface OwnShare {
  hash: string;
  source: string;
  /** Relative to the user's scope, like every other path the tools return. */
  path: string;
  entry: ShareEntry;
}

/**
 * The user's own shares in allowed sources and inside the user's scope (design §3.2,
 * §6.2.8). Shares of other users (visible to admin tokens) are never returned.
 */
export function ownShares(list: ShareEntry[], facts: ServerFacts): OwnShare[] {
  const out: OwnShare[] = [];
  for (const entry of list) {
    if (!entry.hash || !entry.source || !entry.path || entry.username !== facts.username) continue;
    const info = facts.sources.find((s) => s.name === entry.source);
    if (!info) continue;
    const scope = info.scope.replace(/\/+$/, "") || "/";
    const path = entry.path.replace(/\/+$/, "") || "/";
    let relative: string;
    if (scope === "/") relative = path;
    else if (path === scope) relative = "/";
    else if (path.startsWith(`${scope}/`)) relative = path.slice(scope.length);
    else continue;
    out.push({ hash: entry.hash, source: entry.source, path: relative, entry });
  }
  return out;
}
