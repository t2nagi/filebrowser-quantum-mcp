// Environment variable loading and validation (design §4).

import type { LogLevel } from "./log.js";

export class ConfigError extends Error {
  override name = "ConfigError";
}

export type ConfirmPolicy = "strict" | "trust-client";

/**
 * "auto": use confirmation prompts when the client declares form elicitation.
 * "off": behave as if the client did not support them (for clients that declare
 * elicitation but never show the prompt).
 */
export type ElicitationMode = "auto" | "off";

export interface Config {
  /** Base URL without a trailing slash, e.g. "https://example.com/files". */
  baseUrl: string;
  token: string;
  defaultSource: string | undefined;
  readOnly: boolean;
  allowDelete: boolean;
  allowShare: boolean;
  allowFolderShare: boolean;
  maxReadBytes: number;
  maxWriteBytes: number;
  timeoutMs: number;
  longTimeoutMs: number;
  logLevel: LogLevel;
  lang: "en" | "ja";
  confirmPolicy: ConfirmPolicy;
  elicitation: ElicitationMode;
  confirmTimeoutMs: number;
  maxShareDays: number;
  /** undefined = every source the user can access. */
  allowedSources: string[] | undefined;
  /** undefined = same as allowedSources. */
  writableSources: string[] | undefined;
  allowAdminUser: boolean;
  /** Lower-case host names (IPv6 without brackets) that may be reached over plain http. */
  insecureHttpHosts: string[];
  /** Warnings collected while validating (design §5.5.1); logged by the caller. */
  warnings: string[];
  /** Settings that remove the confirmation prompts entirely; logged at error level. */
  dangers: string[];
}

type Env = Record<string, string | undefined>;

/** Write-side features as they actually apply: READ_ONLY wins over DELETE and SHARE (§4). */
export function effectiveFlags(config: Config): {
  writes: boolean;
  delete: boolean;
  share: boolean;
} {
  const writes = !config.readOnly;
  return { writes, delete: writes && config.allowDelete, share: writes && config.allowShare };
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Lower-case host name without IPv6 brackets ("[::1]" and "::1" compare equal). */
function normalizeHost(host: string): string {
  return host.toLowerCase().replace(/^\[(.*)\]$/, "$1");
}

export function loadConfig(env: Env): Config {
  const warnings: string[] = [];

  const baseUrl = parseBaseUrl(required(env, "FILEBROWSER_URL"));
  const token = required(env, "FILEBROWSER_TOKEN");

  const insecureHttpHosts =
    parseList(
      env,
      "FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS",
      "Remove it to allow plain http:// only for localhost.",
    )?.map(normalizeHost) ?? [];
  const url = new URL(baseUrl);
  if (url.protocol === "http:") {
    const host = normalizeHost(url.hostname);
    if (!LOOPBACK_HOSTS.has(host)) {
      if (!insecureHttpHosts.includes(host)) {
        throw new ConfigError(
          `FILEBROWSER_URL uses plain http:// for "${host}". The token and file contents would be sent unencrypted. ` +
            "Use https://, or list the host in FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS if you accept the risk.",
        );
      }
      warnings.push(
        `Plain http:// connection to "${host}": the API token and file contents are sent unencrypted.`,
      );
    }
  }
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    warnings.push(
      "NODE_TLS_REJECT_UNAUTHORIZED=0: TLS certificates are not verified. Use NODE_EXTRA_CA_CERTS instead.",
    );
  }

  const allowedSources = parseList(
    env,
    "FILEBROWSER_ALLOWED_SOURCES",
    "Remove it to allow every source the user can access.",
  );
  const writableSources = parseList(
    env,
    "FILEBROWSER_WRITABLE_SOURCES",
    "Remove it to allow writes to every allowed source, or use FILEBROWSER_READ_ONLY to block writes.",
  );
  if (allowedSources && writableSources) {
    const missing = writableSources.filter((s) => !allowedSources.includes(s));
    if (missing.length > 0) {
      throw new ConfigError(
        `FILEBROWSER_WRITABLE_SOURCES contains sources that are not in FILEBROWSER_ALLOWED_SOURCES: ${missing.join(", ")}`,
      );
    }
  }

  const defaultSource = readEnv(env, "FILEBROWSER_DEFAULT_SOURCE");
  if (defaultSource && allowedSources && !allowedSources.includes(defaultSource)) {
    throw new ConfigError(
      `FILEBROWSER_DEFAULT_SOURCE "${defaultSource}" is not in FILEBROWSER_ALLOWED_SOURCES.`,
    );
  }

  const config: Config = {
    baseUrl,
    token,
    defaultSource,
    readOnly: parseBool(env, "FILEBROWSER_READ_ONLY", false),
    allowDelete: parseBool(env, "FILEBROWSER_ALLOW_DELETE", false),
    allowShare: parseBool(env, "FILEBROWSER_ALLOW_SHARE", false),
    allowFolderShare: parseBool(env, "FILEBROWSER_ALLOW_FOLDER_SHARE", false),
    maxReadBytes: parseIntEnv(env, "FILEBROWSER_MAX_READ_BYTES", 65536, 1024, 1048576),
    maxWriteBytes: parseIntEnv(env, "FILEBROWSER_MAX_WRITE_BYTES", 1048576, 1, 10485760),
    timeoutMs: parseIntEnv(env, "FILEBROWSER_TIMEOUT_MS", 30000, 1000, 600000),
    longTimeoutMs: parseIntEnv(env, "FILEBROWSER_LONG_TIMEOUT_MS", 300000, 10000, 3600000),
    logLevel: parseEnum(env, "FILEBROWSER_LOG_LEVEL", ["error", "warn", "info", "debug"], "warn"),
    lang: parseEnum(env, "FILEBROWSER_LANG", ["en", "ja"], "en"),
    confirmPolicy: parseEnum(
      env,
      "FILEBROWSER_CONFIRM_POLICY",
      ["strict", "trust-client"],
      "strict",
    ),
    elicitation: parseEnum(env, "FILEBROWSER_ELICITATION", ["auto", "off"], "auto"),
    confirmTimeoutMs: parseIntEnv(env, "FILEBROWSER_CONFIRM_TIMEOUT_MS", 300000, 10000, 3600000),
    maxShareDays: parseIntEnv(env, "FILEBROWSER_MAX_SHARE_DAYS", 7, 1, 365),
    allowedSources,
    writableSources,
    allowAdminUser: parseBool(env, "FILEBROWSER_ALLOW_ADMIN_USER", false),
    insecureHttpHosts,
    warnings,
    dangers: [],
  };

  if (config.elicitation === "off" && config.confirmPolicy === "trust-client") {
    config.dangers.push(
      "!!! DANGER: FILEBROWSER_ELICITATION=off with FILEBROWSER_CONFIRM_POLICY=trust-client. This server shows NO confirmation prompts. Overwrites, deletions, and writes to other sources or shared folders need a second call with a one-time approvalCode; the assistant is told to send it only after you approve in the chat, but the server cannot verify that you did. Your MCP client's own tool approval is the only real check, so never let it approve these tools automatically. Remove both settings to restore the prompts. !!!",
    );
  } else if (config.confirmPolicy === "trust-client") {
    warnings.push(
      "FILEBROWSER_CONFIRM_POLICY=trust-client: on clients without elicitation, overwrites, deletes, and writes to other sources or shared folders run without a confirmation prompt (after a two-step approvalCode that the server cannot verify came from you).",
    );
  } else if (config.elicitation === "off") {
    warnings.push(
      "FILEBROWSER_ELICITATION=off: confirmation prompts are turned off. With FILEBROWSER_CONFIRM_POLICY=strict, overwriting, deleting, writing to other sources or shared folders, and creating share links are refused.",
    );
  }
  return config;
}

