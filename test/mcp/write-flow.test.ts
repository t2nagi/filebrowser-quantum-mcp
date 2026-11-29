// Write flow paths that need a fake server: a write whose result is unknown.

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

/** A server where reads work and every POST hangs until the client gives up. */
function hangingWrites(): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname === "/api/users") return json(self);
    if (url.pathname === "/api/share/list") return json([]);
    if (init?.method === "POST") {
      return new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      });
    }
    if (url.pathname === "/api/resources" && url.searchParams.get("path") === "/") {
      return json({
        name: "/",
        type: "directory",
        size: 0,
        modified: "2026-01-01T00:00:00Z",
        files: [],
        folders: [],
      });
    }
    return json({ status: 404, message: "not found" }, 404);
  }) as typeof fetch;
}

let c: Connected | undefined;
afterEach(async () => {
  await c?.close();
  c = undefined;
});

describe("a write whose result is unknown (design §5.4)", () => {
  it("says it may have completed, and reports it once on the next result", async () => {
    c = await connect(env, hangingWrites());
    const err = errorOf(await call(c, "fb_write_file", { path: "/new.txt", content: "x" }));
    expect(err.kind).toBe("timeout");
    expect(err.message).toMatch(/probably completed/);
    expect(err.details).toMatchObject({
      sent: true,
      plannedOperations: [{ toSource: "files", to: "/new.txt" }],
    });
    expect(c.logs.join("")).toMatch(
      /WARN fb_write_file: the request was sent but its result is unknown/,
    );

    const next = ok<{ previousOperation?: { tool: string; outcome: string } }>(
      await call(c, "fb_list_dir", {}),
    );
    expect(next.previousOperation).toMatchObject({
      tool: "fb_write_file",
      outcome: "unknown",
      sent: true,
    });
    const again = ok<{ previousOperation?: unknown }>(await call(c, "fb_list_dir", {}));
    expect(again.previousOperation).toBeUndefined();
  });
});
