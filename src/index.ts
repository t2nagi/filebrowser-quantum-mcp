#!/usr/bin/env node
// Entry point: load settings, run the startup checks, then serve MCP over stdio.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { type Config, ConfigError, effectiveFlags, loadConfig } from "./config.js";
import { FatalStartupError } from "./core/state.js";
import { createLogger, type Logger, redirectConsoleToStderr } from "./log.js";
import { buildServer } from "./server.js";
import { VERSION } from "./version.js";

/** Startup notice and warnings (design §5.5.1). Settings only: no URL, token, source or path. */
export function startupMessages(config: Config): string[] {
  const flags = effectiveFlags(config);
  const notice =
    `filebrowser-quantum-mcp ${VERSION}: mode=${flags.writes ? "read-write" : "read-only"} ` +
    `delete=${flags.delete ? "on" : "off"} share=${flags.share ? "on" : "off"} ` +
    `confirm=${config.confirmPolicy} prompts=${config.elicitation}. Provided "as is" without warranty; keep backups of data this server can reach.`;
  const warnings: string[] = [];
  if (flags.delete) {
    warnings.push("Delete tool enabled. FileBrowser has no trash: deletions cannot be undone.");
  }
  if (flags.share) {
    warnings.push(
      "Share link tools enabled. Anyone with a created link can open it without logging in.",
    );
  }
  if (config.allowFolderShare) {
    warnings.push(
      "Folder sharing enabled. Every file inside a shared folder, hidden files included, becomes public. Archives and symlinks to folders can also be shared.",
    );
  }
  return [notice, ...warnings, ...config.warnings];
}

async function main(): Promise<void> {
  redirectConsoleToStderr();

  let config: Config;
  try {
    config = loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      process.stderr.write(`[filebrowser-quantum-mcp] ERROR ${err.message}\n`);
      process.exit(1);
    }
    throw err;
  }
  const log: Logger = createLogger(config.logLevel);
  for (const line of config.dangers) log.error(line);
  for (const line of startupMessages(config)) log.warn(line);

  const fatal = (err: FatalStartupError) => {
    log.error(err.message);
    process.exit(1);
  };
  const { server, state, lock } = buildServer(config, log, fatal);

  try {
    await state.initialize();
  } catch (err) {
    if (err instanceof FatalStartupError) fatal(err);
    throw err;
  }

  const transport = new StdioServerTransport();
  let closing = false;
  const shutdown = async (reason: string) => {
    if (closing) return;
    closing = true;
    log.info(`shutting down (${reason})`);
    // Closing the server aborts in-flight requests (their AbortSignals fire). A write
    // that was already sent (for example a temporary-name replacement) is not aborted:
    // wait for it, up to FILEBROWSER_LONG_TIMEOUT_MS (design §6.2.5).
    await server.close().catch(() => {});
    if (!(await lock.drain(config.longTimeoutMs))) {
      log.warn(
        "Exiting while a write is still running on FileBrowser. Check its state before the next operation.",
      );
    }
    process.exit(0);
  };
  process.stdin.on("end", () => void shutdown("stdin closed"));
  process.stdin.on("close", () => void shutdown("stdin closed"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await server.connect(transport);
}

main().catch((err: unknown) => {
  process.stderr.write(
    `[filebrowser-quantum-mcp] ERROR ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
