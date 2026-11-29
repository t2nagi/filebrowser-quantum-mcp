// MCP layer tests with a fake FileBrowser (no network).

import { afterEach, describe, expect, it } from "vitest";
import { type Connected, call, connect, errorOf, ok } from "../helpers/connect.js";

const env = {
  FILEBROWSER_URL: "https://fb.example.com",
  FILEBROWSER_TOKEN: "secret-token",
};

type Route = (url: URL) => { status?: number; body: unknown } | undefined;

const self = (admin: unknown = false) => ({
  username: "u",
  permissions: { api: true, admin, share: true },
  scopes: [
    {
      name: "files",
      scope: "/",
      permissions: { view: true, download: true, modify: true, create: true, delete: false },
    },
  ],
});

function fakeFetch(...routes: Route[]): typeof fetch {
  const all: Route[] = [
    ...routes,
    (u) => (u.pathname === "/api/users" ? { body: self() } : undefined),
    (u) => (u.pathname === "/api/share/list" ? { body: [] } : undefined),
  ];
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    for (const r of all) {
      const hit = r(url);
      if (hit) {
        return new Response(JSON.stringify(hit.body), { status: hit.status ?? 200 });
      }
    }
    return new Response('{"status":404,"message":"not found"}', { status: 404 });
  }) as typeof fetch;
}

let c: Connected | undefined;
afterEach(async () => {
  await c?.close();
  c = undefined;
});

describe("tool list", () => {
  it("registers only the six read tools in read-only mode, with explicit annotations and strict schemas", async () => {
    c = await connect({ ...env, FILEBROWSER_READ_ONLY: "true" }, fakeFetch());
    const { tools } = await c.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "fb_find_duplicates",
      "fb_get_info",
      "fb_list_dir",
      "fb_list_sources",
      "fb_read_file",
      "fb_search",
    ]);
    for (const t of tools) {
      expect(t.annotations).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      });
      expect(t.inputSchema.additionalProperties).toBe(false);
      expect(t.outputSchema?.additionalProperties).toBe(false);
    }
  });

  it("registers the seven write tools when not read-only, all hints explicit", async () => {
    c = await connect(env, fakeFetch());
    const { tools } = await c.client.listTools();
    const write = tools.filter((t) => t.annotations?.readOnlyHint === false).map((t) => t.name);
    expect(write.sort()).toEqual([
      "fb_archive",
      "fb_copy",
      "fb_create_folder",
      "fb_move",
      "fb_rename",
      "fb_unarchive",
      "fb_write_file",
    ]);
    for (const t of tools) {
      expect(Object.keys(t.annotations ?? {}).sort()).toEqual([
        "destructiveHint",
        "idempotentHint",
        "openWorldHint",
        "readOnlyHint",
      ]);
    }
  });

  it("rejects unknown arguments", async () => {
    c = await connect(env, fakeFetch());
    const result = await call(c, "fb_list_dir", { path: "/", recursive: true });
    expect(result.isError).toBe(true);
  });
});

describe("startup checks", () => {
  it("refuses an admin token", async () => {
    await expect(
      connect(
        env,
        fakeFetch((u) => (u.pathname === "/api/users" ? { body: self(true) } : undefined)),
      ),
    ).rejects.toThrow(/admin/);
  });

  it("refuses when permissions.admin is missing", async () => {
    await expect(
      connect(
        env,
        fakeFetch((u) => (u.pathname === "/api/users" ? { body: self("yes") } : undefined)),
      ),
    ).rejects.toThrow(/admin/);
  });

  it("allows an admin token only with FILEBROWSER_ALLOW_ADMIN_USER", async () => {
    c = await connect(
      { ...env, FILEBROWSER_ALLOW_ADMIN_USER: "true" },
      fakeFetch((u) => (u.pathname === "/api/users" ? { body: self(true) } : undefined)),
    );
    expect(c.logs.join("")).toMatch(/admin/);
  });

  it("keeps running when the server is unreachable, and tools answer network_error", async () => {
    c = await connect(env, (async () => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND fb.example.com"), {
          code: "ENOTFOUND",
        }),
      });
    }) as typeof fetch);
    const err = errorOf(await call(c, "fb_list_sources"));
    expect(err.kind).toBe("network_error");
    expect(err.details).toMatchObject({ checkError: "network_error", phase: "connect" });
  });
});

