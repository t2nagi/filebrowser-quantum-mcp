// fb_move and fb_copy (design §6.4). One implementation; the differences are which
// sources must be writable, and how an existing file is replaced.

import { z } from "zod";
import type { MoveCopyItem } from "../client/api.js";
import { kindFromItemMessage, sanitizeServerMessage, ToolError } from "../client/errors.js";
import { approvalCodeArg } from "../core/approvals.js";
import { Inspector } from "../core/inspect.js";
import { foldName } from "../core/names.js";
import { normalizePath } from "../core/paths.js";
import { replaceViaTemp } from "../core/replace.js";
import { resolveSource } from "../core/sources.js";
import {
  assertWritable,
  type Final,
  type FlowItem,
  onConflictArg,
  runWriteFlow,
} from "../core/writeflow.js";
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
  items: z
    .array(
      z.strictObject({
        source: sourceArg,
        path: pathArg("Item to move/copy, starting with /."),
        toSource: z
          .string()
          .min(1)
          .max(255)
          .optional()
          .describe("Destination source. Default: same as source."),
        toPath: pathArg("Full destination path including the name, starting with /."),
      }),
    )
    .min(1)
    .max(100),
  onConflict: onConflictArg,
});

const opSchema = z.strictObject({
  fromSource: z.string(),
  from: z.string(),
  toSource: z.string(),
  to: z.string(),
});

const outputSchema = z.strictObject({
  ...commonOutput,
  ...conflictsOutput,
  succeeded: z.array(opSchema).optional(),
  failed: z.array(opSchema.extend({ kind: z.string(), message: z.string() })).optional(),
});

type Op = z.output<typeof opSchema>;

/** Same, inside, or containing (bytes, and NFC + case-insensitive). */
function related(a: string, b: string): boolean {
  const check = (x: string, y: string) => x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
  return check(a, b) || check(foldName(a), foldName(b));
}

