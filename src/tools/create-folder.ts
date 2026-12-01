import { z } from "zod";
import { ToolError } from "../client/errors.js";
import { approvalCodeArg } from "../core/approvals.js";
import { Inspector } from "../core/inspect.js";
import { normalizePath } from "../core/paths.js";
import { resolveSource } from "../core/sources.js";
import { assertWritable, runWriteFlow } from "../core/writeflow.js";
import { defineTool, pathArg, type Registrar, sourceArg } from "./common.js";
import {
  callInfo,
  commonFields,
  commonOutput,
  flowDeps,
  result,
  WRITE_NOTE,
} from "./write-common.js";

const inputSchema = z.strictObject({
  approvalCode: approvalCodeArg,
  source: sourceArg,
  path: pathArg("Folder to create, starting with /. Missing parent folders are created too."),
});

const outputSchema = z.strictObject({
  ...commonOutput,
  source: z.string(),
  path: z.string(),
  created: z
    .boolean()
    .optional()
    .describe("true if the folder was created, false if it already existed."),
});

export const registerCreateFolder: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_create_folder",
    title: "Create folder",
    description: `Create a folder (and missing parents). Succeeds without change if the folder already exists. New names must be valid on Windows, macOS and Linux. ${WRITE_NOTE}`,
    inputSchema,
    outputSchema,
    // Creating an existing folder again changes nothing (design §6.1).
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source).name;
      assertWritable(ctx.config, facts, [source]);
      const path = normalizePath(args.path);
      let created: boolean | undefined;

      const outcome = await runWriteFlow(
        flowDeps(ctx, facts),
        {
          approval: { code: args.approvalCode, args },
          tool: "fb_create_folder",
          verb: "create_folder",
          items: [{ toSource: source, to: path, newType: "directory" }],
          onConflict: "ask",
          crossSource: false,
          renameStyle: () => "folder",
          classify: (p) => {
            if (p.existing.kind === "present" && p.existing.type === "directory") return "ok";
            throw new ToolError(
              "already_exists",
              "Something that is not a folder already exists at this path.",
              {
                source,
                path: p.dest,
              },
            );
          },
          execute: async (finals, run) => {
            const f = finals[0];
            if (!f) return;
            if (f.resolution === "existing_ok") {
              created = false;
              return;
            }
            try {
              await run.send([{ toSource: source, to: f.finalTo }], [], (signal) =>
                ctx.client.createFolder(source, f.finalTo, { signal }),
              );
              created = true;
              run.createdFolders.push(...f.missing, f.finalTo); // the server creates the parents
            } catch (err) {
              if (!(err instanceof ToolError) || err.kind !== "already_exists") throw err;
              const now = await new Inspector(ctx.client, facts, {}).probe(source, f.finalTo);
              if (now.kind === "present" && now.type === "directory") created = false;
              else
                throw new ToolError(
                  "already_exists",
                  "Something that is not a folder appeared at this path.",
                  { source, path: f.finalTo },
                );
            }
          },
        },
        callInfo(extra),
      );

      const common = commonFields(outcome);
      delete common.conflicts; // fb_create_folder has no conflicts field (design §6.2.11)
      const finalPath =
        outcome.status === "completed" ? (outcome.finals[0]?.finalTo ?? path) : path;
      return result(
        {
          ...(common as z.output<typeof outputSchema>),
          source,
          path: finalPath,
          ...(created !== undefined ? { created } : {}),
        },
        outcome,
      );
    },
  });
