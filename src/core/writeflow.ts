// The common flow of every write tool (design §6.2.2):
//   inspect -> decide (maybe ask the user) -> lock -> recheck -> pick names -> execute.
// Steps before the lock never write.

import { z } from "zod";
import type { FileBrowserClient } from "../client/api.js";
import { ToolError } from "../client/errors.js";
import { certainlyNotSent } from "../client/http.js";
import type { Config } from "../config.js";
import type { Logger } from "../log.js";
import { type ApprovalInput, type Approvals, requireApproval } from "./approvals.js";
import { askUser, type Elicitor, type Question } from "./confirm.js";
import { displayPath, displaySource, formatSize, formatTime } from "./display.js";
import { baseName, Inspector, type Probe, parentOf, sameProbe } from "./inspect.js";
import type { WriteLock } from "./lock.js";
import {
  type CancelReason,
  cancelMessage,
  type Lang,
  texts,
  type Verb,
  verbLabel,
} from "./messages.js";
import { alternativeNames, foldName } from "./names.js";
import { joinPath } from "./paths.js";
import type { PlannedOperation, RecoveryLog } from "./recovery.js";
import type { ServerFacts, SourceInfo } from "./state.js";

// ---- Shared output pieces (design §6.2.11) -------------------------------

export const leftoverSchema = z.strictObject({
  source: z.string(),
  path: z.string(),
  kind: z.enum([
    "temp_with_new_content",
    "unreachable_temp",
    "partial_copy",
    "unknown",
    "created_folder",
  ]),
  originalStillExists: z.boolean(),
  intendedPath: z.string().optional(),
});
export type Leftover = z.output<typeof leftoverSchema>;

export const conflictOutSchema = z.strictObject({
  from: z.string().optional(),
  to: z.string(),
  resolution: z.enum(["overwritten", "renamed", "cancelled"]),
  renamedTo: z.string().optional(),
});
export type ConflictOut = z.output<typeof conflictOutSchema>;

export const statusSchema = z.enum(["completed", "partial", "cancelled"]);
export const cancelReasonSchema = z.enum([
  "declined",
  "dismissed",
  "unconfirmed",
  "timeout",
  "invalid_response",
  "client_error",
]);
export const decidedBySchema = z.enum(["user", "argument", "policy"]).nullable();
export type DecidedBy = z.output<typeof decidedBySchema>;

export const onConflictArg = z
  .enum(["ask", "overwrite", "rename"])
  .default("ask")
  .describe(
    'What to do if the destination exists. "ask" (default): the user decides. "rename": save as name(1).ext without asking. "overwrite": still needs the user\'s confirmation.',
  );

// ---- Flow types -----------------------------------------------------------

export interface FlowItem {
  fromSource?: string;
  from?: string;
  /** Shown on the confirmation screen. */
  fromInfo?: { size: number; modified: string };
  toSource: string;
  /** Requested destination (already normalized by normalizePath). */
  to: string;
  newType: "file" | "directory";
  newSize?: number;
  /** Extra warning lines for this item on the confirmation screen. */
  warnings?: string[];
}

export interface Prepared {
  item: FlowItem;
  /** Destination as it will be sent (new segments NFC). */
  dest: string;
  missing: string[];
  existing: Probe;
  shared: boolean;
}

export interface Final extends Prepared {
  finalTo: string;
  resolution: "new" | "overwrite" | "rename" | "existing_ok";
}

export interface RunCtx {
  createdFolders: string[];
  leftovers: Leftover[];
  signal: AbortSignal;
  /** Create missing parent folders (copy / move / rename / unarchive do not create them). */
  createParents(source: string, folders: string[]): Promise<void>;
  /**
   * Send a write. If the result is unknown afterwards (timeout, cancel, broken
   * connection), record it for recovery and report "may have completed".
   */
  send<T>(
    ops: PlannedOperation[],
    temps: string[],
    fn: (signal: AbortSignal | undefined) => Promise<T>,
  ): Promise<T>;
}

