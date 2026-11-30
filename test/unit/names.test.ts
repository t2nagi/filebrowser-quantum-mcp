import { describe, expect, it } from "vitest";
import { buildSchema, judge } from "../../src/core/confirm.js";
import { displayPath, displaySource } from "../../src/core/display.js";
import {
  alternativeNames,
  checkNewName,
  splitExtension,
  temporaryName,
} from "../../src/core/names.js";

describe("checkNewName (design §5.2)", () => {
  it.each([
    "report.txt",
    "日本語　ファイル.md", // full-width space is allowed
    "a b",
    ".env",
    "foo..bar",
    "con-notes.txt",
    "COM10",
  ])("accepts %j", (name) => {
    expect(checkNewName(name)).toBeUndefined();
  });

  it.each([
    ["", "empty"],
    [".", "dot_name"],
    ["..", "dot_name"],
    ["a:b", "forbidden_character"],
    ["a?b", "forbidden_character"],
    ['a"b', "forbidden_character"],
    ["a\nb", "control_character"],
    ["a\tb", "control_character"],
    ["a\u0085b", "control_character"],
    ["report‮fdp.exe", "invisible_character"],
    ["a​b", "invisible_character"],
    ["a b", "invisible_character"],
    ["CON", "reserved_name"],
    ["con.txt", "reserved_name"],
    ["NUL.tar.gz", "reserved_name"],
    ["COM¹", "reserved_name"],
    ["lpt9.log", "reserved_name"],
    ["name ", "trailing_space_or_dot"],
    ["name.", "trailing_space_or_dot"],
    ["あ".repeat(86), "too_long"], // 258 bytes
  ])("rejects %j (%s)", (name, rule) => {
    expect(checkNewName(name)).toBe(rule);
  });

  it("accepts exactly 255 bytes", () => {
    expect(checkNewName("a".repeat(255))).toBeUndefined();
    expect(checkNewName("a".repeat(256))).toBe("too_long");
  });
});

describe("alternative and temporary names (design §6.2.5, §6.2.9)", () => {
  const first = (name: string, style: "file" | "folder" = "file") =>
    alternativeNames(name, style).next().value;

  it("numbers before the extension, keeps double extensions and dot files", () => {
    expect(first("report.txt")).toBe("report(1).txt");
    expect(first("report(1).txt")).toBe("report(2).txt");
    expect(first("archive.tar.gz")).toBe("archive(1).tar.gz");
    expect(first(".env")).toBe(".env(1)");
    expect(first("photos.2024", "folder")).toBe("photos.2024(1)");
  });

  it("stops at 1000", () => {
    expect([...alternativeNames("a.txt", "file")]).toHaveLength(1000);
  });

  it("keeps the first character and the extension in temporary names", () => {
    expect(temporaryName("report.txt")).toMatch(/^report\.mcp-tmp-[0-9a-f]{16}\.txt$/);
    expect(temporaryName(".env")).toMatch(/^\.env\.mcp-tmp-[0-9a-f]{16}$/);
    expect(temporaryName("a.tar.gz")).toMatch(/^a\.mcp-tmp-[0-9a-f]{16}\.tar\.gz$/);
    const long = temporaryName(`${"あ".repeat(80)}.txt`);
    expect(Buffer.byteLength(long, "utf8")).toBeLessThanOrEqual(255);
    expect(checkNewName(long)).toBeUndefined();
  });

  it("splits extensions", () => {
    expect(splitExtension("a.b.c")).toEqual(["a.b", ".c"]);
    expect(splitExtension("noext")).toEqual(["noext", ""]);
  });
});

describe("displayPath (design §5.7)", () => {
  it("makes control, bidi and quote-like characters visible", () => {
    expect(displayPath("files", "/a\nb.txt")).toBe('files:"/a\\u{000A}b.txt"');
    expect(displayPath("files", "/report‮fdp.exe")).toBe('files:"/report\\u{202E}fdp.exe"');
    expect(displayPath("files", '/say "hi"→x')).toBe('files:"/say \\"hi\\"\\u{2192}x"');
    expect(displayPath("files", "/全角　空白")).toBe('files:"/全角\\u{3000}空白"');
  });

  it("escapes and quotes source names on their own", () => {
    expect(displaySource("files")).toBe('"files"');
    expect(displaySource('a"b\nc')).toBe('"a\\"b\\u{000A}c"');
  });

  it("cannot forge a new line or a fake arrow", () => {
    const shown = displayPath("files", '/a.txt\n   To: files:"/evil"');
    expect(shown).not.toContain("\n");
    expect(shown.startsWith('files:"/a.txt\\u{000A}')).toBe(true);
  });

  it("shortens long paths in the middle, keeping the first folder and the file name", () => {
    const path = `/top/${"x".repeat(60)}/${"y".repeat(60)}/final-name.txt`;
    const shown = displayPath("s", path);
    expect(shown.length).toBeLessThanOrEqual(130);
    expect(shown).toContain("/top/…/final-name.txt");
  });
});

describe("judging the user's answer (design §6.2.4)", () => {
  const q = {
    message: "m",
    choices: ["cancel", "rename", "overwrite"] as ("cancel" | "rename" | "overwrite")[],
  };

  it("orders choices cancel-first with default cancel", () => {
    const schema = buildSchema(q);
    expect(schema.properties.choice).toMatchObject({
      enum: ["cancel", "rename", "overwrite"],
      default: "cancel",
    });
    expect(schema.required).toEqual(["choice"]);
    const yesNo = buildSchema({ message: "m", confirmDescription: "Approve" });
    expect(yesNo.properties.confirm).toMatchObject({ type: "boolean", default: false });
  });

  it("runs only on an exact accept", () => {
    expect(judge(q, { action: "accept", content: { choice: "overwrite" } })).toEqual({
      ok: true,
      choice: "overwrite",
    });
    expect(judge(q, { action: "accept", content: { choice: "cancel" } })).toMatchObject({
      ok: false,
      reason: "unconfirmed",
    });
    expect(judge(q, { action: "accept", content: { choice: "OVERWRITE" } })).toMatchObject({
      ok: false,
      reason: "invalid_response",
    });
    expect(judge(q, { action: "accept", content: {} })).toMatchObject({
      ok: false,
      reason: "invalid_response",
    });
    expect(judge(q, { action: "decline" })).toMatchObject({ ok: false, reason: "declined" });
    expect(judge(q, { action: "cancel" })).toMatchObject({ ok: false, reason: "dismissed" });
    const both = { ...q, confirmDescription: "Approve" };
    expect(
      judge(both, { action: "accept", content: { choice: "rename", confirm: false } }),
    ).toMatchObject({ ok: false, reason: "unconfirmed" });
    expect(
      judge(both, { action: "accept", content: { choice: "rename", confirm: "true" } }),
    ).toMatchObject({ ok: false, reason: "invalid_response" });
  });

  it("does not accept overwrite when it was not offered", () => {
    const noOverwrite = { message: "m", choices: ["cancel", "rename"] as ("cancel" | "rename")[] };
    expect(
      judge(noOverwrite, { action: "accept", content: { choice: "overwrite" } }),
    ).toMatchObject({ ok: false, reason: "invalid_response" });
  });
});
