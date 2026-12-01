// fb_delete (design §6.6). Always asks the user (yes/no); never deletes on an LLM's word
// under the default strict policy. FileBrowser has no trash.

import { z } from "zod";
import { kindFromItemMessage, sanitizeServerMessage, ToolError } from "../client/errors.js";
import { approvalCodeArg, requireApproval } from "../core/approvals.js";
import { askUser } from "../core/confirm.js";
import { displayPath, formatSize, formatTime } from "../core/display.js";
import { Inspector, type Probe, sameProbe } from "../core/inspect.js";
import { cancelMessage, deleteTexts } from "../core/messages.js";
import { TEMP_MARKER } from "../core/names.js";
import { normalizePath } from "../core/paths.js";
import { resolveSource } from "../core/sources.js";
import { assertWritable, makeRunCtx } from "../core/writeflow.js";
import { defineTool, pathArg, type Registrar, sourceArg } from "./common.js";
import { callInfo, commonOutput, flowDeps } from "./write-common.js";

const inputSchema = z.strictObject({
  approvalCode: approvalCodeArg,
  items: z
    .array(
      z.strictObject({
        source: sourceArg,
        path: pathArg("File or folder to delete, starting with /."),
      }),
    )
    .min(1)
    .max(20),
});

const itemSchema = z.strictObject({ source: z.string(), path: z.string() });
const outputSchema = z.strictObject({
  status: commonOutput.status,
  cancelReason: commonOutput.cancelReason,
  decidedBy: commonOutput.decidedBy,
  previousOperation: commonOutput.previousOperation,
  succeeded: z.array(itemSchema),
  failed: z.array(itemSchema.extend({ kind: z.string(), message: z.string() })),
});
type Failed = z.output<typeof outputSchema>["failed"][number];

