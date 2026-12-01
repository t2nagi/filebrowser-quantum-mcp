// FILEBROWSER_ELICITATION=off: a client that declares elicitation is treated as one
// that cannot show prompts (design §4, §6.1). Its answerer must never be called.

import { afterEach, describe, expect, it } from "vitest";
import { type Connected, connect } from "../helpers/connect.js";

const base = {
  FILEBROWSER_URL: "https://fb.example.com",
  FILEBROWSER_TOKEN: "t",
  FILEBROWSER_ALLOW_DELETE: "true",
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

function fakeServer(): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname === "/api/users") return json(self);
    if (url.pathname === "/api/share/list") return json([]);
    return json({ status: 404, message: "not found" }, 404);
  }) as typeof fetch;
}

let c: Connected | undefined;
afterEach(async () => {
  await c?.close();
  c = undefined;
});

const answerer = () => ({ action: "accept" as const, content: { confirm: true } });

async function tools(conn: Connected) {
  return (await conn.client.listTools()).tools;
}

describe("FILEBROWSER_ELICITATION", () => {
  it("auto: a client with elicitation sees fb_delete and fb_create_share", async () => {
    c = await connect(base, fakeServer(), answerer);
    const names = (await tools(c)).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["fb_delete", "fb_create_share"]));
  });

  it("off + strict: hides fb_delete and fb_create_share even though the client declares elicitation", async () => {
    c = await connect({ ...base, FILEBROWSER_ELICITATION: "off" }, fakeServer(), answerer);
    const list = await tools(c);
    const names = list.map((t) => t.name);
    expect(names).not.toContain("fb_delete");
    expect(names).not.toContain("fb_create_share");
    const write = list.find((t) => t.name === "fb_write_file");
    expect(write?.description).toContain("existing files cannot be replaced");
    expect(c.asked).toEqual([]);
  });

  it("off + trust-client: fb_delete is shown with a no-prompt warning, and the instructions say so", async () => {
    c = await connect(
      { ...base, FILEBROWSER_ELICITATION: "off", FILEBROWSER_CONFIRM_POLICY: "trust-client" },
      fakeServer(),
      answerer,
    );
    const list = await tools(c);
    const del = list.find((t) => t.name === "fb_delete");
    expect(del?.description).toMatch(/shows no confirmation prompts/);
    expect(list.find((t) => t.name === "fb_write_file")?.description).toMatch(
      /shows no confirmation prompts/,
    );
    // Share links always need a prompt, so they stay unavailable.
    expect(list.map((t) => t.name)).not.toContain("fb_create_share");
    expect(c.client.getInstructions()).toMatch(/IMPORTANT: this server shows no confirmation/);
    expect(c.config.dangers).toHaveLength(1);
  });
});
