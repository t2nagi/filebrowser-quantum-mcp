// Disabled share links (FileBrowser v2.1.1-stable `share/list` `disabled`, design §6.2.8,
// §6.3 fb_list_shares) with a fake server.

import { afterEach, describe, expect, it } from "vitest";
import { type Connected, call, connect, errorOf, ok } from "../helpers/connect.js";

const env = {
  FILEBROWSER_URL: "https://fb.example.com",
  FILEBROWSER_TOKEN: "t",
  FILEBROWSER_ALLOW_SHARE: "true",
};

const self = {
  username: "u",
  permissions: { api: true, admin: false, share: true },
  scopes: [
    {
      name: "files",
      scope: "/",
      permissions: { view: true, download: true, modify: true, create: true, delete: true },
    },
  ],
};

const share = (hash: string, path: string, extra: Record<string, unknown> = {}) => ({
  hash,
  source: "files",
  path,
  username: "u",
  expire: 0,
  downloads: 0,
  ...extra,
});

const folder = (name: string) => ({
  name,
  type: "directory",
  size: 0,
  modified: "2026-01-01T00:00:00Z",
  files: [],
  folders: [],
});

/** Reads see /pub and /old as empty folders; folders created by POST appear afterwards. */
function fakeServer(shares: unknown[]): { fetch: typeof fetch; posts: string[] } {
  const posts: string[] = [];
  const created = new Set<string>();
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname === "/api/users") return json(self);
    if (url.pathname === "/api/share/list") return json(shares);
    if (url.pathname === "/api/resources") {
      const path = (url.searchParams.get("path") ?? "/").replace(/\/+$/, "") || "/";
      if (init?.method === "POST") {
        posts.push(path);
        created.add(path);
        return json({});
      }
      if (path === "/") {
        return json({ ...folder("/"), folders: [folder("pub"), folder("old")] });
      }
      if (path === "/pub" || path === "/old" || created.has(path)) {
        return json(folder(path.split("/").pop() ?? ""));
      }
    }
    return json({ status: 404, message: "not found" }, 404);
  }) as typeof fetch;
  return { fetch: impl, posts };
}

let c: Connected | undefined;
afterEach(async () => {
  await c?.close();
  c = undefined;
});

describe("fb_list_shares disabled", () => {
  it("is true only for shares the server marks disabled", async () => {
    const server = fakeServer([
      share("h1", "/pub"),
      share("h2", "/old", { disabled: true }),
      share("h3", "/off", { disabled: false }),
    ]);
    c = await connect(env, server.fetch);
    const { shares } = ok<{ shares: { path: string; disabled: boolean }[] }>(
      await call(c, "fb_list_shares"),
    );
    expect(shares.map((s) => [s.path, s.disabled])).toEqual([
      ["/pub", false],
      ["/old", true],
      ["/off", false],
    ]);
  });

  it("is false when the server does not send it (v2.1.0-stable)", async () => {
    c = await connect(env, fakeServer([share("h1", "/pub")]).fetch);
    const { shares } = ok<{ shares: { disabled: boolean }[] }>(await call(c, "fb_list_shares"));
    expect(shares).toEqual([expect.objectContaining({ disabled: false })]);
  });
});

describe("shared destination check (design §6.2.8)", () => {
  it("asks before writing into an enabled share", async () => {
    const server = fakeServer([share("h1", "/pub")]);
    c = await connect(env, server.fetch);
    const err = errorOf(await call(c, "fb_create_folder", { path: "/pub/new" }));
    expect(err.kind).toBe("confirmation_required");
    expect(err.details).toMatchObject({ reason: ["shared_destination"] });
    expect(server.posts).toEqual([]);
  });

  it("does not count a disabled share as shared", async () => {
    const server = fakeServer([share("h2", "/old", { disabled: true })]);
    c = await connect(env, server.fetch);
    ok(await call(c, "fb_create_folder", { path: "/old/new" }));
    expect(server.posts).toEqual(["/old/new"]);
  });
});
