// Overwrite by "create under a temporary name, then rename over the target" (design §6.2.5).
// Used by fb_write_file, fb_copy and fb_archive. A failure while creating leaves the
// existing file untouched; once the temporary item is sent, the steps run to the end
// even if the tool call is cancelled.

import type { FileBrowserClient } from "../client/api.js";
import { kindFromItemMessage, sanitizeServerMessage, ToolError } from "../client/errors.js";
import { baseName, Inspector, type Probe, parentOf, sameProbe } from "./inspect.js";
import { temporaryName } from "./names.js";
import { joinPath } from "./paths.js";
import type { ServerFacts } from "./state.js";
import type { RunCtx } from "./writeflow.js";

export interface ReplaceArgs {
  client: FileBrowserClient;
  facts: ServerFacts;
  run: RunCtx;
  source: string;
  target: string;
  /** State of the target when the user approved (compared again before the rename). */
  approved: Probe;
  /** Create the new content at `tempPath`. Receives no abort signal on purpose. */
  create: (tempPath: string) => Promise<void>;
  /** For recovery records. */
  from?: { source: string; path: string };
}

export async function replaceViaTemp(args: ReplaceArgs): Promise<void> {
  const { client, facts, run, source, target } = args;
  const look = () => new Inspector(client, facts, {});

  // Step 2: a free temporary name next to the target.
  let tempPath: string | undefined;
  for (let i = 0; i < 5 && tempPath === undefined; i++) {
    const candidate = joinPath(parentOf(target), temporaryName(baseName(target)));
    if ((await look().probe(source, candidate)).kind === "absent") tempPath = candidate;
  }
  if (tempPath === undefined) {
    throw new ToolError("server_error", "Could not find a free temporary name.", {
      source,
      path: target,
    });
  }
  const temp = tempPath;
  const op = {
    ...(args.from ? { fromSource: args.from.source, from: args.from.path } : {}),
    toSource: source,
    to: target,
  };

  // Step 3: create under the temporary name.
  try {
    await run.send([op], [temp], () => args.create(temp));
  } catch (err) {
    if (err instanceof ToolError && err.kind === "timeout" && err.details?.sent === true) {
      // Result unknown: never delete the temporary item (the server may still be writing).
      run.leftovers.push({
        source,
        path: temp,
        kind: "unknown",
        originalStillExists: true,
        intendedPath: target,
      });
      throw err;
    }
    // A clear failure: the existing file is untouched. Remove what we created, if anything.
    if (
      (
        await look()
          .probe(source, temp)
          .catch(() => ({ kind: "unknown" }) as Probe)
      ).kind === "present"
    ) {
      try {
        await client.deleteResource(source, temp);
      } catch {
        run.leftovers.push({
          source,
          path: temp,
          kind: "partial_copy",
          originalStillExists: true,
          intendedPath: target,
        });
      }
    }
    throw err;
  }

  // Step 4: the temporary item must be readable (an exclusion rule may hide it).
  const created = await look().probe(source, temp);
  if (created.kind !== "present") {
    run.leftovers.push({
      source,
      path: temp,
      kind: "unreachable_temp",
      originalStillExists: true,
      intendedPath: target,
    });
    throw new ToolError(
      "server_error",
      "The new content was written under a temporary name that the server does not let us read (probably an exclusion rule). The existing file was not replaced.",
      { source, path: target, details: { leftovers: run.leftovers } },
    );
  }

  // Step 5: the target must still be what the user approved.
  const now = await look().probe(source, target);
  if (!sameProbe(now, args.approved)) {
    run.leftovers.push({
      source,
      path: temp,
      kind: "temp_with_new_content",
      originalStillExists: now.kind !== "absent",
      intendedPath: target,
    });
    throw new ToolError(
      "conflict",
      "The destination changed before it was replaced, so it was left as it is. The new content is under the temporary name in leftovers.",
      {
        source,
        path: target,
        details: {
          reason: "changed_before_send",
          conflicts: [],
          allowedResolutions: [],
          leftovers: run.leftovers,
        },
      },
    );
  }

  // Step 6: rename over the target (atomic on the server's disk).
  const failure = (message: string) => {
    run.leftovers.push({
      source,
      path: temp,
      kind: "temp_with_new_content",
      originalStillExists: true,
      intendedPath: target,
    });
    return new ToolError(
      message ? kindFromItemMessage(message) : "server_error",
      `Replacing the existing file failed${message ? ` (server: ${sanitizeServerMessage(message)})` : ""}. The existing file is unchanged; the new content is under the temporary name in leftovers. Use fb_rename to move it into place if needed.`,
      { source, path: target, details: { leftovers: run.leftovers } },
    );
  };
  let result: Awaited<ReturnType<FileBrowserClient["moveCopy"]>>;
  try {
    result = await run.send(
      [{ fromSource: source, from: temp, toSource: source, to: target }],
      [temp],
      () =>
        client.moveCopy("rename", [
          { fromSource: source, fromPath: temp, toSource: source, toPath: target },
        ]),
    );
  } catch (err) {
    if (err instanceof ToolError && err.kind === "timeout") {
      run.leftovers.push({
        source,
        path: temp,
        kind: "unknown",
        originalStillExists: true,
        intendedPath: target,
      });
      throw err;
    }
    throw failure(err instanceof ToolError ? err.message : "");
  }
  if (result.failed.length > 0) throw failure(result.failed[0]?.message ?? "");
}
