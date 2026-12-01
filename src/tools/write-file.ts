import { z } from "zod";
import { ToolError } from "../client/errors.js";
import { approvalCodeArg } from "../core/approvals.js";
import { Inspector } from "../core/inspect.js";
import { texts } from "../core/messages.js";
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
  path: pathArg("File to write, starting with /. Missing parent folders are created."),
  content: z.string().describe("Text to write (saved as UTF-8)."),
  onConflict: onConflictArg,
  expectedModified: z
    .string()
    .max(64)
    .optional()
    .describe(
      "When overwriting, pass the `modified` value from fb_read_file. If the file changed since, nothing is written.",
    ),
});

const outputSchema = z.strictObject({
  ...commonOutput,
  ...conflictsOutput,
  source: z.string(),
  path: z.string().describe("The path actually written (a new name if renamed)."),
  bytes: z.number().int().optional(),
});

const ISO = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;

/** Comparable key with nanosecond precision ("time as a value", not as text). */
function timeKey(value: string): string | undefined {
  const m = ISO.exec(value);
  if (!m) return undefined;
  const seconds = Date.parse(`${m[1]}${m[3]}`) / 1000;
  return Number.isNaN(seconds) ? undefined : `${seconds}.${(m[2] ?? "").padEnd(9, "0")}`;
}

export const registerWriteFile: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_write_file",
    title: "Write text file",
    description: `Create or overwrite a UTF-8 text file. Do not overwrite a file you have not read in full (nextOffset must have been null); pass its \`modified\` as expectedModified. Overwriting replaces the file safely through a temporary name. ${WRITE_NOTE}`,
    inputSchema,
    outputSchema,
    annotations: WRITE_ANNOTATIONS,
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source).name;
      const [info] = assertWritable(ctx.config, facts, [source]);
      const path = normalizePath(args.path);
      const bytes = Buffer.from(args.content, "utf8");
      if (bytes.length > ctx.config.maxWriteBytes) {
        throw new ToolError(
          "too_large",
          `The content is ${bytes.length} bytes; the limit is ${ctx.config.maxWriteBytes} (FILEBROWSER_MAX_WRITE_BYTES).`,
          { source, path },
        );
      }
      const expected = args.expectedModified;
      if (expected !== undefined && timeKey(expected) === undefined) {
        throw new ToolError(
          "invalid_argument",
          "expectedModified must be an ISO 8601 date-time such as 2026-11-29T10:00:00.123456789Z.",
        );
      }
      const canAsk = ctx.elicitor.supported();
      const perms = info?.permissions;
      const fullyRead = (modified: string) => ctx.reads.isFullyRead(source, path, modified);

      const outcome = await runWriteFlow(
        flowDeps(ctx, facts),
        {
          approval: { code: args.approvalCode, args },
          tool: "fb_write_file",
          verb: "write",
          items: [{ toSource: source, to: path, newType: "file", newSize: bytes.length }],
          onConflict: args.onConflict,
          crossSource: false,
          renameStyle: () => "file",
          tempMayRemain: perms?.delete !== true,
          classify: (p) => {
            if (p.existing.kind === "present" && p.existing.type === "directory") {
              throw new ToolError("invalid_argument", "The path is an existing folder.", {
                source,
                path: p.dest,
              });
            }
            return "conflict";
          },
          precheck: (prepared) => {
            const p = prepared[0];
            if (!p || expected === undefined || args.onConflict === "rename") return;
            if (p.existing.kind !== "present") return;
            if (timeKey(p.existing.modified) !== timeKey(expected)) {
              throw new ToolError(
                "conflict",
                "The file changed after it was read, so nothing was written. Read it again before writing.",
                {
                  source,
                  path: p.dest,
                  details: {
                    reason: "modified_since_read",
                    conflicts: [],
                    allowedResolutions: ["rename"],
                    currentModified: p.existing.modified,
                  },
                },
              );
            }
          },
          blockOverwrite: (p) =>
            p.existing.kind !== "present" ||
            p.existing.size > ctx.config.maxWriteBytes ||
            perms?.create !== true ||
            perms?.modify !== true ||
            (!canAsk && !fullyRead(p.existing.modified)),
          itemWarnings: (p) =>
            p.existing.kind === "present" && !fullyRead(p.existing.modified)
              ? [texts(ctx.config.lang).notFullyRead]
              : [],
          execute: async (finals, run) => {
            const f = finals[0];
            if (!f) return;
            if (f.resolution === "overwrite") {
              await replaceViaTemp({
                client: ctx.client,
                facts,
                run,
                source,
                target: f.finalTo,
                approved: f.existing,
                create: (temp) => ctx.client.createFile(source, temp, bytes),
              });
              return;
            }
            // New file (or a free alternative name): POST without override, so an item
            // that appeared meanwhile is refused (409) instead of replaced.
            try {
              await run.send([{ toSource: source, to: f.finalTo }], [], (signal) =>
                ctx.client.createFile(source, f.finalTo, bytes, { signal }),
              );
            } catch (err) {
              // A failed upload can leave a partly written file under the new name.
              if (
                err instanceof ToolError &&
                err.kind !== "timeout" &&
                err.kind !== "already_exists"
              ) {
                const left = await new Inspector(ctx.client, facts, {})
                  .probe(source, f.finalTo)
                  .catch(() => undefined);
                if (left && left.kind !== "absent") {
                  run.leftovers.push({
                    source,
                    path: f.finalTo,
                    kind: "partial_copy",
                    originalStillExists: false,
                  });
                }
              }
              throw err;
            }
            run.createdFolders.push(...f.missing); // the server creates missing parents
          },
        },
        callInfo(extra),
      );

      const finalPath =
        outcome.status === "completed" ? (outcome.finals[0]?.finalTo ?? path) : path;
      return result(
        {
          ...(commonFields(outcome) as z.output<typeof outputSchema>),
          source,
          path: finalPath,
          ...(outcome.status === "completed" ? { bytes: bytes.length } : {}),
        },
        outcome,
      );
    },
  });
