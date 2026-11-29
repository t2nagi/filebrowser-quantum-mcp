import { z } from "zod";
import { normalizePath } from "../core/paths.js";
import { resolveSource } from "../core/sources.js";
import { defineTool, pathArg, READ_ONLY_ANNOTATIONS, type Registrar, sourceArg } from "./common.js";

const inputSchema = z.strictObject({
  source: sourceArg,
  path: pathArg("Folder to scan, starting with /.").default("/"),
  minSizeMb: z.number().int().min(1).default(1).describe("Only files at least this large (MB)."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(500)
    .default(50)
    .describe("Maximum number of groups to return."),
});

const outputSchema = z.strictObject({
  source: z.string(),
  groups: z.array(
    z.strictObject({
      count: z.number().int(),
      size: z.number(),
      files: z.array(z.strictObject({ path: z.string(), size: z.number(), modified: z.string() })),
    }),
  ),
  totalGroups: z.number().int(),
  truncated: z.boolean(),
  incomplete: z.boolean().describe("Reported by the server when it stopped early."),
  reason: z.string().nullable(),
});

export const registerFindDuplicates: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_find_duplicates",
    title: "Find duplicate files",
    description:
      "Find groups of duplicate files under a folder. The server only groups files whose names are at least 50% similar, and returns 503 (unavailable) while indexing. This can take a while.",
    inputSchema,
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source);
      const path = normalizePath(args.path);
      const res = await ctx.client.findDuplicates(source.name, path, args.minSizeMb, {
        signal: extra.signal,
      });
      const groups = res.groups;
      return {
        structured: {
          source: source.name,
          groups: groups.slice(0, args.limit).map((g) => ({
            count: g.count,
            size: g.size,
            files: g.files.map(({ path, size, modified }) => ({ path, size, modified })),
          })),
          totalGroups: groups.length,
          truncated: groups.length > args.limit,
          incomplete: res.incomplete,
          reason: res.reason,
        },
      };
    },
  });