export interface FlowSpec<R> {
  tool: string;
  verb: Verb;
  items: FlowItem[];
  onConflict: "ask" | "overwrite" | "rename";
  crossSource: boolean;
  renameStyle: (p: Prepared) => "file" | "folder";
  /** Decide what an existing destination means. Default: a conflict. May throw. */
  classify?: (p: Prepared) => "conflict" | "ok";
  /** True when overwriting this item must not be offered (design §6.2.3). */
  blockOverwrite?: (p: Prepared) => boolean;
  /** Overwrite is never possible for this tool (fb_unarchive). */
  neverOverwrite?: boolean;
  /** Checks once the destinations are inspected, before anything is decided. May throw. */
  precheck?: (prepared: Prepared[]) => void;
  /** Extra warning lines for an item on the confirmation screen. */
  itemWarnings?: (p: Prepared) => string[];
  /** Shown when overwriting may leave a temporary file behind. */
  tempMayRemain?: boolean;
  /** This call's approvalCode and arguments, for the two-step approval (design §6.2.7). */
  approval: ApprovalInput;
  execute: (finals: Final[], run: RunCtx) => Promise<R>;
}

export interface FlowDeps {
  config: Config;
  client: FileBrowserClient;
  facts: ServerFacts;
  lock: WriteLock;
  recovery: RecoveryLog;
  elicitor: Elicitor;
  log: Logger;
  approvals: Approvals;
}

export interface CallInfo {
  signal: AbortSignal;
  requestId: string | number;
  /** Start progress notifications while waiting (design §5.4); returns a stop function. */
  progress?: (message: string) => () => void;
}

async function withProgress<T>(call: CallInfo, message: string, fn: () => Promise<T>): Promise<T> {
  const stop = call.progress?.(message);
  try {
    return await fn();
  } finally {
    stop?.();
  }
}

export type FlowOutcome<R> =
  | {
      status: "completed";
      result: R;
      conflicts: ConflictOut[];
      decidedBy: DecidedBy;
      createdFolders: string[];
      leftovers: Leftover[];
      finals: Final[];
    }
  | {
      status: "cancelled";
      cancelReason: CancelReason;
      message: string;
      conflicts: ConflictOut[];
      decidedBy: DecidedBy;
    };

const MAX_CONFIRM_ITEMS = 20;

// ---- Helpers ----------------------------------------------------------------

export function assertWritable(
  config: Config,
  facts: ServerFacts,
  sources: string[],
): SourceInfo[] {
  return [...new Set(sources)].map((name) => {
    const info = facts.sources.find((s) => s.name === name);
    if (!info) {
      throw new ToolError(
        "source_not_found",
        "The source does not exist or is not available. Use fb_list_sources to see the available sources.",
        { source: name },
      );
    }
    if (config.readOnly || !info.writable) {
      throw new ToolError(
        "read_only",
        "This MCP server is not allowed to write to the source (FILEBROWSER_READ_ONLY / FILEBROWSER_WRITABLE_SOURCES).",
        { source: name },
      );
    }
    return info;
  });
}

function overwritable(spec: FlowSpec<unknown>, p: Prepared): boolean {
  if (spec.neverOverwrite) return false;
  if (p.existing.kind !== "present") return false;
  if (p.existing.type === "directory" || p.item.newType !== "file") return false;
  return !spec.blockOverwrite?.(p);
}

function existingInfo(p: Prepared): { type: string; size: number; modified: string } | null {
  return p.existing.kind === "present"
    ? { type: p.existing.type, size: p.existing.size, modified: p.existing.modified }
    : null;
}

async function prepareAll(spec: FlowSpec<unknown>, inspector: Inspector): Promise<Prepared[]> {
  const out: Prepared[] = [];
  for (const item of spec.items) {
    const resolved = await inspector.resolve(item.toSource, item.to);
    const existing = await inspector.probe(item.toSource, resolved.path);
    const shared = await inspector.isShared(item.toSource, resolved.path);
    out.push({ item, dest: resolved.path, missing: resolved.missing, existing, shared });
  }
  return out;
}

function sameState(a: Prepared[], b: Prepared[]): boolean {
  return a.every((x, i) => {
    const y = b[i];
    return (
      y !== undefined &&
      x.dest === y.dest &&
      x.shared === y.shared &&
      x.missing.join("\n") === y.missing.join("\n") &&
      sameProbe(x.existing, y.existing)
    );
  });
}