/** Trimmed value, or undefined when unset or blank. */
function readEnv(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value === undefined || value === "" ? undefined : value;
}

function required(env: Env, name: string): string {
  const value = readEnv(env, name);
  if (value === undefined) throw new ConfigError(`${name} is required.`);
  return value;
}

function parseBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError(`FILEBROWSER_URL is not a valid URL.`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConfigError("FILEBROWSER_URL must start with https:// or http://.");
  }
  if (url.username !== "" || url.password !== "") {
    throw new ConfigError("FILEBROWSER_URL must not contain a user name or password.");
  }
  if (url.search !== "" || raw.includes("?")) {
    throw new ConfigError("FILEBROWSER_URL must not contain a query string.");
  }
  if (url.hash !== "" || raw.includes("#")) {
    throw new ConfigError("FILEBROWSER_URL must not contain a fragment (#...).");
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

const TRUE_VALUES = new Set(["true", "1", "yes"]);
const FALSE_VALUES = new Set(["false", "0", "no"]);

function parseBool(env: Env, name: string, fallback: boolean): boolean {
  const raw = readEnv(env, name);
  if (raw === undefined) return fallback;
  const value = raw.toLowerCase();
  if (TRUE_VALUES.has(value)) return true;
  if (FALSE_VALUES.has(value)) return false;
  throw new ConfigError(`${name} must be true/false/1/0/yes/no (got "${raw}").`);
}

function parseIntEnv(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = readEnv(env, name);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) {
    throw new ConfigError(`${name} must be a positive integer (got "${raw}").`);
  }
  const value = Number(raw);
  if (value < min || value > max) {
    throw new ConfigError(`${name} must be between ${min} and ${max} (got ${value}).`);
  }
  return value;
}

function parseEnum<T extends string>(env: Env, name: string, values: readonly T[], fallback: T): T {
  const raw = readEnv(env, name);
  if (raw === undefined) return fallback;
  const value = raw as T;
  if (!values.includes(value)) {
    throw new ConfigError(`${name} must be one of ${values.join(", ")} (got "${raw}").`);
  }
  return value;
}

/**
 * Comma-separated list. Unset -> undefined. Set but empty after trimming -> error,
 * so that "FILEBROWSER_WRITABLE_SOURCES=" does not silently mean "everything".
 */
function parseList(env: Env, name: string, hint: string): string[] | undefined {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const items = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
  if (items.length === 0) {
    throw new ConfigError(`${name} is set but empty. ${hint}`);
  }
  return [...new Set(items)];
}
