import { z } from "zod";
import { previousOperationSchema } from "../core/recovery.js";
import { defineTool, READ_ONLY_ANNOTATIONS, type Registrar } from "./common.js";

const outputSchema = z.strictObject({
  sources: z.array(
    z.strictObject({
      name: z.string(),
      scope: z.string().describe("The user's scope inside the source."),
      permissions: z.strictObject({
        view: z.boolean(),
        download: z.boolean(),
        modify: z.boolean(),
        create: z.boolean(),
        delete: z.boolean(),
      }),
      writable: z.boolean().describe("Whether this MCP server allows writes to the source."),
    }),
  ),
  userPermissions: z.strictObject({ share: z.boolean() }),
  tokenCanShare: z.boolean(),
  sharedDestinationCheck: z
    .boolean()
    .describe(
      "Whether writes into shared folders can be detected (needs the token's share permission).",
    ),
  defaultSource: z.string().nullable(),
  previousOperation: previousOperationSchema.optional(),
});

export const registerListSources: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_list_sources",
    title: "List sources",
    description:
      "List the FileBrowser sources this server can use, with the user's permissions on each. Call this first when you do not know the source name.",
    inputSchema: z.strictObject({}),
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async () => {
      const facts = await ctx.state.ready();
      return {
        structured: {
          sources: facts.sources,
          userPermissions: { share: facts.userCanShare },
          tokenCanShare: facts.tokenCanShare,
          sharedDestinationCheck: facts.tokenCanShare,
          defaultSource: facts.defaultSource,
        },
      };
    },
  });