/** First free alternative name, checked by listing, reservations and a direct GET. */
async function freeName(
  deps: FlowDeps,
  inspector: Inspector,
  p: Prepared,
  style: "file" | "folder",
  taken: Set<string>,
  probe: boolean,
): Promise<string | undefined> {
  const parent = parentOf(p.dest);
  const names = new Set(((await inspector.list(p.item.toSource, parent)) ?? []).map(foldName));
  for (const candidate of alternativeNames(baseName(p.dest), style)) {
    const path = joinPath(parent, candidate);
    const key = foldName(path);
    if (names.has(foldName(candidate)) || taken.has(key)) continue;
    if (deps.lock.isReserved(p.item.toSource, path)) continue;
    if (probe && (await inspector.probe(p.item.toSource, path)).kind !== "absent") continue;
    return path;
  }
  return undefined;
}

function conflictError(
  deps: FlowDeps,
  spec: FlowSpec<unknown>,
  conflicts: Prepared[],
  suggestions: Map<Prepared, string | undefined>,
  reason: "exists" | "changed_before_send" | "no_free_name",
): ToolError {
  const all = conflicts.every((p) => overwritable(spec, p));
  const allowed: ("overwrite" | "rename")[] =
    reason !== "exists"
      ? []
      : deps.config.confirmPolicy === "trust-client" && all
        ? ["overwrite", "rename"]
        : ["rename"];
  const messages = {
    exists:
      'The destination already exists. Ask the user whether to save under a new name (onConflict: "rename") or to stop.' +
      (allowed.includes("overwrite")
        ? ""
        : ' Overwriting is not possible with this client and settings: it needs a client that supports elicitation, or the user changing FILEBROWSER_CONFIRM_POLICY. Do not retry with onConflict "overwrite".'),
    changed_before_send:
      "The destination changed while the operation was being confirmed, so nothing was done. Check the current state and ask the user again.",
    no_free_name:
      "No free alternative name was found (tried name(1) to name(1000)). Nothing was done.",
  };
  return new ToolError("conflict", messages[reason], {
    details: {
      reason,
      conflicts: conflicts.map((p) => {
        const entry: Record<string, unknown> = {
          toSource: p.item.toSource,
          to: p.dest,
          existing: existingInfo(p),
          overwritable: overwritable(spec, p),
        };
        if (p.item.from !== undefined) {
          entry.fromSource = p.item.fromSource;
          entry.from = p.item.from;
        }
        const suggested = suggestions.get(p);
        if (suggested !== undefined) entry.suggestedName = baseName(suggested);
        return entry;
      }),
      allowedResolutions: allowed,
    },
  });
}

function buildQuestion(
  lang: Lang,
  spec: FlowSpec<unknown>,
  prepared: Prepared[],
  conflicts: Prepared[],
  askChoice: boolean,
  offerOverwrite: boolean,
  external: boolean,
  example: string,
): Question {
  const t = texts(lang);
  const lines: string[] = [];
  const shown = askChoice ? conflicts : prepared;
  const folders = shown.filter(
    (p) => p.existing.kind === "present" && p.existing.type === "directory",
  ).length;
  lines.push(
    `[${verbLabel(lang, spec.verb)}] ${askChoice ? t.conflictHead(shown.length, shown.length - folders, folders) : t.externalHead}`,
  );
  const first = prepared[0]?.item;
  lines.push(
    t.sources(
      first?.fromSource === undefined ? undefined : displaySource(first.fromSource),
      displaySource(first?.toSource ?? ""),
    ),
  );
  lines.push("----");
  shown.forEach((p, i) => {
    const n = `${i + 1}. `;
    const pad = " ".repeat(n.length);
    if (p.item.from !== undefined && p.item.fromSource !== undefined) {
      const info = p.item.fromInfo
        ? `（${formatSize(p.item.fromInfo.size)}, ${formatTime(p.item.fromInfo.modified)}）`
        : "";
      lines.push(`${n}${t.from}: ${displayPath(p.item.fromSource, p.item.from)}${info}`);
      lines.push(
        `${pad}${t.to}: ${displayPath(p.item.toSource, p.dest)}${existingSuffix(lang, p)}`,
      );
    } else {
      lines.push(`${n}${displayPath(p.item.toSource, p.dest)}${existingSuffix(lang, p)}`);
      if (askChoice && p.item.newSize !== undefined) {
        lines.push(`${pad}${texts(lang).newContent(formatSize(p.item.newSize))}`);
      }
    }
    if (
      askChoice &&
      p.existing.kind === "present" &&
      p.item.newSize !== undefined &&
      p.item.newSize < p.existing.size / 2
    ) {
      lines.push(`${pad}${t.shrink}`);
    }
    for (const w of [...(p.item.warnings ?? []), ...(spec.itemWarnings?.(p) ?? [])]) {
      lines.push(`${pad}${w}`);
    }
  });
  lines.push("----");
  if (external) {
    if (spec.crossSource) lines.push(t.crossSource);
    if (prepared.some((p) => p.shared)) lines.push(t.shared);
  }
  if (askChoice) {
    lines.push(t.choices(offerOverwrite, example));
    if (!offerOverwrite) lines.push(t.noOverwrite);
    if (offerOverwrite && spec.tempMayRemain) lines.push(t.tempMayRemain);
  }
  const question: Question = { message: lines.join("\n") };
  if (askChoice) {
    question.choices = offerOverwrite ? ["cancel", "rename", "overwrite"] : ["cancel", "rename"];
    question.choiceDescription = t.choiceDescription(offerOverwrite);
  }
  if (external) question.confirmDescription = t.confirmDescription(t.approveExternal);
  return question;
}

