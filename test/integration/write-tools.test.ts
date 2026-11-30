// Write tools against the dev FileBrowser. Everything happens in a unique folder in
// the "scratch" source, removed afterwards. "fixtures" is never written.

import type { ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Connected, call, connect, errorOf, ok } from "../helpers/connect.js";

const base = {
  FILEBROWSER_URL: process.env.FILEBROWSER_URL,
  FILEBROWSER_TOKEN: process.env.FILEBROWSER_TOKEN,
  FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS: process.env.FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS,
  FILEBROWSER_DEFAULT_SOURCE: "scratch",
  FILEBROWSER_WRITABLE_SOURCES: "scratch",
};
const ROOT = `/mcp-write-test-${process.pid}-${Date.now()}`;
const p = (rel: string) => `${ROOT}${rel}`;

let plain: Connected; // no elicitation, strict
let asking: Connected; // elicitation; answers with `next`
let next: ElicitResult = { action: "cancel" };

/** The `choice` property of the n-th elicitation the test client received. */
function choiceOf(c: Connected, n: number): unknown {
  const params = c.asked[n] as
    | { requestedSchema?: { properties?: Record<string, unknown> } }
    | undefined;
  return params?.requestedSchema?.properties?.choice;
}

async function read(c: Connected, path: string): Promise<string> {
  return ok<{ content: string }>(await call(c, "fb_read_file", { path })).content;
}
async function names(c: Connected, path: string): Promise<string[]> {
  return ok<{ entries: { name: string }[] }>(await call(c, "fb_list_dir", { path })).entries.map(
    (e) => e.name,
  );
}

beforeAll(async () => {
  plain = await connect(base);
  asking = await connect(base, undefined, () => next);
  ok(await call(plain, "fb_create_folder", { path: ROOT }));
});

afterAll(async () => {
  const headers = { Authorization: `Bearer ${base.FILEBROWSER_TOKEN}` };
  await fetch(
    `${base.FILEBROWSER_URL}/api/resources?source=scratch&path=${encodeURIComponent(ROOT)}`,
    {
      method: "DELETE",
      headers,
    },
  );
  await plain?.close();
  await asking?.close();
});

describe("fb_create_folder", () => {
  it("creates folders with parents and is idempotent", async () => {
    const first = ok<{ created: boolean; createdFolders: string[] }>(
      await call(plain, "fb_create_folder", { path: p("/a/b") }),
    );
    expect(first.created).toBe(true);
    expect(first.createdFolders).toEqual([p("/a"), p("/a/b")]);
    expect(
      ok<{ created: boolean }>(await call(plain, "fb_create_folder", { path: p("/a/b") })).created,
    ).toBe(false);
  });

  it("rejects names that break the OS rules before sending anything", async () => {
    const err = errorOf(await call(plain, "fb_create_folder", { path: p("/bad:name") }));
    expect(err.kind).toBe("invalid_name");
    expect(err.details).toMatchObject({ rule: "forbidden_character" });
    expect(await names(plain, ROOT)).not.toContain("bad:name");
  });

  it("refuses writes to sources outside FILEBROWSER_WRITABLE_SOURCES", async () => {
    expect(
      errorOf(await call(plain, "fb_create_folder", { source: "fixtures", path: "/x" })).kind,
    ).toBe("read_only");
  });
});

