// Asking the user (Elicitation) and judging the answer (design §6.2.4).

import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { CancelReason } from "./messages.js";

export interface ElicitParams {
  message: string;
  requestedSchema: {
    type: "object";
    properties: Record<string, Record<string, unknown>>;
    required: string[];
  };
}

export interface ElicitResult {
  action: "accept" | "decline" | "cancel";
  content?: Record<string, unknown>;
}

export interface Elicitor {
  /** Whether the client declared form elicitation. */
  supported(): boolean;
  ask(
    params: ElicitParams,
    opts: { timeout: number; signal: AbortSignal; relatedRequestId: string | number },
  ): Promise<ElicitResult>;
}

export type Choice = "rename" | "overwrite";

export interface Question {
  message: string;
  /** Conflict resolution: enum values in this fixed order, cancel first. */
  choices?: ("cancel" | Choice)[];
  choiceDescription?: string;
  /** Yes/no approval (external operations). */
  confirmDescription?: string;
}

export type Answer =
  | { ok: true; choice: Choice | undefined }
  | { ok: false; reason: CancelReason; aborted?: boolean };

export function buildSchema(q: Question): ElicitParams["requestedSchema"] {
  const properties: ElicitParams["requestedSchema"]["properties"] = {};
  const required: string[] = [];
  if (q.choices) {
    properties.choice = {
      type: "string",
      enum: q.choices,
      default: "cancel",
      description: q.choiceDescription ?? "",
    };
    required.push("choice");
  }
  if (q.confirmDescription !== undefined) {
    properties.confirm = { type: "boolean", default: false, description: q.confirmDescription };
    required.push("confirm");
  }
  return { type: "object", properties, required };
}

/** Run when the user may decide. Anything but a clean, exact accept is a cancellation. */
export async function askUser(
  elicitor: Elicitor,
  q: Question,
  opts: { timeout: number; signal: AbortSignal; relatedRequestId: string | number },
): Promise<Answer> {
  let result: ElicitResult;
  try {
    result = await elicitor.ask({ message: q.message, requestedSchema: buildSchema(q) }, opts);
  } catch (err) {
    if (opts.signal.aborted) return { ok: false, reason: "dismissed", aborted: true };
    if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) {
      return { ok: false, reason: "timeout" };
    }
    if (err instanceof McpError && err.code === ErrorCode.InvalidParams) {
      return { ok: false, reason: "invalid_response" };
    }
    return { ok: false, reason: "client_error" };
  }
  if (opts.signal.aborted) return { ok: false, reason: "dismissed", aborted: true };
  return judge(q, result);
}

export function judge(q: Question, result: ElicitResult): Answer {
  if (result.action === "decline") return { ok: false, reason: "declined" };
  if (result.action !== "accept") return { ok: false, reason: "dismissed" };
  const content = result.content ?? {};
  let choice: Choice | undefined;
  if (q.choices) {
    const value = content.choice;
    if (typeof value !== "string" || !(q.choices as string[]).includes(value)) {
      return { ok: false, reason: "invalid_response" };
    }
    if (value === "cancel") return { ok: false, reason: "unconfirmed" };
    choice = value as Choice;
  }
  if (q.confirmDescription !== undefined) {
    const value = content.confirm;
    if (typeof value !== "boolean") return { ok: false, reason: "invalid_response" };
    if (value !== true) return { ok: false, reason: "unconfirmed" };
  }
  return { ok: true, choice };
}
