// Integration tests against the dev FileBrowser (compose service "filebrowser").
// Uses FILEBROWSER_TOKEN (mcp-tester) and the read-only "fixtures" source.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Connected, call, connect, errorOf, ok } from "../helpers/connect.js";

const env = {
  FILEBROWSER_URL: process.env.FILEBROWSER_URL,
  FILEBROWSER_TOKEN: process.env.FILEBROWSER_TOKEN,
  FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS: process.env.FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS,
  FILEBROWSER_DEFAULT_SOURCE: "fixtures",
};

let c: Connected;
beforeAll(async () => {
  if (!env.FILEBROWSER_URL || !env.FILEBROWSER_TOKEN) {
    throw new Error(
      "Run inside the dev container: FILEBROWSER_URL / FILEBROWSER_TOKEN are not set.",
    );
  }
  c = await connect(env);
});
afterAll(async () => {
  await c?.close();
});

describe("against the dev server", () => {
  it("fb_list_sources", async () => {
    const out = ok<{
      sources: { name: string; writable: boolean }[];
      defaultSource: string;
      tokenCanShare: boolean;
    }>(await call(c, "fb_list_sources"));
    expect(out.sources.map((s) => s.name).sort()).toEqual(["fixtures", "scratch"]);
    expect(out.defaultSource).toBe("fixtures");
    expect(out.tokenCanShare).toBe(true);
  });

  it("fb_list_dir on the root", async () => {
    const out = ok<{ entries: { name: string; type: string }[]; path: string }>(
      await call(c, "fb_list_dir", {}),
    );
    expect(out.path).toBe("/");
    expect(out.entries.map((e) => e.name)).toEqual([
      "data",
      "docs",
      "nested",
      "with space",
      "README.md",
    ]);
    expect(errorOf(await call(c, "fb_list_dir", { path: "/README.md" })).kind).toBe(
      "invalid_argument",
    );
  });

  it("fb_get_info for a folder and a missing path", async () => {
    const out = ok<{ type: string; childCount: number }>(
      await call(c, "fb_get_info", { path: "/docs" }),
    );
    expect(out.type).toBe("directory");
    expect(out.childCount).toBe(3);
    expect(errorOf(await call(c, "fb_get_info", { path: "/nope" })).kind).toBe("not_found");
  });

  it("fb_read_file with Japanese names and spaces", async () => {
    const out = ok<{ content: string; modified: string; nextOffset: number | null }>(
      await call(c, "fb_read_file", { path: "/with space/file with space.txt" }),
    );
    expect(out.content.length).toBeGreaterThan(0);
    expect(out.modified).toMatch(/\.\d+Z$/); // nanosecond precision kept
    const jp = ok<{ content: string }>(
      await call(c, "fb_read_file", { path: "/docs/日本語ファイル.md" }),
    );
    expect(jp.content.length).toBeGreaterThan(0);
  });

  it("fb_read_file reads in pieces that join back to the whole file", async () => {
    const whole = ok<{ content: string }>(
      await call(c, "fb_read_file", { path: "/docs/日本語ファイル.md" }),
    );
    let offset: number | null = 0;
    let joined = "";
    while (offset !== null) {
      const part: { content: string; nextOffset: number | null } = ok(
        await call(c, "fb_read_file", { path: "/docs/日本語ファイル.md", offset, maxBytes: 7 }),
      );
      joined += part.content;
      offset = part.nextOffset;
    }
    expect(joined).toBe(whole.content);
  });

  it("fb_read_file returns an empty string for an empty file (not the server's placeholder)", async () => {
    const name = `/empty-${process.pid}-${Date.now()}.txt`;
    const url = (q: string) =>
      `${env.FILEBROWSER_URL}/api/resources?source=scratch&path=${encodeURIComponent(name)}${q}`;
    const headers = { Authorization: `Bearer ${env.FILEBROWSER_TOKEN}` };
    const created = await fetch(url(""), { method: "POST", headers, body: "" });
    expect(created.status).toBe(200);
    try {
      const out = ok<{ content: string; size: number; nextOffset: number | null }>(
        await call(c, "fb_read_file", { source: "scratch", path: name }),
      );
      expect(out).toMatchObject({ content: "", size: 0, nextOffset: null });
    } finally {
      await fetch(url(""), { method: "DELETE", headers });
    }
  });

  it("fb_read_file on a folder", async () => {
    expect(errorOf(await call(c, "fb_read_file", { path: "/docs" })).kind).toBe("invalid_argument");
  });

  it("fb_search with a scope returns absolute paths", async () => {
    const out = ok<{ results: { source: string; path: string }[] }>(
      await call(c, "fb_search", { query: "file.txt", path: "/nested" }),
    );
    expect(out.results).toContainEqual(
      expect.objectContaining({ source: "fixtures", path: "/nested/deep/deeper/file.txt" }),
    );
  });

  it("fb_search returns folders without a trailing slash", async () => {
    const out = ok<{ results: { path: string; type: string }[] }>(
      await call(c, "fb_search", { query: "deep", path: "/nested" }),
    );
    expect(out.results).toContainEqual(
      expect.objectContaining({ path: "/nested/deep/deeper", type: "directory" }),
    );
    for (const r of out.results) expect(r.path.endsWith("/")).toBe(false);
  });

  it("fb_search across the source", async () => {
    const out = ok<{ results: { path: string }[] }>(await call(c, "fb_search", { query: "hello" }));
    expect(out.results.map((r) => r.path)).toContain("/docs/hello.txt");
  });

  it("fb_search with a short query follows the server's minimum query length", async () => {
    // FileBrowser 2.1 rejects terms shorter than minSearchLength with 400 (invalid_argument).
    // 2.2 removed that check: the same query returns results. Both lines are supported.
    const result = await call(c, "fb_search", { query: "md" });
    if (result.isError) {
      expect(errorOf(result).kind).toBe("invalid_argument");
    } else {
      const out = ok<{ results: { path: string }[] }>(result);
      expect(out.results.map((r) => r.path)).toContain("/README.md");
    }
  });

  it("fb_find_duplicates", async () => {
    const result = await call(c, "fb_find_duplicates", {});
    if (result.isError) {
      // The server answers 503 while indexing (verified); that is an accepted outcome here.
      expect(errorOf(result).kind).toBe("unavailable");
    } else {
      expect(ok<{ groups: unknown[] }>(result).groups).toEqual([]);
    }
  });

  it("unknown sources are source_not_found", async () => {
    expect(errorOf(await call(c, "fb_list_dir", { source: "nope" })).kind).toBe("source_not_found");
  });
});