function register(action: "move" | "copy"): Registrar {
  return (server, ctx) =>
    defineTool(server, ctx.log, {
      name: action === "move" ? "fb_move" : "fb_copy",
      title: action === "move" ? "Move" : "Copy",
      description:
        action === "move"
          ? `Move files or folders (they disappear from where they were). All items must share one source and one destination source. Overwriting is not possible when moving to another source. ${WRITE_NOTE}`
          : `Copy files or folders (the originals stay). All items must share one source and one destination source. Names inside copied folders are not checked. ${WRITE_NOTE}`,
      inputSchema,
      outputSchema,
      annotations: WRITE_ANNOTATIONS,
      previous: ctx.recovery,
      handler: async (args, extra) => {
        const facts = await ctx.state.ready();
        const items = args.items.map((it) => {
          const fromSource = resolveSource(facts, it.source).name;
          const toSource =
            it.toSource === undefined ? fromSource : resolveSource(facts, it.toSource).name;
          return {
            fromSource,
            from: normalizePath(it.path),
            toSource,
            to: normalizePath(it.toPath, "toPath"),
          };
        });

        // Step 2: checks within the call (the server overwrites destinations unconditionally).
        const fromSources = new Set(items.map((i) => i.fromSource));
        const toSources = new Set(items.map((i) => i.toSource));
        if (fromSources.size > 1 || toSources.size > 1) {
          throw new ToolError(
            "invalid_argument",
            "All items in one call must share one source and one destination source.",
          );
        }
        const fromSource = items[0]?.fromSource ?? "";
        const toSource = items[0]?.toSource ?? "";
        const sameSource = fromSource === toSource;
        for (const [i, a] of items.entries()) {
          if (a.from === "/")
            throw new ToolError(
              "invalid_argument",
              "The root of a source cannot be moved or copied.",
            );
          if (sameSource && related(a.from, a.to)) {
            throw new ToolError(
              "invalid_argument",
              "An item cannot be moved or copied onto itself, into itself, or onto a folder that contains it.",
              {
                source: fromSource,
                path: a.from,
              },
            );
          }
          for (const b of items.slice(i + 1)) {
            if (related(a.to, b.to))
              throw new ToolError(
                "invalid_argument",
                "Two destinations in this call overlap (same, or one inside the other).",
              );
            if (related(a.from, b.from))
              throw new ToolError(
                "invalid_argument",
                "Two items in this call overlap (same, or one inside the other).",
              );
            if (sameSource && (related(a.to, b.from) || related(b.to, a.from))) {
              throw new ToolError(
                "invalid_argument",
                "A destination in this call overlaps another item being moved or copied.",
              );
            }
          }
        }

        // Step 3: writable sources (a move also changes its source).
        const [toInfo] = assertWritable(
          ctx.config,
          facts,
          action === "move" ? [toSource, fromSource] : [toSource],
        );

        // The items must exist; their type decides how a conflict can be resolved.
        const look = new Inspector(ctx.client, facts, { signal: extra.signal });
        const flowItems: FlowItem[] = [];
        for (const it of items) {
          const p = await look.probe(it.fromSource, it.from);
          if (p.kind !== "present") {
            throw new ToolError(
              p.kind === "absent" ? "not_found" : "permission_denied",
              "An item to move or copy does not exist or cannot be accessed.",
              {
                source: it.fromSource,
                path: it.from,
              },
            );
          }
          flowItems.push({
            ...it,
            fromInfo: { size: p.size, modified: p.modified },
            newType: p.type === "directory" ? "directory" : "file",
            newSize: p.size,
          });
        }

        const perms = toInfo?.permissions;
        const outcome = await runWriteFlow(
          flowDeps(ctx, facts),
          {
            approval: { code: args.approvalCode, args },
            tool: action === "move" ? "fb_move" : "fb_copy",
            verb: action,
            items: flowItems,
            onConflict: args.onConflict,
            crossSource: !sameSource,
            renameStyle: (p) => (p.item.newType === "directory" ? "folder" : "file"),
            tempMayRemain: action === "copy" && perms?.delete !== true,
            blockOverwrite: () =>
              action === "move" ? !sameSource : perms?.create !== true || perms?.modify !== true,
            execute: async (finals, run) => {
              const succeeded: Op[] = [];
              const failed: (Op & { kind: string; message: string })[] = [];
              const op = (f: Final): Op => ({
                fromSource,
                from: f.item.from ?? "",
                toSource,
                to: f.finalTo,
              });

              // Parents first (copy / move do not create them), top-down, once each.
              const folders = [...new Set(finals.flatMap((f) => f.missing))].sort(
                (a, b) => a.length - b.length,
              );
              await run.createParents(toSource, folders);

              const direct = finals.filter(
                (f) => !(action === "copy" && f.resolution === "overwrite"),
              );
              if (direct.length > 0) {
                const body: MoveCopyItem[] = direct.map((f) => ({
                  fromSource,
                  fromPath: f.item.from ?? "",
                  toSource,
                  toPath: f.finalTo,
                }));
                const res = await run.send(direct.map(op), [], (signal) =>
                  ctx.client.moveCopy(action, body, { signal }),
                );
                const failedKeys = new Set(res.failed.map((x) => `${x.fromPath}\n${x.toPath}`));
                for (const f of direct) {
                  const bad = res.failed.find(
                    (x) => x.fromPath === f.item.from && x.toPath === f.finalTo,
                  );
                  if (failedKeys.has(`${f.item.from}\n${f.finalTo}`) && bad) {
                    const message = sanitizeServerMessage(bad.message ?? "");
                    failed.push({
                      ...op(f),
                      kind: kindFromItemMessage(bad.message ?? ""),
                      message,
                    });
                    if (action === "move" && !sameSource) {
                      // A failed move to another source can leave a partial copy (verified).
                      const left = await new Inspector(ctx.client, facts, {}).probe(
                        toSource,
                        f.finalTo,
                      );
                      if (left.kind !== "absent") {
                        run.leftovers.push({
                          source: toSource,
                          path: f.finalTo,
                          kind: "partial_copy",
                          originalStillExists: true,
                        });
                      }
                    }
                  } else {
                    succeeded.push(op(f));
                  }
                }
              }

              for (const f of finals.filter(
                (x) => action === "copy" && x.resolution === "overwrite",
              )) {
                try {
                  await replaceViaTemp({
                    client: ctx.client,
                    facts,
                    run,
                    source: toSource,
                    target: f.finalTo,
                    approved: f.existing,
                    from: { source: fromSource, path: f.item.from ?? "" },
                    create: async (temp) => {
                      const res = await ctx.client.moveCopy("copy", [
                        { fromSource, fromPath: f.item.from ?? "", toSource, toPath: temp },
                      ]);
                      const bad = res.failed[0];
                      if (bad)
                        throw new ToolError(
                          kindFromItemMessage(bad.message ?? ""),
                          sanitizeServerMessage(bad.message ?? "copy failed"),
                        );
                    },
                  });
                  succeeded.push(op(f));
                } catch (err) {
                  if (err instanceof ToolError && err.kind === "timeout") throw err;
                  const e =
                    err instanceof ToolError ? err : new ToolError("server_error", String(err));
                  failed.push({ ...op(f), kind: e.kind, message: e.message });
                }
              }
              return { succeeded, failed };
            },
          },
          callInfo(extra),
        );

        const common = commonFields(outcome) as z.output<typeof outputSchema>;
        if (outcome.status === "cancelled") return result(common, outcome);
        const { succeeded, failed } = outcome.result;
        if (succeeded.length === 0 && failed.length > 0) {
          const kinds = new Set(failed.map((f) => f.kind));
          const kind = kinds.size === 1 ? (failed[0]?.kind as ToolError["kind"]) : "server_error";
          throw new ToolError(kind, `Every item failed to ${action}.`, {
            details: {
              failed,
              ...(outcome.createdFolders.length ? { createdFolders: outcome.createdFolders } : {}),
              ...(outcome.leftovers.length ? { leftovers: outcome.leftovers } : {}),
            },
          });
        }
        return result(
          { ...common, status: failed.length > 0 ? "partial" : "completed", succeeded, failed },
          outcome,
        );
      },
    });
}

export const registerMove = register("move");
export const registerCopy = register("copy");
