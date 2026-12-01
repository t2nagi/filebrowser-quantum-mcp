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
  conflictsOutput,
  flowDeps,
  result,
  WRITE_ANNOTATIONS,
  WRITE_NOTE,
} from "./write-common.js";

const inputSchema = z.strictObject({
  approvalCode: approvalCodeArg,
  source: sourceArg,
  path: pathArg("Archive to extract (.zip, .tar.gz, .tgz), starting with /."),
  toSource: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe("Destination source. Default: same as source."),
  toPath: pathArg("Folder to extract into. It must not exist yet; it is created."),
  filenameEncoding: z
    .enum(["utf-8", "cp932", "gb18030", "big5", "euc-kr", "cp437", "windows-1252"])
    .optional()
    .describe("Only if file names come out garbled: the encoding of names in a ZIP."),
  onConflict: z
    .enum(["ask", "rename"])
    .default("ask")
    .describe(
      'If the folder exists: "ask" (the user decides) or "rename" (extract into name(1)). Never merges.',
    ),
});

const outputSchema = z.strictObject({
  ...commonOutput,
  ...conflictsOutput,
  source: z.string(),
  path: z.string().optional().describe("The folder extracted into (a new name if renamed)."),
});

export const registerUnarchive: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_unarchive",
    title: "Extract archive",
    description: `Extract an archive into a new folder (never into an existing one, because extraction silently overwrites files). Names inside the archive are not checked. The archive is never deleted. ${WRITE_NOTE}`,
    inputSchema,
    outputSchema,
    annotations: WRITE_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source).name;
      const toSource =
        args.toSource === undefined ? source : resolveSource(facts, args.toSource).name;
      const path = normalizePath(args.path);
      const toPath = normalizePath(args.toPath, "toPath");
      assertWritable(ctx.config, facts, [toSource]);

      const archive = await new Inspector(ctx.client, facts, { signal: extra.signal }).probe(
        source,
        path,
      );
      if (archive.kind !== "present" || archive.type === "directory") {
        throw new ToolError(
          archive.kind === "absent" ? "not_found" : "invalid_argument",
          "path must be an existing archive file.",
          {
            source,
            path,
          },
        );
      }

      const outcome = await runWriteFlow(
        flowDeps(ctx, facts),
        {
          approval: { code: args.approvalCode, args },
          tool: "fb_unarchive",
          verb: "unarchive",
          items: [
            {
              fromSource: source,
              from: path,
              fromInfo: { size: archive.size, modified: archive.modified },
              toSource,
              to: toPath,
              newType: "directory",
            },
          ],
          onConflict: args.onConflict,
          crossSource: toSource !== source,
          renameStyle: () => "folder",
          neverOverwrite: true,
          classify: (p) => {
            if (p.existing.kind === "present" && p.existing.type !== "directory") {
              throw new ToolError("invalid_argument", "toPath is an existing file.", {
                source: toSource,
                path: p.dest,
              });
            }
            return "conflict"; // an existing folder, even if it looks empty
          },
          execute: async (finals, run) => {
            const f = finals[0];
            if (!f) return;
            await run.createParents(toSource, f.missing);
            // Create the destination only now, so a cancel leaves no empty folder.
            try {
              await run.send([{ toSource, to: f.finalTo }], [], (signal) =>
                ctx.client.createFolder(toSource, f.finalTo, { signal }),
              );
            } catch (err) {
              if (err instanceof ToolError && err.kind === "already_exists") {
                throw new ToolError(
                  "conflict",
                  "The destination folder appeared while this was being confirmed. Nothing was extracted.",
                  {
                    source: toSource,
                    path: f.finalTo,
                    details: {
                      reason: "changed_before_send",
                      conflicts: [],
                      allowedResolutions: [],
                    },
                  },
                );
              }
              throw err;
            }
            run.createdFolders.push(f.finalTo);
            try {
              await run.send(
                [{ fromSource: source, from: path, toSource, to: f.finalTo }],
                [],
                (signal) =>
                  ctx.client.unarchive(
                    {
                      fromSource: source,
                      toSource,
                      path,
                      destination: f.finalTo,
                      ...(args.filenameEncoding ? { filenameEncoding: args.filenameEncoding } : {}),
                    },
                    { signal },
                  ),
              );
            } catch (err) {
              if (err instanceof ToolError && err.kind !== "timeout") {
                run.leftovers.push({
                  source: toSource,
                  path: f.finalTo,
                  kind: "partial_copy",
                  originalStillExists: true,
                });
                const hint =
                  err.kind === "server_error"
                    ? " The archive may contain unsafe entries (../, absolute paths, symlinks) or be damaged; in that case nothing was extracted."
                    : err.kind === "invalid_argument"
                      ? " If file names use a legacy encoding, try filenameEncoding."
                      : "";
                throw new ToolError(err.kind, `${err.message}${hint}`, {
                  source: toSource,
                  path: f.finalTo,
                  details: { createdFolders: run.createdFolders, leftovers: run.leftovers },
                });
              }
              throw err;
            }
          },
        },
        callInfo(extra),
      );

      return result(
        {
          ...(commonFields(outcome) as z.output<typeof outputSchema>),
          source: toSource,
          ...(outcome.status === "completed" ? { path: outcome.finals[0]?.finalTo } : {}),
        },
        outcome,
      );
    },
  });
