// Pieces shared by the write tools: annotations, output fields (design §6.2.11),
// and turning a flow outcome into a tool result.

import { z } from "zod";
import { previousOperationSchema } from "../core/recovery.js";
import type { ServerFacts } from "../core/state.js";
import {
  type CallInfo,
  cancelReasonSchema,
  conflictOutSchema,
  decidedBySchema,
  type FlowDeps,
  type FlowOutcome,
  leftoverSchema,
  statusSchema,
} from "../core/writeflow.js";
import type { Extra, ToolContext, ToolOutput } from "./common.js";

/** Writes that may overwrite (design §6.1). */
export const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export const WRITE_NOTE =
  "Overwrites, writes to another source and writes into shared locations need the user's confirmation; if the user cancels, do not retry with different arguments on your own. After a timeout or interruption, check the state (fb_list_dir, fb_get_info) before retrying.";

/** Output fields every confirming write tool has. */
export const commonOutput = {
  status: statusSchema,
  cancelReason: cancelReasonSchema.optional(),
  decidedBy: decidedBySchema,
  createdFolders: z.array(z.string()).optional(),
  leftovers: z.array(leftoverSchema).optional(),
  previousOperation: previousOperationSchema.optional(),
};

export const conflictsOutput = { conflicts: z.array(conflictOutSchema) };

export function flowDeps(ctx: ToolContext, facts: ServerFacts): FlowDeps {
  return {
    config: ctx.config,
    client: ctx.client,
    facts,
    lock: ctx.lock,
    recovery: ctx.recovery,
    elicitor: ctx.elicitor,
    log: ctx.log,
    approvals: ctx.approvals,
  };
}

const PROGRESS_INTERVAL_MS = 10_000;

/**
 * Call info for the write flow. If the client sent a progressToken, progress
 * notifications are sent every 10 s while waiting (design §5.4); `progress` is the
 * elapsed seconds, which keeps increasing as the spec requires.
 */
export function callInfo(extra: Extra): CallInfo {
  const token = extra._meta?.progressToken;
  const info: CallInfo = { signal: extra.signal, requestId: extra.requestId };
  if (token !== undefined) {
    const started = Date.now();
    info.progress = (message) => {
      const timer = setInterval(() => {
        extra
          .sendNotification({
            method: "notifications/progress",
            params: {
              progressToken: token,
              progress: Math.round((Date.now() - started) / 1000),
              message,
            },
          })
          .catch(() => {});
      }, PROGRESS_INTERVAL_MS);
      timer.unref();
      return () => clearInterval(timer);
    };
  }
  return info;
}

/** Common fields of a flow outcome, ready to spread into a tool's structured output. */
export function commonFields(
  outcome: FlowOutcome<unknown>,
): Record<string, unknown> & { status: "completed" | "cancelled" } {
  if (outcome.status === "cancelled") {
    return {
      status: "cancelled",
      cancelReason: outcome.cancelReason,
      decidedBy: outcome.decidedBy,
      conflicts: outcome.conflicts,
    };
  }
  const fields: Record<string, unknown> & { status: "completed" } = {
    status: "completed",
    decidedBy: outcome.decidedBy,
    conflicts: outcome.conflicts,
  };
  if (outcome.createdFolders.length > 0) fields.createdFolders = outcome.createdFolders;
  if (outcome.leftovers.length > 0) fields.leftovers = outcome.leftovers;
  return fields;
}

export function result<O>(structured: O, outcome: FlowOutcome<unknown>): ToolOutput<O> {
  return outcome.status === "cancelled" ? { structured, note: outcome.message } : { structured };
}
