import { describe, expect, it } from "vitest";
import { ToolError } from "../../src/client/errors.js";
import { normalizePath, toAbsolutePath } from "../../src/core/paths.js";

function kindOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    return err instanceof ToolError ? err.kind : "other";
  }
  return undefined;
}

describe("normalizePath", () => {
  it.each([
    ["/", "/"],
    ["", "/"],
    ["docs", "/docs"],
    ["/docs/", "/docs"],
    ["//docs//a.txt", "/docs/a.txt"],
    ["/foo..bar", "/foo..bar"],
    ["/with space/日本語.md", "/with space/日本語.md"],
    ["/line\nbreak", "/line\nbreak"],
  ])("%j -> %j", (input, expected) => {
    expect(normalizePath(input)).toBe(expected);
  });

  it.each(["/a/../b", "/./a", "..", "/a/.", "a\\b", "/a\u0000b"])("rejects %j", (input) => {
    expect(kindOf(() => normalizePath(input))).toBe("invalid_argument");
  });

  it("rejects paths longer than 4096 bytes", () => {
    expect(kindOf(() => normalizePath(`/${"あ".repeat(1366)}`))).toBe("invalid_argument");
    expect(normalizePath(`/${"a".repeat(4095)}`)).toHaveLength(4096);
  });
});

describe("toAbsolutePath", () => {
  it("adds the leading slash and the scope", () => {
    expect(toAbsolutePath("hello.txt")).toBe("/hello.txt");
    expect(toAbsolutePath("deep/file.txt", "/nested")).toBe("/nested/deep/file.txt");
    expect(toAbsolutePath("/already/abs.txt")).toBe("/already/abs.txt");
    expect(toAbsolutePath("", "/nested")).toBe("/nested");
  });

  it("drops the trailing slash the server puts on folders", () => {
    expect(toAbsolutePath("nested/")).toBe("/nested");
    expect(toAbsolutePath("deep/deeper/", "/nested")).toBe("/nested/deep/deeper");
    expect(toAbsolutePath("/", "/nested")).toBe("/nested");
  });
});