describe("fb_list_sources", () => {
  it("reports sources, permissions and the default source", async () => {
    c = await connect(env, fakeFetch());
    const out = ok(await call(c, "fb_list_sources"));
    expect(out).toEqual({
      sources: [
        {
          name: "files",
          scope: "/",
          permissions: { view: true, download: true, modify: true, create: true, delete: false },
          writable: true,
        },
      ],
      userPermissions: { share: true },
      tokenCanShare: true,
      sharedDestinationCheck: true,
      defaultSource: "files",
    });
  });

  it("hides sources outside FILEBROWSER_ALLOWED_SOURCES", async () => {
    c = await connect({ ...env, FILEBROWSER_ALLOWED_SOURCES: "other" }, fakeFetch());
    const out = ok<{ sources: unknown[]; defaultSource: unknown }>(
      await call(c, "fb_list_sources"),
    );
    expect(out.sources).toEqual([]);
    expect(out.defaultSource).toBeNull();
    const err = errorOf(await call(c, "fb_get_info", { source: "files", path: "/" }));
    expect(err.kind).toBe("source_not_found");
  });
});

describe("fb_list_dir", () => {
  const dir: Route = (u) =>
    u.pathname === "/api/resources"
      ? {
          body: {
            name: "/",
            type: "directory",
            size: 0,
            modified: "2026-01-01T00:00:00.123456789Z",
            files: [
              { name: "b.txt", type: "text/plain", size: 1, modified: "2026-01-01T00:00:00Z" },
              { name: "a.txt", type: "text/plain", size: 2, modified: "2026-01-01T00:00:00Z" },
            ],
            folders: [{ name: "z", type: "directory", size: 0, modified: "2026-01-01T00:00:00Z" }],
          },
        }
      : undefined;

  it("lists folders first, sorted, with paging", async () => {
    c = await connect(env, fakeFetch(dir));
    const page1 = ok<{ entries: { name: string }[]; total: number; nextOffset: number | null }>(
      await call(c, "fb_list_dir", { limit: 2 }),
    );
    expect(page1.entries.map((e) => e.name)).toEqual(["z", "a.txt"]);
    expect(page1.total).toBe(3);
    expect(page1.nextOffset).toBe(2);
    const page2 = ok<{ entries: { name: string }[]; nextOffset: number | null }>(
      await call(c, "fb_list_dir", { offset: 2 }),
    );
    expect(page2.entries.map((e) => e.name)).toEqual(["b.txt"]);
    expect(page2.nextOffset).toBeNull();
  });

  it("rejects .. segments before sending anything", async () => {
    c = await connect(env, fakeFetch(dir));
    expect(errorOf(await call(c, "fb_list_dir", { path: "/a/../b" })).kind).toBe(
      "invalid_argument",
    );
  });
});

describe("fb_read_file", () => {
  const file =
    (content: string | null, type = "text/plain", size = 10): Route =>
    (u) =>
      u.pathname === "/api/resources"
        ? {
            body: {
              name: "f.txt",
              type,
              size,
              modified: "2026-01-01T00:00:00.123456789Z",
              ...(u.searchParams.get("content") === "true" ? { content } : {}),
            },
          }
        : undefined;

  it("puts metadata first and the raw text second", async () => {
    c = await connect(env, fakeFetch(file("line1\nline2")));
    const result = await call(c, "fb_read_file", { path: "/f.txt" });
    const out = ok<Record<string, unknown>>(result);
    expect(out.content).toBe("line1\nline2");
    expect(out.modified).toBe("2026-01-01T00:00:00.123456789Z");
    expect(out.nextOffset).toBeNull();
    const [meta, body] = result.content;
    expect(meta?.type === "text" && JSON.parse(meta.text)).toMatchObject({ nextOffset: null });
    expect(body?.type === "text" && body.text).toBe("line1\nline2");
  });

  it("turns the server's empty-file placeholder into an empty string", async () => {
    c = await connect(env, fakeFetch(file("empty-file-x6OlSil", "text/plain", 0)));
    const out = ok<{ content: string; nextOffset: null }>(
      await call(c, "fb_read_file", { path: "/f.txt" }),
    );
    expect(out.content).toBe("");
    expect(out.nextOffset).toBeNull();
  });

  it("caps maxBytes at FILEBROWSER_MAX_READ_BYTES", async () => {
    c = await connect(
      { ...env, FILEBROWSER_MAX_READ_BYTES: "1024" },
      fakeFetch(file("x".repeat(3000))),
    );
    const out = ok<{ returnedBytes: number; nextOffset: number }>(
      await call(c, "fb_read_file", { path: "/f.txt", maxBytes: 999999 }),
    );
    expect(out.returnedBytes).toBe(1024);
    expect(out.nextOffset).toBe(1024);
  });

  it("reports non-UTF-8 text and binary files as unsupported_content", async () => {
    c = await connect(env, fakeFetch(file(null, "text/plain")));
    const text = errorOf(await call(c, "fb_read_file", { path: "/f.txt" }));
    expect(text.kind).toBe("unsupported_content");
    expect(text.message).toMatch(/UTF-8/);
  });

  it("refuses files over 10 MiB without fetching the content", async () => {
    c = await connect(env, fakeFetch(file("x", "text/plain", 11 * 1024 * 1024)));
    expect(errorOf(await call(c, "fb_read_file", { path: "/f.txt" })).kind).toBe("too_large");
  });
});