describe("fb_write_file", () => {
  it("creates a new file", async () => {
    const out = ok<{ path: string; bytes: number; decidedBy: null }>(
      await call(plain, "fb_write_file", { path: p("/w/new.txt"), content: "こんにちは\n" }),
    );
    expect(out).toMatchObject({ path: p("/w/new.txt"), bytes: 16, decidedBy: null });
    expect(await read(plain, p("/w/new.txt"))).toBe("こんにちは\n");
  });

  it("without elicitation: never overwrites (strict)", async () => {
    await call(plain, "fb_write_file", { path: p("/w/keep.txt"), content: "original" });
    const ask = errorOf(
      await call(plain, "fb_write_file", { path: p("/w/keep.txt"), content: "x" }),
    );
    expect(ask.kind).toBe("conflict");
    expect(ask.details).toMatchObject({ reason: "exists", allowedResolutions: ["rename"] });
    const over = errorOf(
      await call(plain, "fb_write_file", {
        path: p("/w/keep.txt"),
        content: "x",
        onConflict: "overwrite",
      }),
    );
    expect(over.kind).toBe("confirmation_required");
    expect(await read(plain, p("/w/keep.txt"))).toBe("original");
  });

  it('onConflict "rename" saves as name(1) without asking', async () => {
    const out = ok<{ path: string; decidedBy: string; conflicts: unknown[] }>(
      await call(plain, "fb_write_file", {
        path: p("/w/keep.txt"),
        content: "second",
        onConflict: "rename",
      }),
    );
    expect(out.path).toBe(p("/w/keep(1).txt"));
    expect(out.decidedBy).toBe("argument");
    expect(out.conflicts).toEqual([
      { to: p("/w/keep.txt"), resolution: "renamed", renamedTo: p("/w/keep(1).txt") },
    ]);
    expect(await read(plain, p("/w/keep.txt"))).toBe("original");
  });

  it("parallel calls never pick the same alternative name (design §6.2.2 step 6)", async () => {
    await call(plain, "fb_write_file", { path: p("/w/race.txt"), content: "0" });
    const results = await Promise.all(
      [1, 2, 3].map((n) =>
        call(plain, "fb_write_file", {
          path: p("/w/race.txt"),
          content: String(n),
          onConflict: "rename",
        }),
      ),
    );
    const paths = results.map((r) => ok<{ path: string }>(r).path).sort();
    expect(paths).toEqual([p("/w/race(1).txt"), p("/w/race(2).txt"), p("/w/race(3).txt")]);
    expect(await read(plain, p("/w/race.txt"))).toBe("0");
  });

  it("asks the user; cancel changes nothing", async () => {
    next = { action: "accept", content: { choice: "cancel" } };
    const before = asking.asked.length;
    const out = ok<{ status: string; cancelReason: string }>(
      await call(asking, "fb_write_file", {
        path: p("/w/keep.txt"),
        content: "nope",
        onConflict: "overwrite",
      }),
    );
    expect(out).toMatchObject({ status: "cancelled", cancelReason: "unconfirmed" });
    expect(choiceOf(asking, before)).toMatchObject({
      enum: ["cancel", "rename", "overwrite"],
      default: "cancel",
    });
    expect(await read(plain, p("/w/keep.txt"))).toBe("original");
    const message = (asking.asked[before] as { message: string }).message;
    expect(message).toContain(`scratch:"${p("/w/keep.txt")}"`);
    expect(message).toContain("New content: 4 B");
  });

  it("overwrites through a temporary name when the user chooses overwrite", async () => {
    const modified = ok<{ modified: string }>(
      await call(plain, "fb_read_file", { path: p("/w/keep.txt") }),
    ).modified;
    next = { action: "accept", content: { choice: "overwrite" } };
    const out = ok<{ status: string; decidedBy: string; conflicts: { resolution: string }[] }>(
      await call(asking, "fb_write_file", {
        path: p("/w/keep.txt"),
        content: "replaced",
        expectedModified: modified,
      }),
    );
    expect(out).toMatchObject({ status: "completed", decidedBy: "user" });
    expect(out.conflicts[0]?.resolution).toBe("overwritten");
    expect(await read(plain, p("/w/keep.txt"))).toBe("replaced");
    expect((await names(plain, p("/w"))).some((n) => n.includes(".mcp-tmp-"))).toBe(false);
  });

  it("refuses when the file changed since it was read (expectedModified)", async () => {
    next = { action: "accept", content: { choice: "overwrite" } };
    const err = errorOf(
      await call(asking, "fb_write_file", {
        path: p("/w/keep.txt"),
        content: "late",
        expectedModified: "2000-01-01T00:00:00Z",
      }),
    );
    expect(err.kind).toBe("conflict");
    expect(err.details).toMatchObject({ reason: "modified_since_read" });
    expect(await read(plain, p("/w/keep.txt"))).toBe("replaced");
  });

  it("rejects a new name that differs from an existing one only in case", async () => {
    const err = errorOf(
      await call(plain, "fb_write_file", { path: p("/w/NEW.txt"), content: "x" }),
    );
    expect(err.kind).toBe("invalid_name");
    expect(err.details).toMatchObject({ rule: "case_conflict" });
  });

  it("refuses to write over a folder", async () => {
    expect(errorOf(await call(plain, "fb_write_file", { path: p("/a"), content: "x" })).kind).toBe(
      "invalid_argument",
    );
  });
});

