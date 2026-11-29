import { describe, expect, it } from "vitest";
import { ToolError } from "../../src/client/errors.js";
import { buildQuery, type FetchLike, HttpClient } from "../../src/client/http.js";
import { createLogger } from "../../src/log.js";

const lines: string[] = [];
const log = createLogger("debug", (l) => lines.push(l));

function client(fetchImpl: FetchLike) {
  return new HttpClient("https://fb.example.com/sub", "secret-token", 1000, log, fetchImpl);
}

async function failure(p: Promise<unknown>): Promise<ToolError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ToolError) return err;
    throw err;
  }
  throw new Error("expected a failure");
}

describe("buildQuery", () => {
  it("uses encodeURIComponent (spaces are %20, not +)", () => {
    expect(buildQuery({ path: "/a b+c&d#e", n: 1, skip: undefined, t: ["x", "y"] })).toBe(
      "?path=%2Fa%20b%2Bc%26d%23e&n=1&t=x&t=y",
    );
  });
});

describe("HttpClient", () => {
  it("sends the token in the Authorization header only, and never follows redirects", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const c = client(async (url, init) => {
      seen = { url, init };
      return new Response("[]", { status: 200 });
    });
    await c.json({ method: "GET", path: "/api/x", query: { path: "/a" } });
    expect(seen?.url).toBe("https://fb.example.com/sub/api/x?path=%2Fa");
    expect(seen?.url).not.toContain("secret-token");
    const headers = (seen?.init.headers ?? {}) as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer secret-token");
    expect(seen?.init.redirect).toBe("manual");
    expect(lines.join("")).not.toContain("secret-token");
    expect(lines.join("")).not.toContain("%2Fa");
  });

  it("turns 3xx into unexpected_redirect without the query of Location", async () => {
    const c = client(
      async () =>
        new Response(null, { status: 302, headers: { location: "https://sso.example/login?x=1" } }),
    );
    const err = await failure(c.request({ method: "GET", path: "/api/x" }));
    expect(err.kind).toBe("unexpected_redirect");
    expect(err.details).toEqual({ location: "https://sso.example/login" });
  });

  it("stops reading at the size cap", async () => {
    const c = client(async () => new Response("x".repeat(2000), { status: 200 }));
    const err = await failure(c.request({ method: "GET", path: "/api/x", maxBytes: 1000 }));
    expect(err.kind).toBe("too_large");
  });

  it("maps HTTP errors with the server message", async () => {
    const c = client(
      async () =>
        new Response('{"status":403,"message":"source name not found: x"}', { status: 403 }),
    );
    expect((await failure(c.request({ method: "GET", path: "/api/x" }))).kind).toBe(
      "source_not_found",
    );
  });

  it("reports timeouts and network errors", async () => {
    const slow = client(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    expect(
      (await failure(slow.request({ method: "GET", path: "/api/x", timeoutMs: 20 }))).kind,
    ).toBe("timeout");
    const down = client(async () => {
      throw new TypeError("fetch failed");
    });
    expect((await failure(down.request({ method: "GET", path: "/api/x" }))).kind).toBe(
      "network_error",
    );
  });

  it("includes the underlying cause and tells connect failures from broken responses", async () => {
    const refused = client(async () => {
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:443"), {
          code: "ECONNREFUSED",
        }),
      });
    });
    const err1 = await failure(refused.request({ method: "GET", path: "/api/x" }));
    expect(err1.kind).toBe("network_error");
    expect(err1.details).toMatchObject({ phase: "connect" });
    expect(String(err1.details?.cause)).toContain("ECONNREFUSED");

    const broken = client(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("[{"));
              controller.error(
                new TypeError("terminated", { cause: new Error("other side closed") }),
              );
            },
          }),
          { status: 200 },
        ),
    );
    const err2 = await failure(broken.request({ method: "GET", path: "/api/x" }));
    expect(err2.kind).toBe("network_error");
    expect(err2.status).toBe(200);
    expect(err2.details).toMatchObject({ phase: "read_body" });
    expect(String(err2.details?.cause)).toContain("other side closed");
    expect(lines.join("")).not.toContain("secret-token");
  });

  it("reports cancellation by the MCP client", async () => {
    const ac = new AbortController();
    const c = client(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const p = c.request({ method: "GET", path: "/api/x", signal: ac.signal });
    ac.abort();
    expect((await failure(p)).kind).toBe("cancelled");
  });
});
