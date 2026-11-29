// Source name resolution (design §5.1).

import { ToolError } from "../client/errors.js";
import type { ServerFacts, SourceInfo } from "./state.js";

/**
 * Resolve the source for a tool call: argument, then FILEBROWSER_DEFAULT_SOURCE,
 * then the only accessible source. Sources outside FILEBROWSER_ALLOWED_SOURCES (or
 * not accessible to the user) are reported as source_not_found without saying which.
 */
export function resolveSource(facts: ServerFacts, requested: string | undefined): SourceInfo {
  const name = requested ?? facts.defaultSource ?? undefined;
  if (name === undefined) {
    throw new ToolError(
      "invalid_argument",
      "No source was given and there is no default. Call fb_list_sources and pass `source`.",
    );
  }
  const info = facts.sources.find((s) => s.name === name);
  if (!info) {
    throw new ToolError(
      "source_not_found",
      "The source does not exist or is not available. Use fb_list_sources to see the available sources.",
      { source: name },
    );
  }
  return info;
}
