// Picks the tools to register for the current settings (design §6.1).

import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerArchive } from "./archive.js";
import type { Registrar, ToolContext } from "./common.js";
import { registerCreateFolder } from "./create-folder.js";
import { registerDelete } from "./delete.js";
import { registerFindDuplicates } from "./find-duplicates.js";
import { registerGetInfo } from "./get-info.js";
import { registerListDir } from "./list-dir.js";
import { registerListSources } from "./list-sources.js";
import { registerCopy, registerMove } from "./move-copy.js";
import { registerReadFile } from "./read-file.js";
import { registerRename } from "./rename.js";
import { registerSearch } from "./search.js";
import { registerCreateShare, registerDeleteShare, registerListShares } from "./shares.js";
import { registerUnarchive } from "./unarchive.js";
import { registerWriteFile } from "./write-file.js";

export function registerTools(server: McpServer, ctx: ToolContext): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>();
  const add = (name: string, register: Registrar) => tools.set(name, register(server, ctx));
  add("fb_list_sources", registerListSources);
  add("fb_list_dir", registerListDir);
  add("fb_get_info", registerGetInfo);
  add("fb_read_file", registerReadFile);
  add("fb_search", registerSearch);
  add("fb_find_duplicates", registerFindDuplicates);
  if (!ctx.config.readOnly) {
    add("fb_create_folder", registerCreateFolder);
    add("fb_write_file", registerWriteFile);
    add("fb_move", registerMove);
    add("fb_copy", registerCopy);
    add("fb_rename", registerRename);
    add("fb_archive", registerArchive);
    add("fb_unarchive", registerUnarchive);
    if (ctx.config.allowDelete) add("fb_delete", registerDelete);
    if (ctx.config.allowShare) {
      add("fb_create_share", registerCreateShare);
      add("fb_delete_share", registerDeleteShare);
    }
  }
  // Listing shares never changes anything, but it is only useful (and only exposes share
  // metadata to the LLM) when sharing is enabled (design §6.1).
  if (ctx.config.allowShare) add("fb_list_shares", registerListShares);
  return tools;
}
