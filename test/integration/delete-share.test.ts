// fb_delete and the share tools against the dev FileBrowser, in a unique scratch folder.

import type { ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Connected, call, connect, errorOf, ok } from "../helpers/connect.js";

const base = {
  FILEBROWSER_URL: process.env.FILEBROWSER_URL,
  FILEBROWSER_TOKEN: process.env.FILEBROWSER_TOKEN,
  FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS: process.env.FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS,
  FILEBROWSER_DEFAULT_SOURCE: "scratch",
  FILEBROWSER_WRITABLE_SOURCES: "scratch",
  FILEBROWSER_ALLOW_DELETE: "true",
  FILEBROWSER_ALLOW_SHARE: "true",
};
const ROOT = `/mcp-del-share-test-${process.pid}-${Date.now()}`;
const p = (rel: string) => `${ROOT}${rel}`;

let plain: Connected;
let asking: Connected;
let next: ElicitResult = { action: "cancel" };

async function exists(path: string): Promise<boolean> {
  const r = await call(plain, "fb_get_info", { path });
  return !r.isError;
}

beforeAll(async () => {
  plain = await connect(base);
  asking = await connect(base, undefined, () => next);
  ok(await call(asking, "fb_create_folder", { path: ROOT }));
});

afterAll(async () => {
  // Remove any share links left by the tests, then the folder.
  const headers = { Authorization: `Bearer ${base.FILEBROWSER_TOKEN}` };
  const list = (await (
    await fetch(`${base.FILEBROWSER_URL}/api/share/list`, { headers })
  ).json()) as {
    hash: string;
    path: string;
  }[];
  for (const s of list ?? []) {
    if (s.path?.startsWith(ROOT)) {
      await fetch(`${base.FILEBROWSER_URL}/api/share?hash=${encodeURIComponent(s.hash)}`, {
        method: "DELETE",
        headers,
      });
    }
  }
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

describe("tool visibility (design §6.1)", () => {
  it("hides fb_delete and fb_create_share from a client without elicitation (strict)", async () => {
    const names = (await plain.client.listTools()).tools.map((t) => t.name);
    expect(names).not.toContain("fb_delete");
    expect(names).not.toContain("fb_create_share");
    expect(names).toContain("fb_list_shares");
    const write = (await plain.client.listTools()).tools.find((t) => t.name === "fb_write_file");
    expect(write?.description).toContain("existing files cannot be replaced");
  });

  it("shows them to a client with elicitation", async () => {
    const names = (await asking.client.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(["fb_delete", "fb_create_share", "fb_delete_share", "fb_list_shares"]),
    );
  });

  it("still refuses a hidden tool called anyway (the handler decides)", async () => {
    await call(plain, "fb_write_file", { path: p("/hidden-call.txt"), content: "x" });
    const result = await call(plain, "fb_delete", { items: [{ path: p("/hidden-call.txt") }] });
    expect(result.isError).toBe(true);
    expect(await exists(p("/hidden-call.txt"))).toBe(true);
  });
});

describe("fb_delete", () => {
  it("asks yes/no with a fixed warning; declining deletes nothing", async () => {
    await call(asking, "fb_write_file", { path: p("/d/a.txt"), content: "a" });
    next = { action: "decline" };
    const before = asking.asked.length;
    const out = ok<{ status: string; cancelReason: string }>(
      await call(asking, "fb_delete", { items: [{ path: p("/d") }] }),
    );
    expect(out).toMatchObject({ status: "cancelled", cancelReason: "declined" });
    const params = asking.asked[before] as {
      message: string;
      requestedSchema: { properties: Record<string, unknown> };
    };
    expect(params.requestedSchema.properties.confirm).toMatchObject({
      type: "boolean",
      default: false,
    });
    expect(params.message).toContain("cannot be undone");
    expect(params.message).toContain(`scratch:"${p("/d")}"`);
    expect(await exists(p("/d/a.txt"))).toBe(true);
  });

  it("deletes after a yes, and reports missing items without sending them", async () => {
    next = { action: "accept", content: { confirm: true } };
    const out = ok<{
      status: string;
      succeeded: { path: string }[];
      failed: { path: string; kind: string }[];
    }>(await call(asking, "fb_delete", { items: [{ path: p("/d") }, { path: p("/nope") }] }));
    expect(out.status).toBe("partial");
    expect(out.succeeded).toEqual([{ source: "scratch", path: p("/d") }]);
    expect(out.failed[0]).toMatchObject({ path: p("/nope"), kind: "not_found" });
    expect(await exists(p("/d"))).toBe(false);
  });

  it("refuses the root and overlapping items", async () => {
    expect(errorOf(await call(asking, "fb_delete", { items: [{ path: "/" }] })).kind).toBe(
      "invalid_argument",
    );
    expect(
      errorOf(await call(asking, "fb_delete", { items: [{ path: p("/x") }, { path: p("/x/y") }] }))
        .kind,
    ).toBe("invalid_argument");
  });

  it("refuses sources that are not writable", async () => {
    expect(
      errorOf(
        await call(asking, "fb_delete", { items: [{ source: "fixtures", path: "/README.md" }] }),
      ).kind,
    ).toBe("read_only");
  });
});

describe("FILEBROWSER_ELICITATION=off (design §4)", () => {
  it("strict: fb_delete is hidden and refuses, even though the client supports prompts", async () => {
    const off = await connect({ ...base, FILEBROWSER_ELICITATION: "off" }, undefined, () => ({
      action: "accept",
      content: { confirm: true },
    }));
    try {
      expect((await off.client.listTools()).tools.map((t) => t.name)).not.toContain("fb_delete");
      await call(asking, "fb_write_file", { path: p("/off-strict.txt"), content: "x" });
      const result = await call(off, "fb_delete", { items: [{ path: p("/off-strict.txt") }] });
      expect(result.isError).toBe(true);
      expect(off.asked).toEqual([]);
      expect(await exists(p("/off-strict.txt"))).toBe(true);
    } finally {
      await off.close();
    }
  });

  it("trust-client: deletes only on a second call with the approval code (design §6.2.7)", async () => {
    const off = await connect(
      { ...base, FILEBROWSER_ELICITATION: "off", FILEBROWSER_CONFIRM_POLICY: "trust-client" },
      undefined,
      () => ({ action: "decline" }),
    );
    try {
      await call(asking, "fb_write_file", { path: p("/off-trust.txt"), content: "x" });
      await call(asking, "fb_write_file", { path: p("/off-other.txt"), content: "y" });
      const items = [{ path: p("/off-trust.txt") }];

      // Step 1: nothing is deleted; a code and the plan come back.
      const first = errorOf(await call(off, "fb_delete", { items }));
      expect(first.kind).toBe("confirmation_required");
      const details = first.details as {
        approvalCode: string;
        plan: { action: string; path: string }[];
      };
      expect(details.plan).toEqual([
        expect.objectContaining({ action: "delete", source: "scratch", path: p("/off-trust.txt") }),
      ]);
      expect(await exists(p("/off-trust.txt"))).toBe(true);

      // The code does not work for other items.
      const other = errorOf(
        await call(off, "fb_delete", {
          items: [{ path: p("/off-other.txt") }],
          approvalCode: details.approvalCode,
        }),
      );
      expect(other.kind).toBe("confirmation_required");
      expect(await exists(p("/off-other.txt"))).toBe(true);

      // Step 2 with a fresh code and the same arguments: deleted.
      const again = errorOf(await call(off, "fb_delete", { items }));
      const code = (again.details as { approvalCode: string }).approvalCode;
      const out = ok<{ status: string; decidedBy: string }>(
        await call(off, "fb_delete", { items, approvalCode: code }),
      );
      expect(out).toMatchObject({ status: "completed", decidedBy: "policy" });
      expect(off.asked).toEqual([]);
      expect(await exists(p("/off-trust.txt"))).toBe(false);
    } finally {
      await off.close();
    }
  });

  it("trust-client: an overwrite also needs the approval code, bound to the content", async () => {
    const off = await connect({
      ...base,
      FILEBROWSER_CONFIRM_POLICY: "trust-client",
    });
    try {
      await call(asking, "fb_write_file", { path: p("/off-over.txt"), content: "old" });
      // Without a prompt, only a file read in full can be overwritten (design §6.2.6).
      ok(await call(off, "fb_read_file", { path: p("/off-over.txt") }));
      const args = { path: p("/off-over.txt"), content: "new", onConflict: "overwrite" };
      const first = errorOf(await call(off, "fb_write_file", args));
      expect(first.kind).toBe("confirmation_required");
      const details = first.details as {
        approvalCode: string;
        plan: { action: string; to: string }[];
      };
      expect(details.plan).toEqual([
        expect.objectContaining({ action: "overwrite", to: p("/off-over.txt") }),
      ]);

      // Different content with the same code: refused, nothing written.
      expect(
        errorOf(
          await call(off, "fb_write_file", {
            ...args,
            content: "other",
            approvalCode: details.approvalCode,
          }),
        ).kind,
      ).toBe("confirmation_required");
      const before = ok<{ content: string }>(
        await call(off, "fb_read_file", { path: p("/off-over.txt") }),
      );
      expect(before.content).toBe("old");

      const code = (
        errorOf(await call(off, "fb_write_file", args)).details as { approvalCode: string }
      ).approvalCode;
      const out = ok<{ status: string; decidedBy: string }>(
        await call(off, "fb_write_file", { ...args, approvalCode: code }),
      );
      expect(out).toMatchObject({ status: "completed", decidedBy: "policy" });
      const after = ok<{ content: string }>(
        await call(off, "fb_read_file", { path: p("/off-over.txt") }),
      );
      expect(after.content).toBe("new");
    } finally {
      await off.close();
    }
  });
});

describe("share tools", () => {
  it("refuses folders and archives without FILEBROWSER_ALLOW_FOLDER_SHARE", async () => {
    await call(asking, "fb_create_folder", { path: p("/s") });
    const args = { expiresIn: { value: 1, unit: "hours" } };
    expect(errorOf(await call(asking, "fb_create_share", { path: p("/s"), ...args })).kind).toBe(
      "invalid_argument",
    );
    await call(asking, "fb_archive", { paths: [p("/s")], toPath: p("/s.zip") });
    expect(
      errorOf(await call(asking, "fb_create_share", { path: p("/s.zip"), ...args })).kind,
    ).toBe("invalid_argument");
  });

  it("refuses expiries beyond FILEBROWSER_MAX_SHARE_DAYS", async () => {
    await call(asking, "fb_write_file", { path: p("/share.txt"), content: "public" });
    const err = errorOf(
      await call(asking, "fb_create_share", {
        path: p("/share.txt"),
        expiresIn: { value: 8, unit: "days" },
      }),
    );
    expect(err.kind).toBe("invalid_argument");
  });

  it("creates after a yes, lists by id without hash or URL, and deletes by id", async () => {
    next = { action: "accept", content: { confirm: true } };
    const before = asking.asked.length;
    const created = ok<{ status: string; id: string; shareURL: string; expires: string }>(
      await call(asking, "fb_create_share", {
        path: p("/share.txt"),
        expiresIn: { value: 2, unit: "hours" },
        downloadsLimit: 3,
      }),
    );
    expect(created.status).toBe("completed");
    expect(created.id).toMatch(/^share_[0-9a-f]{12}$/);
    expect(created.shareURL).toContain("/share");
    expect(Date.parse(created.expires) - Date.now()).toBeGreaterThan(60 * 60 * 1000);
    const message = (asking.asked[before] as { message: string }).message;
    expect(message).toContain(`scratch:"${p("/share.txt")}"`);
    expect(message).toContain("Download limit: 3");

    const listed = await call(asking, "fb_list_shares");
    const text = JSON.stringify(listed.structuredContent);
    expect(text).not.toContain(created.shareURL);
    const shares = ok<{ shares: { id: string; path: string; downloadsLimit: number }[] }>(
      listed,
    ).shares;
    expect(shares).toContainEqual(
      expect.objectContaining({ id: created.id, path: p("/share.txt"), downloadsLimit: 3 }),
    );

    expect(ok(await call(asking, "fb_delete_share", { id: created.id }))).toEqual({
      id: created.id,
      deleted: true,
    });
    expect(errorOf(await call(asking, "fb_delete_share", { id: created.id })).kind).toBe(
      "not_found",
    );
    expect(errorOf(await call(asking, "fb_delete_share", { id: "share_000000000000" })).kind).toBe(
      "not_found",
    );
  });

  it("declining creates nothing", async () => {
    next = { action: "accept", content: { confirm: false } };
    const out = ok<{ status: string }>(
      await call(asking, "fb_create_share", {
        path: p("/share.txt"),
        expiresIn: { value: 1, unit: "hours" },
      }),
    );
    expect(out.status).toBe("cancelled");
    const shares = ok<{ shares: { path: string }[] }>(await call(asking, "fb_list_shares")).shares;
    expect(shares.some((s) => s.path === p("/share.txt"))).toBe(false);
  });

  it("asks before writing into a shared location (design §6.2.8)", async () => {
    next = { action: "accept", content: { confirm: true } };
    const share = ok<{ id: string }>(
      await call(asking, "fb_create_share", {
        path: p("/share.txt"),
        expiresIn: { value: 1, unit: "hours" },
      }),
    );
    // Without elicitation (strict): replacing the shared file is refused, with both reasons.
    const err = errorOf(
      await call(plain, "fb_write_file", {
        path: p("/share.txt"),
        content: "new",
        onConflict: "overwrite",
      }),
    );
    expect(err.kind).toBe("confirmation_required");
    expect([...((err.details?.reason ?? []) as string[])].sort()).toEqual([
      "overwrite",
      "shared_destination",
    ]);

    // With elicitation: one screen with the choice and the approval, and a warning line.
    next = { action: "accept", content: { choice: "overwrite", confirm: true } };
    const before = asking.asked.length;
    const out = ok<{ status: string }>(
      await call(asking, "fb_write_file", {
        path: p("/share.txt"),
        content: "new",
        onConflict: "overwrite",
      }),
    );
    expect(out.status).toBe("completed");
    const params = asking.asked[before] as {
      message: string;
      requestedSchema: { required: string[] };
    };
    expect(params.requestedSchema.required.sort()).toEqual(["choice", "confirm"]);
    expect(params.message).toContain("share link");
    await call(asking, "fb_delete_share", { id: share.id });
  });
});