function existingSuffix(lang: Lang, p: Prepared): string {
  const t = texts(lang);
  if (p.existing.kind === "present") {
    return `（${t.existing} ${formatSize(p.existing.size)}, ${formatTime(p.existing.modified)}）`;
  }
  if (p.existing.kind === "unknown") return `（${t.unknownExisting}）`;
  return `（${t.newItem}）`;
}

// ---- The flow -----------------------------------------------------------------

export async function runWriteFlow<R>(
  deps: FlowDeps,
  spec: FlowSpec<R>,
  call: CallInfo,
): Promise<FlowOutcome<R>> {
  const { config, elicitor } = deps;
  const canAsk = elicitor.supported();
  let confirmations = 0;
  let decidedBy: DecidedBy = null;

  for (;;) {
    // Steps 4-5: inspect and decide. Nothing is written.
    const inspector = new Inspector(deps.client, deps.facts, { signal: call.signal });
    const prepared = await prepareAll(spec as FlowSpec<unknown>, inspector);
    spec.precheck?.(prepared);
    const conflicts = prepared.filter(
      (p) => p.existing.kind !== "absent" && (spec.classify?.(p) ?? "conflict") === "conflict",
    );
    const external = spec.crossSource || prepared.some((p) => p.shared);
    const lossy = conflicts.length > 0 && spec.onConflict !== "rename";
    const needsConfirm = lossy || external;
    const offerOverwrite =
      conflicts.length > 0 && conflicts.every((p) => overwritable(spec as FlowSpec<unknown>, p));

    if (needsConfirm && spec.items.length > MAX_CONFIRM_ITEMS) {
      const reasons: string[] = [];
      if (lossy) reasons.push("overwrite");
      if (spec.crossSource) reasons.push("cross_source");
      if (prepared.some((p) => p.shared)) reasons.push("shared_destination");
      throw new ToolError(
        "too_many_items",
        `Operations that need the user's confirmation are limited to ${MAX_CONFIRM_ITEMS} items. Split the call. With onConflict "rename" and no conflicts or external writes, up to 100 items are allowed.`,
        { details: { max: MAX_CONFIRM_ITEMS, count: spec.items.length, reasons } },
      );
    }

    const suggestions = new Map<Prepared, string | undefined>();
    for (const p of conflicts) {
      suggestions.set(p, await freeName(deps, inspector, p, spec.renameStyle(p), new Set(), false));
    }

    let resolution: "overwrite" | "rename" | undefined;
    if (!needsConfirm) {
      resolution = conflicts.length > 0 ? "rename" : undefined;
      decidedBy = conflicts.length > 0 ? "argument" : decidedBy;
    } else if (canAsk) {
      if (confirmations >= 2)
        throw conflictError(
          deps,
          spec as FlowSpec<unknown>,
          conflicts,
          suggestions,
          "changed_before_send",
        );
      confirmations++;
      const firstSuggestion = conflicts.map((p) => suggestions.get(p)).find((s) => s !== undefined);
      const question = buildQuestion(
        config.lang,
        spec as FlowSpec<unknown>,
        prepared,
        conflicts,
        lossy,
        offerOverwrite,
        external,
        firstSuggestion ? baseName(firstSuggestion) : "name(1).ext",
      );
      const answer = await withProgress(call, "Waiting for the user's confirmation", () =>
        askUser(elicitor, question, {
          timeout: config.confirmTimeoutMs,
          signal: call.signal,
          relatedRequestId: call.requestId,
        }),
      );
      if (!answer.ok) {
        if (answer.aborted) throw new ToolError("cancelled", "The tool call was cancelled.");
        return {
          status: "cancelled",
          cancelReason: answer.reason,
          message: cancelMessage(answer.reason),
          conflicts: conflicts.map((p) => cancelledConflict(p)),
          decidedBy: "user",
        };
      }
      resolution = lossy ? answer.choice : conflicts.length > 0 ? "rename" : undefined;
      decidedBy = "user";
    } else {
      // No elicitation (design §6.2.6, §6.2.7, §6.2.8).
      const reasons: string[] = [];
      const strict = config.confirmPolicy === "strict";
      if (external && strict) {
        if (spec.crossSource) reasons.push("cross_source");
        if (prepared.some((p) => p.shared)) reasons.push("shared_destination");
      }
      if (conflicts.length > 0) {
        if (spec.onConflict === "ask") {
          if (reasons.length === 0)
            throw conflictError(deps, spec as FlowSpec<unknown>, conflicts, suggestions, "exists");
        } else if (spec.onConflict === "overwrite") {
          if (strict) reasons.push("overwrite");
          else if (!offerOverwrite)
            throw conflictError(deps, spec as FlowSpec<unknown>, conflicts, suggestions, "exists");
          else resolution = "overwrite";
        }
      }
      if (reasons.length > 0) {
        throw new ToolError(
          "confirmation_required",
          "This needs the user's confirmation, but the client does not support it (elicitation), and FILEBROWSER_CONFIRM_POLICY is strict. Nothing was done. Tell the user; do not retry the same call." +
            (reasons.includes("overwrite")
              ? ' Saving under a new name (onConflict: "rename") is possible.'
              : ""),
          {
            details: {
              reason: reasons,
              alternatives: reasons.includes("overwrite") ? ["rename"] : [],
            },
          },
        );
      }
      if (conflicts.length > 0 && resolution === undefined) resolution = "rename";
      decidedBy = external ? "policy" : conflicts.length > 0 ? "argument" : null;
      if (!strict && (resolution === "overwrite" || external)) {
        // trust-client without a prompt: two steps, bound to this state (design §6.2.7).
        decidedBy = "policy";
        const overwritten = new Set(resolution === "overwrite" ? conflicts : []);
        const plan = prepared
          .filter((p) => external || overwritten.has(p))
          .map((p) => ({
            action: overwritten.has(p) ? "overwrite" : "write",
            ...(p.item.from !== undefined
              ? { fromSource: p.item.fromSource ?? p.item.toSource, from: p.item.from }
              : {}),
            toSource: p.item.toSource,
            to: p.dest,
            existing: existingInfo(p),
            ...(spec.crossSource ? { crossSource: true } : {}),
            ...(p.shared ? { sharedDestination: true } : {}),
          }));
        const state = prepared.map((p) => [p.item.toSource, p.dest, p.shared, existingInfo(p)]);
        requireApproval(deps.approvals, spec.tool, spec.approval, state, plan);
      }
    }

    // Step 6: recheck and execute inside the lock.
    const releases: (() => void)[] = [];
    try {
      const outcome = await deps.lock.run(call.signal, async () => {
        const fresh = new Inspector(deps.client, deps.facts, {});
        const recheck = await prepareAll(spec as FlowSpec<unknown>, fresh);
        if (!sameState(prepared, recheck)) return "changed" as const;

        const finals: Final[] = [];
        const taken = new Set<string>();
        for (const p of recheck) {
          const isConflict =
            p.existing.kind !== "absent" && (spec.classify?.(p) ?? "conflict") === "conflict";
          if (!isConflict) {
            finals.push({
              ...p,
              finalTo: p.dest,
              resolution: p.existing.kind === "absent" ? "new" : "existing_ok",
            });
          } else if (resolution === "overwrite") {
            finals.push({ ...p, finalTo: p.dest, resolution: "overwrite" });
          } else {
            const name = await freeName(deps, fresh, p, spec.renameStyle(p), taken, true);
            if (name === undefined)
              throw conflictError(
                deps,
                spec as FlowSpec<unknown>,
                [p],
                suggestions,
                "no_free_name",
              );
            taken.add(foldName(name));
            releases.push(deps.lock.reserve(p.item.toSource, name));
            finals.push({ ...p, finalTo: name, resolution: "rename" });
          }
        }

        const run = makeRunCtx(deps, spec.tool, call);
        try {
          const result = await withProgress(call, "Working on FileBrowser", () =>
            spec.execute(finals, run),
          );
          return { finals, result, run };
        } catch (err) {
          throw withWriteDetails(err, run);
        }
      });

      if (outcome === "changed") {
        if (canAsk && decidedBy === "user") continue; // ask once more (max 2)
        throw conflictError(
          deps,
          spec as FlowSpec<unknown>,
          conflicts,
          suggestions,
          "changed_before_send",
        );
      }
      return {
        status: "completed",
        result: outcome.result,
        conflicts: outcome.finals
          .filter((f) => f.resolution === "overwrite" || f.resolution === "rename")
          .map((f) => {
            const c: ConflictOut = {
              to: f.dest,
              resolution: f.resolution === "overwrite" ? "overwritten" : "renamed",
            };
            if (f.item.from !== undefined) c.from = f.item.from;
            if (f.resolution === "rename") c.renamedTo = f.finalTo;
            return c;
          }),
        decidedBy,
        createdFolders: outcome.run.createdFolders,
        leftovers: outcome.run.leftovers,
        finals: outcome.finals,
      };
    } finally {
      for (const release of releases) release();
    }
  }
}

