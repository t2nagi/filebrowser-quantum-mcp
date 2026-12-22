import { z } from "zod";
import { ToolError } from "../client/errors.js";
import { normalizePath } from "../core/paths.js";
import { resolveSource } from "../core/sources.js";
import { defineTool, pathArg, READ_ONLY_ANNOTATIONS, type Registrar } from "./common.js";

const isoDate = z.iso
  .datetime({ offset: true })
  .describe("ISO 8601 date-time, e.g. 2026-11-29T10:00:00Z. Compared with second precision.");

const inputSchema = z.strictObject({
  query: z
    .string()
    .min(1)
    .max(256)
    .optional()
    .describe("Search text (the server needs at least 3 characters)."),
  terms: z
    .array(z.string().min(1).max(256))
    .min(1)
    .max(20)
    .optional()
    .describe('Literal terms, combined with OR unless termJoin is "and". Use instead of query.'),
  termJoin: z.enum(["and", "or"]).optional(),
  sources: z
    .array(z.string().min(1).max(255))
    .min(1)
    .max(100)
    .optional()
    .describe("Sources to search. Omit to use the default source."),
  path: pathArg("Limit the search to this folder. Only with a single source.").optional(),
  useWildcard: z.boolean().optional().describe("Treat * and ? in the query as wildcards."),
  modifiedAfter: isoDate.optional(),
  modifiedBefore: isoDate.optional(),
  limit: z.number().int().min(1).max(1000).default(100),
});

const outputSchema = z.strictObject({
  results: z.array(
    z.strictObject({
      source: z.string(),
      path: z.string(),
      type: z.string(),
      size: z.number(),
      modified: z.string().describe("ISO 8601, UTC, second precision."),
    }),
  ),
  truncated: z
    .boolean()
    .describe("True when the number of results reached limit, so there may be more."),
});

const toUnixSeconds = (iso: string | undefined, round: (n: number) => number) =>
  iso === undefined ? undefined : round(Date.parse(iso) / 1000);

export const registerSearch: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_search",
    title: "Search files",
    description:
      "Search file and folder names in the server's index. Give query or terms. The server may cap results below limit (searchResultsLimit), so results can be incomplete even when truncated is false. On FileBrowser 2.2 and later, a search that runs longer than 15 seconds on the server returns no or partial results instead of an error, so an empty result does not prove that nothing matches. Hidden and excluded items are not found.",
    inputSchema,
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    handler: async (args, extra) => {
      if (args.query === undefined && args.terms === undefined) {
        throw new ToolError("invalid_argument", "Give either query or terms.");
      }
      if (args.termJoin !== undefined && args.terms === undefined) {
        throw new ToolError("invalid_argument", "termJoin can only be used with terms.");
      }
      const facts = await ctx.state.ready();
      const names = args.sources ? [...new Set(args.sources)] : [undefined];
      const sources = names.map((name) => resolveSource(facts, name).name);
      if (args.path !== undefined && sources.length !== 1) {
        throw new ToolError(
          "invalid_argument",
          "path can only be used when searching a single source.",
        );
      }

      const { results, serverCount } = await ctx.client.search(
        {
          query: args.query,
          terms: args.terms,
          termJoin: args.termJoin,
          useWildcard: args.useWildcard,
          sources,
          path: args.path === undefined ? undefined : normalizePath(args.path),
          limit: args.limit,
          newerThan: toUnixSeconds(args.modifiedAfter, Math.floor),
          olderThan: toUnixSeconds(args.modifiedBefore, Math.ceil),
        },
        { signal: extra.signal },
      );
      return {
        structured: {
          results: results.slice(0, args.limit).map(({ source, path, type, size, modified }) => ({
            source,
            path,
            type,
            size,
            modified,
          })),
          // Judged on what the server returned, not on what is left after filtering.
          truncated: serverCount >= args.limit,
        },
      };
    },
  });