describe("fb_rename", () => {
  it("renames, and refuses case-only renames", async () => {
    await call(plain, "fb_write_file", { path: p("/r/old.txt"), content: "r" });
    const out = ok<{ to: string }>(
      await call(plain, "fb_rename", { path: p("/r/old.txt"), newName: "new.txt" }),
    );
    expect(out.to).toBe(p("/r/new.txt"));
    expect(await names(plain, p("/r"))).toEqual(["new.txt"]);
    expect(
      errorOf(await call(plain, "fb_rename", { path: p("/r/new.txt"), newName: "NEW.txt" })).kind,
    ).toBe("invalid_name");
  });

  it("does not overwrite without the user's choice", async () => {
    await call(plain, "fb_write_file", { path: p("/r/other.txt"), content: "o" });
    expect(
      errorOf(await call(plain, "fb_rename", { path: p("/r/other.txt"), newName: "new.txt" })).kind,
    ).toBe("conflict");
    expect(await read(plain, p("/r/new.txt"))).toBe("r");
  });
});

describe("fb_copy and fb_move", () => {
  it("copies into a folder that does not exist yet (parents are created)", async () => {
    const out = ok<{ succeeded: unknown[]; createdFolders: string[] }>(
      await call(plain, "fb_copy", {
        items: [{ path: p("/w/new.txt"), toPath: p("/c/deep/new.txt") }],
      }),
    );
    expect(out.succeeded).toHaveLength(1);
    expect(out.createdFolders).toEqual([p("/c"), p("/c/deep")]);
    expect(await read(plain, p("/c/deep/new.txt"))).toBe("こんにちは\n");
  });

  it("copy overwrite goes through a temporary name, the original stays", async () => {
    await call(plain, "fb_write_file", { path: p("/c/target.txt"), content: "old target" });
    next = { action: "accept", content: { choice: "overwrite" } };
    ok(
      await call(asking, "fb_copy", {
        items: [{ path: p("/w/new.txt"), toPath: p("/c/target.txt") }],
      }),
    );
    expect(await read(plain, p("/c/target.txt"))).toBe("こんにちは\n");
    expect(await read(plain, p("/w/new.txt"))).toBe("こんにちは\n");
    expect((await names(plain, p("/c"))).some((n) => n.includes(".mcp-tmp-"))).toBe(false);
  });

  it("does not offer overwrite when the destination is a folder", async () => {
    next = { action: "accept", content: { choice: "overwrite" } };
    const before = asking.asked.length;
    const out = ok<{ status: string; cancelReason: string }>(
      await call(asking, "fb_copy", { items: [{ path: p("/w"), toPath: p("/c/deep") }] }),
    );
    // "overwrite" was not among the choices, so the answer is invalid: nothing happens.
    expect(out).toMatchObject({ status: "cancelled", cancelReason: "invalid_response" });
    expect(choiceOf(asking, before)).toMatchObject({
      enum: ["cancel", "rename"],
    });
  });

  it("rejects overlapping items in one call", async () => {
    const err = errorOf(
      await call(plain, "fb_copy", {
        items: [
          { path: p("/w/new.txt"), toPath: p("/c/x") },
          { path: p("/w/keep.txt"), toPath: p("/c/x/y") },
        ],
      }),
    );
    expect(err.kind).toBe("invalid_argument");
  });

  it("moves a file within the source", async () => {
    await call(plain, "fb_write_file", { path: p("/m/a.txt"), content: "move me" });
    const out = ok<{ succeeded: { to: string }[] }>(
      await call(plain, "fb_move", { items: [{ path: p("/m/a.txt"), toPath: p("/m/sub/a.txt") }] }),
    );
    expect(out.succeeded[0]?.to).toBe(p("/m/sub/a.txt"));
    expect(await names(plain, p("/m"))).toEqual(["sub"]);
  });

  it("refuses to move into itself", async () => {
    expect(
      errorOf(await call(plain, "fb_move", { items: [{ path: p("/m"), toPath: p("/m/sub/m") }] }))
        .kind,
    ).toBe("invalid_argument");
  });
});