function related(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

export const registerDelete: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_delete",
    title: "Delete (permanent)",
    description:
      "Permanently delete files or folders (up to 20). There is no trash and it cannot be undone; everything inside a folder is deleted, including files not shown in listings. The user must approve every call. If the user declines, do not retry on your own.",
    inputSchema,
    outputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const items = args.items.map((it) => ({
        source: resolveSource(facts, it.source).name,
        path: normalizePath(it.path),
      }));
      for (const [i, a] of items.entries()) {
        if (a.path === "/")
          throw new ToolError("invalid_argument", "The root of a source cannot be deleted.");
        for (const b of items.slice(i + 1)) {
          if (a.source === b.source && related(a.path, b.path)) {
            throw new ToolError(
              "invalid_argument",
              "Two items in this call overlap (same, or one inside the other).",
            );
          }
        }
      }
      assertWritable(
        ctx.config,
        facts,
        items.map((i) => i.source),
      );

      const deps = flowDeps(ctx, facts);
      const call = callInfo(extra);
      const t = deleteTexts(ctx.config.lang);
      let confirmations = 0;
      let decidedBy: "user" | "policy" = "user";

      for (;;) {
        // Inspect each target; missing ones are reported without being sent.
        const look = new Inspector(ctx.client, facts, { signal: extra.signal });
        const failed: Failed[] = [];
        const targets: { source: string; path: string; probe: Probe & { kind: "present" } }[] = [];
        for (const it of items) {
          const probe = await look.probe(it.source, it.path);
          if (probe.kind === "present") targets.push({ ...it, probe });
          else
            failed.push({
              ...it,
              kind: probe.kind === "absent" ? "not_found" : "permission_denied",
              message:
                probe.kind === "absent"
                  ? "The path does not exist."
                  : "The item exists but cannot be inspected or deleted.",
            });
        }
        if (targets.length === 0) {
          throw new ToolError(
            failed.every((f) => f.kind === "not_found") ? "not_found" : "permission_denied",
            "Nothing to delete.",
            {
              details: { failed },
            },
          );
        }

        // Decide: always the user's yes, or the trust-client policy without elicitation.
        if (ctx.elicitor.supported()) {
          if (confirmations >= 2) {
            throw new ToolError(
              "conflict",
              "The items changed while the deletion was being confirmed. Nothing was deleted.",
              {
                details: { reason: "changed_before_send", conflicts: [], allowedResolutions: [] },
              },
            );
          }
          confirmations++;
          const folders = targets.filter((x) => x.probe.type === "directory").length;
          const lines = [t.head(targets.length, targets.length - folders, folders), "----"];
          targets.forEach((x, i) => {
            const kind =
              x.probe.type === "directory"
                ? t.folder(x.probe.childCount ?? 0)
                : `${t.file}, ${formatSize(x.probe.size)}`;
            lines.push(
              `${i + 1}. ${displayPath(x.source, x.path)}（${kind}, ${formatTime(x.probe.modified)}）`,
            );
            if (x.path.includes(TEMP_MARKER)) lines.push(`   ${t.tempNote}`);
          });
          lines.push("----", t.warning);
          const answer = await askUser(
            ctx.elicitor,
            { message: lines.join("\n"), confirmDescription: t.confirm(targets.length) },
            {
              timeout: ctx.config.confirmTimeoutMs,
              signal: extra.signal,
              relatedRequestId: extra.requestId,
            },
          );
          if (!answer.ok) {
            if (answer.aborted) throw new ToolError("cancelled", "The tool call was cancelled.");
            return {
              structured: {
                status: "cancelled" as const,
                cancelReason: answer.reason,
                decidedBy: "user" as const,
                succeeded: [],
                failed,
              },
              note: cancelMessage(answer.reason),
            };
          }
          decidedBy = "user";
        } else if (ctx.config.confirmPolicy === "strict") {
          throw new ToolError(
            "confirmation_required",
            "Deleting needs the user's confirmation, but the client does not support it (elicitation), and FILEBROWSER_CONFIRM_POLICY is strict. Nothing was deleted. Tell the user; do not retry.",
            { details: { reason: ["delete"], alternatives: [] } },
          );
        } else {
          // trust-client without a prompt: two steps, bound to these items (design §6.2.7).
          const plan = targets.map((x) => ({
            action: "delete",
            source: x.source,
            path: x.path,
            type: x.probe.type,
            size: x.probe.size,
            modified: x.probe.modified,
            ...(x.probe.type === "directory" ? { childCount: x.probe.childCount ?? 0 } : {}),
          }));
          requireApproval(
            ctx.approvals,
            "fb_delete",
            { code: args.approvalCode, args },
            plan,
            plan,
          );
          decidedBy = "policy";
        }

        // Recheck inside the lock, then send.
        const outcome = await ctx.lock.run(extra.signal, async () => {
          const fresh = new Inspector(ctx.client, facts, {});
          for (const x of targets) {
            if (!sameProbe(x.probe, await fresh.probe(x.source, x.path))) return "changed" as const;
          }
          const run = makeRunCtx(deps, "fb_delete", call);
          const ops = targets.map((x) => ({ toSource: x.source, to: x.path }));
          return run.send(ops, [], (signal) =>
            ctx.client.bulkDelete(
              targets.map((x) => ({ source: x.source, path: x.path })),
              { signal },
            ),
          );
        });
        if (outcome === "changed") {
          if (decidedBy === "user") continue; // ask once more (max 2)
          throw new ToolError(
            "conflict",
            "The items changed before they were deleted. Nothing was deleted.",
            {
              details: { reason: "changed_before_send", conflicts: [], allowedResolutions: [] },
            },
          );
        }

        const succeeded = outcome.succeeded.map((x) => ({ source: x.source, path: x.path }));
        for (const x of outcome.failed) {
          failed.push({
            source: x.source,
            path: x.path,
            kind: kindFromItemMessage(x.message ?? ""),
            message: sanitizeServerMessage(x.message ?? ""),
          });
        }
        if (succeeded.length === 0) {
          const kinds = new Set(failed.map((f) => f.kind));
          throw new ToolError(
            kinds.size === 1 ? (failed[0]?.kind as ToolError["kind"]) : "server_error",
            "Nothing was deleted.",
            {
              details: { failed },
            },
          );
        }
        return {
          structured: {
            status: failed.length > 0 ? ("partial" as const) : ("completed" as const),
            decidedBy,
            succeeded,
            failed,
          },
        };
      }
    },
  });
