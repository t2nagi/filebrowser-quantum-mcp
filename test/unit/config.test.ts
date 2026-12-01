import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../../src/config.js";

const base = { FILEBROWSER_URL: "https://fb.example.com/files/", FILEBROWSER_TOKEN: "t" };

describe("loadConfig", () => {
  it("applies defaults and keeps the sub path", () => {
    const c = loadConfig(base);
    expect(c.baseUrl).toBe("https://fb.example.com/files");
    expect(c.readOnly).toBe(false);
    expect(c.maxReadBytes).toBe(65536);
    expect(c.confirmPolicy).toBe("strict");
    expect(c.allowedSources).toBeUndefined();
    expect(c.warnings).toEqual([]);
  });

  it("requires URL and token", () => {
    expect(() => loadConfig({ FILEBROWSER_URL: base.FILEBROWSER_URL })).toThrow(ConfigError);
    expect(() => loadConfig({ FILEBROWSER_TOKEN: "t" })).toThrow(ConfigError);
  });

  it.each([
    "https://user:pass@fb.example.com",
    "https://fb.example.com/?x=1",
    "https://fb.example.com/#frag",
    "ftp://fb.example.com",
    "not a url",
  ])("rejects URL %s", (url) => {
    expect(() => loadConfig({ ...base, FILEBROWSER_URL: url })).toThrow(ConfigError);
  });

  it("allows plain http only for loopback or listed hosts", () => {
    expect(loadConfig({ ...base, FILEBROWSER_URL: "http://localhost:8080" }).warnings).toEqual([]);
    expect(() => loadConfig({ ...base, FILEBROWSER_URL: "http://filebrowser" })).toThrow(
      ConfigError,
    );
    const c = loadConfig({
      ...base,
      FILEBROWSER_URL: "http://filebrowser",
      FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS: "FileBrowser",
    });
    expect(c.warnings.some((w) => w.includes("unencrypted"))).toBe(true);
  });

  it("compares IPv6 hosts with or without brackets", () => {
    expect(loadConfig({ ...base, FILEBROWSER_URL: "http://[::1]:8080" }).warnings).toEqual([]);
    for (const listed of ["fd00::1", "[FD00::1]"]) {
      const c = loadConfig({
        ...base,
        FILEBROWSER_URL: "http://[fd00::1]:8080",
        FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS: listed,
      });
      expect(c.warnings.some((w) => w.includes("unencrypted"))).toBe(true);
    }
    expect(() => loadConfig({ ...base, FILEBROWSER_URL: "http://[fd00::2]" })).toThrow(ConfigError);
  });

  it("explains an empty list in terms of that variable", () => {
    expect(() => loadConfig({ ...base, FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS: "" })).toThrow(
      /plain http:\/\/ only for localhost/,
    );
    expect(() => loadConfig({ ...base, FILEBROWSER_ALLOWED_SOURCES: "," })).toThrow(/every source/);
  });

  it("does not warn about ALLOW_ADMIN_USER by itself (only an actual admin token warns)", () => {
    expect(loadConfig({ ...base, FILEBROWSER_ALLOW_ADMIN_USER: "true" }).warnings).toEqual([]);
  });

  it("validates booleans and numbers strictly", () => {
    expect(loadConfig({ ...base, FILEBROWSER_READ_ONLY: "YES" }).readOnly).toBe(true);
    expect(() => loadConfig({ ...base, FILEBROWSER_READ_ONLY: "on" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, FILEBROWSER_MAX_READ_BYTES: "100" })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, FILEBROWSER_TIMEOUT_MS: "1.5" })).toThrow(ConfigError);
  });

  it("rejects lists that are set but empty, and inconsistent lists", () => {
    expect(() => loadConfig({ ...base, FILEBROWSER_WRITABLE_SOURCES: " , " })).toThrow(ConfigError);
    expect(() =>
      loadConfig({
        ...base,
        FILEBROWSER_ALLOWED_SOURCES: "a",
        FILEBROWSER_WRITABLE_SOURCES: "a,b",
      }),
    ).toThrow(ConfigError);
    expect(() =>
      loadConfig({ ...base, FILEBROWSER_ALLOWED_SOURCES: "a", FILEBROWSER_DEFAULT_SOURCE: "b" }),
    ).toThrow(ConfigError);
  });

  it("warns about dangerous settings", () => {
    const c = loadConfig({
      ...base,
      FILEBROWSER_CONFIRM_POLICY: "trust-client",
      NODE_TLS_REJECT_UNAUTHORIZED: "0",
    });
    expect(c.warnings).toHaveLength(2);
    expect(c.dangers).toEqual([]);
  });

  it("parses FILEBROWSER_ELICITATION (auto by default, off, anything else refused)", () => {
    expect(loadConfig(base).elicitation).toBe("auto");
    expect(loadConfig({ ...base, FILEBROWSER_ELICITATION: "off" }).elicitation).toBe("off");
    expect(() => loadConfig({ ...base, FILEBROWSER_ELICITATION: "client" })).toThrow(
      /FILEBROWSER_ELICITATION must be one of auto, off/,
    );
  });

  it("warns that prompts are off; strict still refuses (a warning, not a danger)", () => {
    const c = loadConfig({ ...base, FILEBROWSER_ELICITATION: "off" });
    expect(c.dangers).toEqual([]);
    expect(c.warnings.some((w) => w.includes("FILEBROWSER_ELICITATION=off"))).toBe(true);
  });

  it("flags prompts off with trust-client as a danger", () => {
    const c = loadConfig({
      ...base,
      FILEBROWSER_ELICITATION: "off",
      FILEBROWSER_CONFIRM_POLICY: "trust-client",
    });
    expect(c.dangers).toHaveLength(1);
    expect(c.dangers[0]).toMatch(/DANGER/);
    expect(c.dangers[0]).toMatch(/NO confirmation prompts/);
  });

  it("never puts the token in error messages", () => {
    try {
      loadConfig({ ...base, FILEBROWSER_TOKEN: "secret-token", FILEBROWSER_LOG_LEVEL: "loud" });
    } catch (err) {
      expect(String(err)).not.toContain("secret-token");
    }
  });
});
