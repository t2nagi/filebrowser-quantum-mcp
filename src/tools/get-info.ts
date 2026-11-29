import { z } from "zod";
import { normalizePath } from "../core/paths.js";
import { previousOperationSchema } from "../core/recovery.js";
import { resolveSource } from "../core/sources.js";
import { defineTool, pathArg, READ_ONLY_ANNOTATIONS, type Registrar, sourceArg } from "./common.js";

const inputSchema = z.strictObject({
  source: sourceArg,
  path: pathArg("File or folder path inside the source, starting with /."),
});

const outputSchema = z.strictObject({
  source: z.string(),
  path: z.string(),
  name: z.string(),
  type: z.string().describe('"directory" for folders, otherwise the MIME type.'),
  size: z.number().describe("Size as reported by the server (may be disk usage)."),
  modified: z.string().describe("ISO 8601, UTC, with the server's precision."),
  hidden: z.boolean(),
  childCount: z
    .number()
    .int()
    .optional()
    .describe("Folders only: number of files and folders inside."),
  previousOperation: previousOperationSchema.optional(),
});

export const registerGetInfo: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_get_info",
    title: "Get file or folder info",
    description:
      "Get the type, size and modification time of a file or folder (for folders, the number of children instead of a listing).",
    inputSchema,
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source);
      const path = normalizePath(args.path);
      const res = await ctx.client.getResource(source.name, path, { signal: extra.signal });
      return {
        structured: {
          source: source.name,
          path,
          name: res.name,
          type: res.type,
          size: res.size,
          modified: res.modified,
          hidden: res.hidden === true,
          ...(res.type === "directory"
            ? { childCount: (res.files?.length ?? 0) + (res.folders?.length ?? 0) }
            : {}),
        },
      };
    },
  });
