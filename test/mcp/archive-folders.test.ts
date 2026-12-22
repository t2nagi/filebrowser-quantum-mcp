// fb_archive and the parent folders the server creates (design §6.2.11 createdFolders).
// FileBrowser v2.1.1 creates missing parents only after the request passes its checks,
// so a failure may or may not leave them. A fake server plays each case.

import { afterEach, describe, expect, it } from "vitest";
import { type Connected, call, connect, errorOf, ok } from "../helpers/connect.js";

const env = {
  FILEBROWSER_URL: "https://fb.example.com",
  FILEBROWSER_TOKEN: "t",
  FILEBROWSER_TIMEOUT_MS: "1000",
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

type ArchiveMode =
  | "succeeds" // creates the parents and the archive, 200
  | "fails_check" // refused before anything is written (v2.1.1), 400
  | "fails_writing" // parents and a 0-byte archive are left (verified on v2.1.1), 500
  | "fails_checks_late"; // like v2.1.0: parents created, then refused, 400

/** A server holding a folder tree in memory. `/w/a.txt` exists to be archived. */
function fakeServer(mode: ArchiveMode): typeof fetch {
  const dirs = new Set(["/", "/w"]);
  const files = new Set(["/w/a.txt"]);
  const parentOf = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/";
  const makeParents = (p: string) => {
    const chain: string[] = [];
    for (let d = parentOf(p); !dirs.has(d); d = parentOf(d)) chain.push(d);
    for (const d of chain) dirs.add(d);
  };
  const entry = (p: string, type: string) => ({
    name: p.slice(p.lastIndexOf("/") + 1) || "/",
    type,
    size: 0,
    modified: "2026-01-01T00:00:00Z",
  });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/users") return json(self);
    if (url.pathname === "/api/share/list") return json([]);
    if (url.pathname === "/api/resources/archive" && init?.method === "POST") {
      const { destination } = JSON.parse(String(init.body)) as { destination: string };
      switch (mode) {
        case "succeeds":
          makeParents(destination);
          files.add(destination);
          return json({});
        case "fails_check":
          return json({ status: 400, message: "format must be zip or tar.gz" }, 400);
        case "fails_writing":
          makeParents(destination);
          files.add(destination);
          return json({ status: 500, message: "open /srv/w/a.txt: permission denied" }, 500);
        case "fails_checks_late":
          makeParents(destination);
          return json({ status: 400, message: "format must be zip or tar.gz" }, 400);
      }
    }
    if (url.pathname === "/api/resources" && (init?.method ?? "GET") === "GET") {
      const path = url.searchParams.get("path") ?? "/";
      if (files.has(path)) return json(entry(path, "file"));
      if (dirs.has(path)) {
        const children = (set: Set<string>) =>
          [...set].filter((p) => p !== "/" && p !== path && parentOf(p) === path);
        return json({
          ...entry(path, "directory"),
          folders: children(dirs).map((p) => entry(p, "directory")),
          files: children(files).map((p) => entry(p, "file")),
        });
      }
      return json({ status: 404, message: "not found" }, 404);
    }
    return json({ status: 404, message: "not found" }, 404);
  }) as typeof fetch;
}

const args = { paths: ["/w"], toPath: "/out/sub/w.zip" };

let c: Connected | undefined;
afterEach(async () => {
  await c?.close();
  c = undefined;
});

describe("fb_archive createdFolders", () => {
  it("reports the parents the server created when the archive succeeds", async () => {
    c = await connect(env, fakeServer("succeeds"));
    const out = ok<{ status: string; path: string; createdFolders?: string[] }>(
      await call(c, "fb_archive", args),
    );
    expect(out.status).toBe("completed");
    expect(out.path).toBe("/out/sub/w.zip");
    expect(out.createdFolders).toEqual(["/out", "/out/sub"]);
  });

  it("reports no folders when the server refuses the request before creating any", async () => {
    c = await connect(env, fakeServer("fails_check"));
    const err = errorOf(await call(c, "fb_archive", args));
    expect(err.kind).toBe("invalid_argument");
    expect(err.details?.createdFolders).toBeUndefined();
    expect(err.details?.leftovers).toBeUndefined();
  });

  it("reports the parents and the archive left when writing fails partway", async () => {
    c = await connect(env, fakeServer("fails_writing"));
    const err = errorOf(await call(c, "fb_archive", args));
    expect(err.kind).toBe("server_error");
    expect(err.details?.createdFolders).toEqual(["/out", "/out/sub"]);
    expect(err.details?.leftovers).toEqual([
      {
        source: "files",
        path: "/out/sub/w.zip",
        kind: "partial_copy",
        originalStillExists: true,
      },
    ]);
  });

  it("reports the parents a server that creates them before its checks left behind", async () => {
    c = await connect(env, fakeServer("fails_checks_late"));
    const err = errorOf(await call(c, "fb_archive", args));
    expect(err.kind).toBe("invalid_argument");
    expect(err.details?.createdFolders).toEqual(["/out", "/out/sub"]);
    expect(err.details?.leftovers).toBeUndefined();
  });
});
