// Picks the tools to register for the current settings (design §6.1).
// Only the read tools are implemented so far; write, delete and share tools follow.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "./common.js";
import { registerFindDuplicates } from "./find-duplicates.js";
import { registerGetInfo } from "./get-info.js";
import { registerListDir } from "./list-dir.js";
import { registerListSources } from "./list-sources.js";
import { registerReadFile } from "./read-file.js";
import { registerSearch } from "./search.js";

export function registerTools(server: McpServer, ctx: ToolContext): void {
  registerListSources(server, ctx);
  registerListDir(server, ctx);
  registerGetInfo(server, ctx);
  registerReadFile(server, ctx);
  registerSearch(server, ctx);
  registerFindDuplicates(server, ctx);
}
