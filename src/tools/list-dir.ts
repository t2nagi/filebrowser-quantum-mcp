import { z } from "zod";
import { ToolError } from "../client/errors.js";
import type { ResourceEntry } from "../client/types.js";
import { normalizePath } from "../core/paths.js";
import { previousOperationSchema } from "../core/recovery.js";
import { resolveSource } from "../core/sources.js";
import { defineTool, pathArg, READ_ONLY_ANNOTATIONS, type Registrar, sourceArg } from "./common.js";

const inputSchema = z.strictObject({
  source: sourceArg,
  path: pathArg("Folder path inside the source, starting with /.").default("/"),
  only: z.enum(["files", "folders"]).optional().describe("Return only files or only folders."),
  limit: z.number().int().min(1).max(1000).default(200),
  offset: z.number().int().min(0).default(0),
});

const outputSchema = z.strictObject({
  source: z.string(),
  path: z.string(),
  entries: z.array(
    z.strictObject({
      name: z.string(),
      type: z.string().describe('"directory" for folders, otherwise the MIME type.'),
      size: z
        .number()
        .describe(
          "Size as reported by the server. Can be disk usage (e.g. 4096) unless the source uses logical sizes.",
        ),
      modified: z.string().describe("ISO 8601, UTC."),
    }),
  ),
  total: z.number().int(),
  nextOffset: z.number().int().nullable(),
  previousOperation: previousOperationSchema.optional(),
});

/** Sort by UTF-8 byte order (design §6.3), encoding each name once. */
function sortByName(entries: ResourceEntry[]): ResourceEntry[] {
  return entries
    .map((e) => ({ e, key: Buffer.from(e.name, "utf8") }))
    .sort((a, b) => Buffer.compare(a.key, b.key))
    .map(({ e }) => e);
}

export const registerListDir: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_list_dir",
    title: "List folder",
    description:
      "List the entries of a folder: folders first, then files, each sorted by name. Hidden files and items excluded by the source's rules are not shown. Use offset/limit to page.",
    inputSchema,
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source);
      const path = normalizePath(args.path);
      const res = await ctx.client.getResource(source.name, path, { signal: extra.signal });
      if (res.type !== "directory") {
        throw new ToolError(
          "invalid_argument",
          "The path is a file, not a folder. Use fb_get_info or fb_read_file.",
          { source: source.name, path },
        );
      }
      const all = [
        ...(args.only === "files" ? [] : sortByName(res.folders ?? [])),
        ...(args.only === "folders" ? [] : sortByName(res.files ?? [])),
      ];
      const page = all.slice(args.offset, args.offset + args.limit);
      const next = args.offset + page.length;
      return {
        structured: {
          source: source.name,
          path,
          entries: page.map(({ name, type, size, modified }) => ({ name, type, size, modified })),
          total: all.length,
          nextOffset: next < all.length ? next : null,
        },
      };
    },
  });
