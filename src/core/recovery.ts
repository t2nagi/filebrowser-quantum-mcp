// Record of a write that timed out or was cancelled after it was sent (design §5.4).
// Attached once as `previousOperation` to the next tool result.

import { z } from "zod";
import { sanitizeServerMessage } from "../client/errors.js";
import type { Logger } from "../log.js";

const TTL_MS = 60 * 60 * 1000;

export const plannedOperationSchema = z.strictObject({
  fromSource: z.string().optional(),
  from: z.string().optional(),
  toSource: z.string(),
  to: z.string(),
});
export type PlannedOperation = z.output<typeof plannedOperationSchema>;

export const previousOperationSchema = z
  .strictObject({
    tool: z.string(),
    at: z.string(),
    plannedOperations: z.array(plannedOperationSchema),
    tempPaths: z.array(z.string()),
    sent: z.boolean(),
    outcome: z.literal("unknown"),
    message: z.string(),
  })
  .describe(
    "A previous write that timed out or was cancelled after it was sent. It may have completed on the server: check the state (fb_list_dir, fb_get_info) before retrying.",
  );
export type PreviousOperation = z.output<typeof previousOperationSchema>;

export class RecoveryLog {
  private last: PreviousOperation | undefined;

  constructor(
    private readonly log: Logger,
    private readonly now: () => number = Date.now,
  ) {}

  record(tool: string, ops: PlannedOperation[], tempPaths: string[], message: string): void {
    const entry: PreviousOperation = {
      tool,
      at: new Date(this.now()).toISOString(),
      plannedOperations: ops,
      tempPaths,
      sent: true,
      outcome: "unknown",
      message: sanitizeServerMessage(message),
    };
    this.last = entry;
    // warn: visible with the default log level. Source names and in-source paths only.
    this.log.warn(
      `${tool}: the request was sent but its result is unknown (${entry.message}). Planned: ${ops
        .map((o) => `${o.fromSource ? `${o.fromSource}:${o.from} -> ` : ""}${o.toSource}:${o.to}`)
        .join("; ")}${tempPaths.length ? `; temporary: ${tempPaths.join(", ")}` : ""}`,
    );
  }

  /** The pending record, once. */
  take(): PreviousOperation | undefined {
    const entry = this.last;
    this.last = undefined;
    if (!entry || this.now() - Date.parse(entry.at) > TTL_MS) return undefined;
    return entry;
  }
}
