// Picks the tools to register for the current settings (design §6.1).
// Delete and share tools follow.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerArchive } from "./archive.js";
import type { ToolContext } from "./common.js";
import { registerCreateFolder } from "./create-folder.js";
import { registerFindDuplicates } from "./find-duplicates.js";
import { registerGetInfo } from "./get-info.js";
import { registerListDir } from "./list-dir.js";
import { registerListSources } from "./list-sources.js";
import { registerCopy, registerMove } from "./move-copy.js";
import { registerReadFile } from "./read-file.js";
import { registerRename } from "./rename.js";
import { registerSearch } from "./search.js";
import { registerUnarchive } from "./unarchive.js";
import { registerWriteFile } from "./write-file.js";

export function registerTools(server: McpServer, ctx: ToolContext): void {
  registerListSources(server, ctx);
  registerListDir(server, ctx);
  registerGetInfo(server, ctx);
  registerReadFile(server, ctx);
  registerSearch(server, ctx);
  registerFindDuplicates(server, ctx);
  if (!ctx.config.readOnly) {
    registerCreateFolder(server, ctx);
    registerWriteFile(server, ctx);
    registerMove(server, ctx);
    registerCopy(server, ctx);
    registerRename(server, ctx);
    registerArchive(server, ctx);
    registerUnarchive(server, ctx);
  }
}
