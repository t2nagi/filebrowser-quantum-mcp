import { describe, expect, it } from "vitest";
import { sliceUtf8 } from "../../src/core/text.js";

const buf = (s: string) => Buffer.from(s, "utf8");

describe("sliceUtf8", () => {
  it("returns everything when it fits", () => {
    expect(sliceUtf8(buf("hello"), 0, 100)).toEqual({
      text: "hello",
      start: 0,
      bytes: 5,
      nextOffset: null,
    });
  });

  it("cuts at a character boundary and continues from there", () => {
    const b = buf("aあい"); // 1 + 3 + 3 bytes
    const first = sliceUtf8(b, 0, 5);
    expect(first).toMatchObject({ text: "aあ", bytes: 4, nextOffset: 4 });
    const second = sliceUtf8(b, 4, 5);
    expect(second).toMatchObject({ text: "い", start: 4, nextOffset: null });
  });

  it("moves an offset in the middle of a character forward", () => {
    const b = buf("あい");
    expect(sliceUtf8(b, 1, 10)).toMatchObject({ text: "い", start: 3, nextOffset: null });
  });

  it("returns at least one character even when maxBytes is too small", () => {
    const b = buf("😀x");
    expect(sliceUtf8(b, 0, 1)).toMatchObject({ text: "😀", bytes: 4, nextOffset: 4 });
  });

  it("returns empty content at or past the end", () => {
    expect(sliceUtf8(buf("abc"), 3, 10)).toMatchObject({ text: "", bytes: 0, nextOffset: null });
    expect(sliceUtf8(buf("abc"), 99, 10)).toMatchObject({ text: "", nextOffset: null });
  });

  it("keeps a BOM and CRLF as they are", () => {
    const s = "﻿a\r\nb";
    expect(sliceUtf8(buf(s), 0, 100).text).toBe(s);
  });
});
