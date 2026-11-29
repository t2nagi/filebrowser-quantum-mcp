// Builds the McpServer and its dependencies. Kept apart from index.ts so tests can
// connect it to an in-memory transport.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { FileBrowserClient } from "./client/api.js";
import { HttpClient } from "./client/http.js";
import { type Config, effectiveFlags } from "./config.js";
import { ReadTracker } from "./core/reads.js";
import { type FatalStartupError, ServerState } from "./core/state.js";
import type { Logger } from "./log.js";
import { UNTRUSTED_NOTE } from "./tools/common.js";
import { registerTools } from "./tools/index.js";
import { VERSION } from "./version.js";

export interface BuiltServer {
  server: McpServer;
  state: ServerState;
}

export function instructions(config: Config): string {
  const flags = effectiveFlags(config);
  const lines = [
    "Tools for files on a FileBrowser Quantum server.",
    "Paths are absolute paths inside a source (start with /). If you do not know the source name, call fb_list_sources first.",
    UNTRUSTED_NOTE,
    "Overwrites, deletes, share links and writes to other sources need the user's confirmation. If the user cancels, do not retry with different arguments on your own.",
    "After a timeout or interruption, check the current state (for example with fb_list_dir) before retrying.",
    `Settings: ${flags.writes ? "read-write" : "read-only"}, confirm policy ${config.confirmPolicy}, delete ${flags.delete ? "on" : "off"}, share ${flags.share ? "on" : "off"}.`,
  ];
  if (config.allowedSources) {
    lines.push(`Only these sources can be used: ${config.allowedSources.join(", ")}.`);
  }
  return lines.join("\n");
}

export function buildServer(
  config: Config,
  log: Logger,
  onFatal: (err: FatalStartupError) => void,
  fetchImpl?: typeof fetch,
): BuiltServer {
  const http = new HttpClient(config.baseUrl, config.token, config.timeoutMs, log, fetchImpl);
  const client = new FileBrowserClient(http, config.longTimeoutMs);
  const state = new ServerState(config, client, log, onFatal);
  const server = new McpServer(
    { name: "filebrowser-quantum-mcp", version: VERSION },
    { instructions: instructions(config) },
  );
  registerTools(server, { config, client, state, reads: new ReadTracker(), log });
  return { server, state };
}
