import { describe, expect, it } from "vitest";
import { errorFromHttp, sanitizeServerMessage } from "../../src/client/errors.js";

describe("sanitizeServerMessage", () => {
  it("replaces server paths, including ones with spaces", () => {
    expect(sanitizeServerMessage("lstat /srv/scratch/my file.txt: no such file")).toBe(
      "lstat <path>: no such file",
    );
    expect(sanitizeServerMessage("/srv/a/b")).toBe("<path>");
  });

  it("removes control characters and cuts long text", () => {
    expect(sanitizeServerMessage("bad\nline\u007f!")).toBe("bad line !");
    expect(sanitizeServerMessage("a\u0000b")).toBe("a b");
    const long = sanitizeServerMessage("x".repeat(500));
    expect(long.length).toBe(301);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("errorFromHttp", () => {
  it.each([
    [401, "", "unauthorized"],
    [403, "source name not found: x", "source_not_found"],
    [403, "source is read-only", "read_only"],
    [403, "forbidden", "permission_denied"],
    [404, "", "not_found"],
    [405, "file is directory", "invalid_argument"],
    [409, "", "already_exists"],
    [413, "", "too_large"],
    [500, "lstat /srv/x: no such file or directory", "not_found"],
    [500, "directory or item is not viewable", "permission_denied"],
    [500, "boom", "server_error"],
    [503, "", "unavailable"],
    [400, "query is too short", "invalid_argument"],
  ])("%i %j -> %s", (status, message, kind) => {
    expect(errorFromHttp(status, message).kind).toBe(kind);
  });

  it("maps share-not-found only for share deletion", () => {
    expect(errorFromHttp(400, "share not found", { shareDelete: true }).kind).toBe("not_found");
    expect(errorFromHttp(400, "share not found").kind).toBe("invalid_argument");
  });

  it("never echoes absolute server paths", () => {
    const err = errorFromHttp(400, "bad path /srv/secret/place");
    expect(err.message).not.toContain("/srv");
  });
});