function cancelledConflict(p: Prepared): ConflictOut {
  const c: ConflictOut = { to: p.dest, resolution: "cancelled" };
  if (p.item.from !== undefined) c.from = p.item.from;
  return c;
}

/**
 * Add what was already created or left behind to a write error (design §5.6: write
 * errors may carry leftovers and createdFolders), so the LLM can tell the user.
 */
export function withWriteDetails(err: unknown, run: RunCtx): unknown {
  if (!(err instanceof ToolError)) return err;
  if (run.leftovers.length === 0 && run.createdFolders.length === 0) return err;
  const details: Record<string, unknown> = { ...(err.details ?? {}) };
  if (run.leftovers.length > 0) details.leftovers = run.leftovers;
  if (run.createdFolders.length > 0) details.createdFolders = run.createdFolders;
  const init: {
    status?: number;
    source?: string;
    path?: string;
    details: Record<string, unknown>;
  } = { details };
  if (err.status !== undefined) init.status = err.status;
  if (err.source !== undefined) init.source = err.source;
  if (err.path !== undefined) init.path = err.path;
  return new ToolError(err.kind, err.message, init);
}

export function makeRunCtx(deps: FlowDeps, tool: string, call: CallInfo): RunCtx {
  const run: RunCtx = {
    createdFolders: [],
    leftovers: [],
    signal: call.signal,
    async createParents(source, folders) {
      for (const folder of folders) {
        try {
          await run.send([{ toSource: source, to: folder }], [], (signal) =>
            deps.client.createFolder(source, folder, { signal }),
          );
          run.createdFolders.push(folder);
        } catch (err) {
          if (!(err instanceof ToolError) || err.kind !== "already_exists") throw err;
          const probe = await new Inspector(deps.client, deps.facts, {}).probe(source, folder);
          if (probe.kind !== "present" || probe.type !== "directory") {
            throw new ToolError(
              "conflict",
              "A parent folder could not be created because something else appeared there.",
              {
                source,
                path: folder,
                details: { reason: "changed_before_send", conflicts: [], allowedResolutions: [] },
              },
            );
          }
        }
      }
    },
    async send(ops, temps, fn) {
      try {
        return await fn(call.signal);
      } catch (err) {
        if (!(err instanceof ToolError)) throw err;
        if (!["timeout", "cancelled", "network_error"].includes(err.kind) || certainlyNotSent(err))
          throw err;
        deps.recovery.record(tool, ops, temps, err.message);
        throw new ToolError(
          "timeout",
          "The request was sent but its result is unknown. The server keeps working after a disconnect, so it has probably completed. Check the state (fb_list_dir, fb_get_info) before the next operation.",
          {
            details: {
              plannedOperations: ops,
              sent: true,
              phase: temps.length ? "temp_created" : "sent",
              leftovers: run.leftovers,
              createdFolders: run.createdFolders,
              cause: err.kind,
            },
          },
        );
      }
    },
  };
  return run;
}