describe("writes to another source (design §6.2.8)", () => {
  const item = {
    source: "fixtures",
    path: "/docs/hello.txt",
    toSource: "scratch",
    toPath: p("/x/hello.txt"),
  };

  it("strict without elicitation: confirmation_required, nothing written", async () => {
    const err = errorOf(await call(plain, "fb_copy", { items: [item] }));
    expect(err.kind).toBe("confirmation_required");
    expect(err.details).toMatchObject({ reason: ["cross_source"], alternatives: [] });
    expect(errorOf(await call(plain, "fb_get_info", { path: p("/x/hello.txt") })).kind).toBe(
      "not_found",
    );
  });

  it("with elicitation: a yes/no approval, and the message shows escaped paths", async () => {
    next = { action: "accept", content: { confirm: false } };
    const before = asking.asked.length;
    const declined = ok<{ status: string; cancelReason: string }>(
      await call(asking, "fb_copy", { items: [item] }),
    );
    expect(declined).toMatchObject({ status: "cancelled", cancelReason: "unconfirmed" });
    const params = asking.asked[before] as {
      message: string;
      requestedSchema: { properties: Record<string, unknown> };
    };
    expect(params.requestedSchema.properties.confirm).toMatchObject({
      type: "boolean",
      default: false,
    });
    expect(params.message).toContain('fixtures:"/docs/hello.txt"');
    expect(params.message).toContain(`scratch:"${p("/x/hello.txt")}"`);

    next = { action: "accept", content: { confirm: true } };
    const done = ok<{ status: string; decidedBy: string }>(
      await call(asking, "fb_copy", { items: [item] }),
    );
    expect(done).toMatchObject({ status: "completed", decidedBy: "user" });
    expect(await read(plain, p("/x/hello.txt"))).toContain(
      "Hello from filebrowser-quantum-mcp fixtures.",
    );
  });
});

describe("fb_archive and fb_unarchive", () => {
  it("archives a folder and extracts it into a new folder", async () => {
    const zip = ok<{ path: string }>(
      await call(plain, "fb_archive", { paths: [p("/w")], toPath: p("/arc/w.zip") }),
    );
    expect(zip.path).toBe(p("/arc/w.zip"));
    const out = ok<{ path: string; createdFolders: string[] }>(
      await call(plain, "fb_unarchive", { path: p("/arc/w.zip"), toPath: p("/arc/out") }),
    );
    expect(out.path).toBe(p("/arc/out"));
    expect(out.createdFolders).toContain(p("/arc/out"));
    const listed = await names(plain, p("/arc/out"));
    expect(listed.length).toBeGreaterThan(0);
  });

  it("never extracts into an existing folder; rename extracts into name(1)", async () => {
    expect(
      errorOf(await call(plain, "fb_unarchive", { path: p("/arc/w.zip"), toPath: p("/arc/out") }))
        .kind,
    ).toBe("conflict");
    const out = ok<{ path: string }>(
      await call(plain, "fb_unarchive", {
        path: p("/arc/w.zip"),
        toPath: p("/arc/out"),
        onConflict: "rename",
      }),
    );
    expect(out.path).toBe(p("/arc/out(1)"));
  });

  it("validates format and extension", async () => {
    expect(
      errorOf(await call(plain, "fb_archive", { paths: [p("/w")], toPath: p("/arc/x.rar") })).kind,
    ).toBe("invalid_argument");
    expect(
      errorOf(
        await call(plain, "fb_archive", {
          paths: [p("/w")],
          toPath: p("/arc/x.zip"),
          compression: 5,
        }),
      ).kind,
    ).toBe("invalid_argument");
    expect(
      errorOf(await call(plain, "fb_archive", { paths: [p("/w")], toPath: p("/w/self.zip") })).kind,
    ).toBe("invalid_argument");
  });

  it("writes tar.gz for .tgz (format is always sent)", async () => {
    const out = ok<{ path: string }>(
      await call(plain, "fb_archive", { paths: [p("/w/new.txt")], toPath: p("/arc/n.tgz") }),
    );
    const headers = { Authorization: `Bearer ${base.FILEBROWSER_TOKEN}` };
    const res = await fetch(
      `${base.FILEBROWSER_URL}/api/resources/download?source=scratch&file=${encodeURIComponent(out.path)}`,
      { headers },
    );
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([bytes[0], bytes[1]]).toEqual([0x1f, 0x8b]); // gzip magic, not "PK"
  });
});
