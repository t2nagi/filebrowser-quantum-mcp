import { z } from "zod";
import { kindFromItemMessage, sanitizeServerMessage, ToolError } from "../client/errors.js";
import { approvalCodeArg } from "../core/approvals.js";
import { baseName, parentOf } from "../core/inspect.js";
import { checkNewName, foldName, invalidName } from "../core/names.js";
import { joinPath, normalizePath } from "../core/paths.js";
import { resolveSource } from "../core/sources.js";
import { assertWritable, onConflictArg, runWriteFlow } from "../core/writeflow.js";
import { defineTool, pathArg, type Registrar, sourceArg } from "./common.js";
import {
  callInfo,
  commonFields,
  commonOutput,
  conflictsOutput,
  flowDeps,
  result,
  WRITE_ANNOTATIONS,
  WRITE_NOTE,
} from "./write-common.js";

const inputSchema = z.strictObject({
  approvalCode: approvalCodeArg,
  source: sourceArg,
  path: pathArg("File or folder to rename, starting with /."),
  newName: z
    .string()
    .min(1)
    .max(255)
    .describe("The new name only (no /). Stays in the same folder."),
  onConflict: onConflictArg,
});

const outputSchema = z.strictObject({
  ...commonOutput,
  ...conflictsOutput,
  source: z.string(),
  from: z.string(),
  to: z.string().optional(),
});

export const registerRename: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_rename",
    title: "Rename",
    description: `Rename one file or folder within its folder. To move it elsewhere, use fb_move. New names must be valid on Windows, macOS and Linux. ${WRITE_NOTE}`,
    inputSchema,
    outputSchema,
    annotations: WRITE_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source).name;
      assertWritable(ctx.config, facts, [source]);
      const path = normalizePath(args.path);
      if (path === "/")
        throw new ToolError("invalid_argument", "The root of a source cannot be renamed.");
      if (args.newName.includes("/") || args.newName.includes("\\")) {
        throw new ToolError(
          "invalid_argument",
          "newName must be a name only, without / or \\. Use fb_move to change folders.",
        );
      }
      const newName = args.newName.normalize("NFC");
      const rule = checkNewName(newName);
      if (rule) throw invalidName(newName, rule);
      const oldName = baseName(path);
      if (newName === oldName)
        throw new ToolError("invalid_argument", "newName is the same as the current name.");
      if (foldName(newName) === foldName(oldName)) {
        throw invalidName(
          newName,
          "case_conflict",
          "Changing only upper/lower case would clash with itself on Windows and macOS. Rename it to a different name first, then to the name you want.",
        );
      }
      const from = await ctx.client.getResource(source, path, { signal: extra.signal });

      const outcome = await runWriteFlow(
        flowDeps(ctx, facts),
        {
          approval: { code: args.approvalCode, args },
          tool: "fb_rename",
          verb: "rename",
          items: [
            {
              fromSource: source,
              from: path,
              fromInfo: { size: from.size, modified: from.modified },
              toSource: source,
              to: joinPath(parentOf(path), newName),
              newType: from.type === "directory" ? "directory" : "file",
              newSize: from.size,
            },
          ],
          onConflict: args.onConflict,
          crossSource: false,
          renameStyle: (p) => (p.item.newType === "directory" ? "folder" : "file"),
          execute: async (finals, run) => {
            const f = finals[0];
            if (!f) return;
            // Same folder: the server renames on disk, replacing a file atomically (design §6.2.5).
            const res = await run.send(
              [{ fromSource: source, from: path, toSource: source, to: f.finalTo }],
              [],
              (signal) =>
                ctx.client.moveCopy(
                  "rename",
                  [{ fromSource: source, fromPath: path, toSource: source, toPath: f.finalTo }],
                  { signal },
                ),
            );
            const failed = res.failed[0];
            if (failed) {
              const message = failed.message ?? "";
              throw new ToolError(
                kindFromItemMessage(message),
                `The rename failed (server: ${sanitizeServerMessage(message)}).`,
                {
                  source,
                  path,
                },
              );
            }
          },
        },
        callInfo(extra),
      );

      return result(
        {
          ...(commonFields(outcome) as z.output<typeof outputSchema>),
          source,
          from: path,
          ...(outcome.status === "completed" ? { to: outcome.finals[0]?.finalTo } : {}),
        },
        outcome,
      );
    },
  });