describe("fb_search", () => {
  it("requires query or terms and allows path only with one source", async () => {
    c = await connect(env, fakeFetch());
    expect(errorOf(await call(c, "fb_search", {})).kind).toBe("invalid_argument");
    expect(
      errorOf(await call(c, "fb_search", { query: "abc", sources: ["files", "x"], path: "/a" }))
        .kind,
    ).toBe("source_not_found");
  });

  it("always sends limit and turns scope-relative results into absolute paths", async () => {
    let seen: URL | undefined;
    c = await connect(
      env,
      fakeFetch((u) => {
        if (u.pathname !== "/api/tools/search") return undefined;
        seen = u;
        return {
          body: [
            {
              path: "deep/x.txt",
              type: "text/plain",
              size: 1,
              modified: "2026-01-01T00:00:00Z",
              source: "files",
            },
          ],
        };
      }),
    );
    const out = ok<{ results: { path: string }[]; truncated: boolean }>(
      await call(c, "fb_search", { query: "x.txt", path: "/nested", limit: 1 }),
    );
    expect(seen?.searchParams.get("limit")).toBe("1");
    expect(seen?.searchParams.get("scope")).toBe("files:/nested");
    expect(out.results[0]?.path).toBe("/nested/deep/x.txt");
    expect(out.truncated).toBe(true);
  });
});

describe("fixes from code review", () => {
  it("reports the real cause when the startup checks fail without a network error", async () => {
    c = await connect(
      env,
      (async () =>
        new Response(null, {
          status: 302,
          headers: { location: "https://sso.example/login?next=x" },
        })) as unknown as typeof fetch,
    );
    expect(c.logs.join("")).toMatch(/startup checks failed \(unexpected_redirect/);
    expect(errorOf(await call(c, "fb_list_sources")).kind).toBe("unexpected_redirect");
  });

  it("turns duplicate-finder paths (relative to the scanned folder) into absolute paths", async () => {
    c = await connect(
      env,
      fakeFetch((u) =>
        u.pathname === "/api/tools/duplicate-finder"
          ? {
              // Shape verified on the server for scope=/dupprobe.
              body: {
                groups: [
                  {
                    size: 1500000,
                    count: 2,
                    files: [
                      {
                        path: "/sub/photo-copy.bin",
                        size: 1500000,
                        modified: "2026-11-29T13:23:16Z",
                      },
                      { path: "/photo-copy3.bin", size: 1500000, modified: "2026-11-29T13:23:16Z" },
                    ],
                  },
                ],
              },
            }
          : undefined,
      ),
    );
    const out = ok<{ groups: { files: { path: string }[] }[] }>(
      await call(c, "fb_find_duplicates", { path: "/dupprobe" }),
    );
    expect(out.groups[0]?.files.map((f) => f.path)).toEqual([
      "/dupprobe/sub/photo-copy.bin",
      "/dupprobe/photo-copy3.bin",
    ]);
  });

  it("accepts duplicate groups whose files is null", async () => {
    c = await connect(
      env,
      fakeFetch((u) =>
        u.pathname === "/api/tools/duplicate-finder"
          ? {
              body: {
                groups: [
                  { size: 5, files: null },
                  { size: 6, count: 2, files: [] },
                ],
              },
            }
          : undefined,
      ),
    );
    const out = ok<{ groups: { count: number; files: unknown[] }[]; totalGroups: number }>(
      await call(c, "fb_find_duplicates", {}),
    );
    expect(out.groups).toEqual([
      { count: 0, size: 5, files: [] },
      { count: 2, size: 6, files: [] },
    ]);
    expect(out.totalGroups).toBe(2);
  });

  it("sets truncated from the server's count, even when results are filtered out", async () => {
    c = await connect(
      env,
      fakeFetch((u) =>
        u.pathname === "/api/tools/search"
          ? {
              body: [
                { path: "a", type: "text/plain", size: 1, modified: "x", source: "files" },
                { path: "b", type: "text/plain", size: 1, modified: "x", source: "other" },
              ],
            }
          : undefined,
      ),
    );
    const out = ok<{ results: unknown[]; truncated: boolean }>(
      await call(c, "fb_search", { query: "abc", limit: 2 }),
    );
    expect(out.results).toHaveLength(1);
    expect(out.truncated).toBe(true);
  });
});
