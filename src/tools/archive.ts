import { z } from "zod";
import { ToolError } from "../client/errors.js";
import { approvalCodeArg } from "../core/approvals.js";
import { Inspector } from "../core/inspect.js";
import { foldName } from "../core/names.js";
import { normalizePath } from "../core/paths.js";
import { replaceViaTemp } from "../core/replace.js";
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
  paths: z.array(pathArg("File or folder to include, starting with /.")).min(1).max(100),
  toSource: z
    .string()
    .min(1)
    .max(255)
    .optional()
    .describe("Source for the archive. Default: same as source."),
  toPath: pathArg("Archive to create, ending in .zip, .tar.gz or .tgz."),
  format: z
    .enum(["zip", "tar.gz"])
    .optional()
    .describe("Default: from the extension (.tgz is tar.gz)."),
  compression: z
    .number()
    .int()
    .min(0)
    .max(9)
    .optional()
    .describe("gzip level for tar.gz only (0 = default)."),
  onConflict: onConflictArg,
});

const outputSchema = z.strictObject({
  ...commonOutput,
  ...conflictsOutput,
  source: z.string(),
  path: z.string().optional().describe("The archive created (a new name if renamed)."),
});

function formatOf(path: string): "zip" | "tar.gz" | undefined {
  const lower = path.toLowerCase();
  if (lower.endsWith(".zip")) return "zip";
  if (lower.endsWith(".tar.gz") || lower.endsWith(".tgz")) return "tar.gz";
  return undefined;
}

function related(a: string, b: string): boolean {
  const check = (x: string, y: string) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
  return check(a, b) || check(foldName(a), foldName(b));
}

export const registerArchive: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_archive",
    title: "Create archive",
    description: `Create a .zip or .tar.gz archive from files and folders. Hidden files and folders inside are included. The originals are never deleted; to remove them, have the user check the archive first, then use the delete tool if available. ${WRITE_NOTE}`,
    inputSchema,
    outputSchema,
    annotations: WRITE_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source).name;
      const toSource =
        args.toSource === undefined ? source : resolveSource(facts, args.toSource).name;
      const toPath = normalizePath(args.toPath, "toPath");
      const paths = [...new Set(args.paths.map((p) => normalizePath(p)))];

      const extFormat = formatOf(toPath);
      if (!extFormat)
        throw new ToolError("invalid_argument", "toPath must end in .zip, .tar.gz or .tgz.");
      if (args.format !== undefined && args.format !== extFormat) {
        throw new ToolError(
          "invalid_argument",
          `format "${args.format}" does not match the extension of toPath.`,
        );
      }
      if (args.compression !== undefined && extFormat !== "tar.gz") {
        throw new ToolError("invalid_argument", "compression can only be used with tar.gz.");
      }
      if (toSource === source && paths.some((p) => related(p, toPath))) {
        throw new ToolError(
          "invalid_argument",
          "The archive cannot be created at, inside, or around a path being archived.",
        );
      }
      const [toInfo] = assertWritable(ctx.config, facts, [toSource]);

      const look = new Inspector(ctx.client, facts, { signal: extra.signal });
      for (const p of paths) {
        if ((await look.probe(source, p)).kind !== "present") {
          throw new ToolError(
            "not_found",
            "A path to archive does not exist or cannot be accessed.",
            { source, path: p },
          );
        }
      }
      const perms = toInfo?.permissions;
      const request = (destination: string) => ({
        fromSource: source,
        toSource,
        paths,
        destination,
        // Always explicit: with .tgz and no format the server writes a zip (verified).
        format: extFormat,
        ...(args.compression !== undefined ? { compression: args.compression } : {}),
      });

      const outcome = await runWriteFlow(
        flowDeps(ctx, facts),
        {
          approval: { code: args.approvalCode, args },
          tool: "fb_archive",
          verb: "archive",
          items: [
            {
              fromSource: source,
              from: paths.length === 1 ? paths[0] : undefined,
              toSource,
              to: toPath,
              newType: "file",
            },
          ],
          onConflict: args.onConflict,
          crossSource: toSource !== source,
          renameStyle: () => "file",
          tempMayRemain: perms?.delete !== true,
          blockOverwrite: () => perms?.create !== true || perms?.modify !== true,
          execute: async (finals, run) => {
            const f = finals[0];
            if (!f) return;
            if (f.resolution === "overwrite") {
              await replaceViaTemp({
                client: ctx.client,
                facts,
                run,
                source: toSource,
                target: f.finalTo,
                approved: f.existing,
                create: (temp) => ctx.client.archive(request(temp)),
              });
              return;
            }
            try {
              await run.send([{ toSource, to: f.finalTo }], [], (signal) =>
                ctx.client.archive(request(f.finalTo), { signal }),
              );
              run.createdFolders.push(...f.missing); // the server creates missing parents
            } catch (err) {
              if (err instanceof ToolError && err.kind !== "timeout") {
                const after = new Inspector(ctx.client, facts, {});
                // The server creates missing parents only once the request passes its
                // checks (verified on v2.1.1; v2.1.0 created them first), so a failure may
                // or may not have left them. Report only the ones that are really there.
                // `missing` runs from the top down: below an absent folder nothing exists.
                for (const folder of f.missing) {
                  const p = await after.probe(toSource, folder).catch(() => undefined);
                  if (p?.kind !== "present" || p.type !== "directory") break;
                  run.createdFolders.push(folder);
                }
                const left = await after.probe(toSource, f.finalTo).catch(() => undefined);
                if (left && left.kind !== "absent") {
                  run.leftovers.push({
                    source: toSource,
                    path: f.finalTo,
                    kind: "partial_copy",
                    originalStillExists: true,
                  });
                }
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
