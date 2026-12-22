// fb_list_shares, fb_create_share, fb_delete_share (design §6.3, §6.5).

import { z } from "zod";
import { ToolError } from "../client/errors.js";
import { askUser } from "../core/confirm.js";
import { displayPath, formatTime } from "../core/display.js";
import { Inspector, sameProbe } from "../core/inspect.js";
import { cancelMessage, shareTexts } from "../core/messages.js";
import { normalizePath } from "../core/paths.js";
import { ownShares } from "../core/shares.js";
import { resolveSource } from "../core/sources.js";
import { assertWritable } from "../core/writeflow.js";
import { defineTool, pathArg, READ_ONLY_ANNOTATIONS, type Registrar, sourceArg } from "./common.js";
import { commonOutput } from "./write-common.js";

const iso = (unixSeconds: number | undefined): string | null =>
  unixSeconds && unixSeconds > 0
    ? new Date(unixSeconds * 1000).toISOString().replace(/\.000Z$/, "Z")
    : null;

const ARCHIVE_EXT = /\.(zip|tar\.gz|tgz|tar|7z|rar)$/i;
const UNIT_SECONDS = { minutes: 60, hours: 3600, days: 86400 } as const;

export const registerListShares: Registrar = (server, ctx) => {
  const outputSchema = z.strictObject({
    shares: z.array(
      z.strictObject({
        id: z.string().describe("Use with fb_delete_share."),
        source: z.string(),
        path: z.string(),
        expires: z.string().nullable(),
        hasPassword: z.boolean(),
        downloads: z.number(),
        downloadsLimit: z.number().nullable(),
        disabled: z
          .boolean()
          .describe(
            "True if the link no longer opens (expired but kept, or you lost the share permission or access to the path). FileBrowser v2.1.1 or later; always false on older servers.",
          ),
      }),
    ),
  });
  return defineTool(server, ctx.log, {
    name: "fb_list_shares",
    title: "List share links",
    description:
      "List your own share links (not the URLs: ask the user to open them in FileBrowser). Use the id with fb_delete_share.",
    inputSchema: z.strictObject({}),
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    handler: async (_args, extra) => {
      const facts = await ctx.state.ready();
      const list = await ctx.client.listShares({ signal: extra.signal });
      return {
        structured: {
          shares: ownShares(list, facts).map((s) => ({
            id: ctx.shareIds.idFor(s.hash),
            source: s.source,
            path: s.path,
            expires: iso(s.entry.expire),
            hasPassword: s.entry.hasPassword === true,
            downloads: s.entry.downloads ?? 0,
            downloadsLimit: s.entry.downloadsLimit ? s.entry.downloadsLimit : null,
            disabled: s.entry.disabled === true,
          })),
        },
      };
    },
  });
};

export const registerCreateShare: Registrar = (server, ctx) => {
  const inputSchema = z.strictObject({
    source: sourceArg,
    path: pathArg("File to share, starting with /."),
    expiresIn: z
      .strictObject({ value: z.number().int().min(1), unit: z.enum(["minutes", "hours", "days"]) })
      .describe(`Required. At most ${ctx.config.maxShareDays} days in total.`),
    password: z.string().min(1).max(256).optional(),
    downloadsLimit: z.number().int().min(1).max(1_000_000).optional(),
  });
  const outputSchema = z.strictObject({
    status: commonOutput.status,
    cancelReason: commonOutput.cancelReason,
    decidedBy: commonOutput.decidedBy,
    previousOperation: commonOutput.previousOperation,
    id: z.string().optional(),
    source: z.string(),
    path: z.string(),
    shareURL: z.string().optional().describe("Give this to the user. It is not shown again."),
    expires: z.string().nullable().optional(),
    hasPassword: z.boolean().optional(),
  });
  return defineTool(server, ctx.log, {
    name: "fb_create_share",
    title: "Create share link (public)",
    description: `Create a public share link: anyone with the link can open the item without logging in. The user must approve every link. ${ctx.config.allowFolderShare ? "Folders can be shared." : "Folders and archives cannot be shared."} If the user declines, do not retry on your own.`,
    inputSchema,
    outputSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    previous: ctx.recovery,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source).name;
      assertWritable(ctx.config, facts, [source]);
      const path = normalizePath(args.path);
      if (path === "/")
        throw new ToolError("invalid_argument", "The root of a source cannot be shared.");
      const seconds = args.expiresIn.value * UNIT_SECONDS[args.expiresIn.unit];
      if (seconds > ctx.config.maxShareDays * 86400) {
        throw new ToolError(
          "invalid_argument",
          `Share links can last at most ${ctx.config.maxShareDays} days (FILEBROWSER_MAX_SHARE_DAYS).`,
        );
      }
      if (!ctx.elicitor.supported()) {
        // Never relaxed, not even by trust-client (design §6.2.8).
        throw new ToolError(
          "confirmation_required",
          "Creating a share link needs the user's confirmation, but the client does not support it (elicitation). Nothing was created. The user can create the link in FileBrowser.",
          { details: { reason: ["share_link"], alternatives: [] } },
        );
      }

      // The type comes from a direct GET (a symlink to a folder lists as a file).
      const probe = await new Inspector(ctx.client, facts, { signal: extra.signal }).probe(
        source,
        path,
      );
      if (probe.kind !== "present") {
        throw new ToolError(
          probe.kind === "absent" ? "not_found" : "permission_denied",
          "The item does not exist or cannot be inspected.",
          {
            source,
            path,
          },
        );
      }
      const folder = probe.type === "directory";
      if (!ctx.config.allowFolderShare && (folder || ARCHIVE_EXT.test(path))) {
        throw new ToolError(
          "invalid_argument",
          folder
            ? "Sharing folders is disabled (FILEBROWSER_ALLOW_FOLDER_SHARE): hidden files inside a shared folder would be public too."
            : "Sharing archives is disabled (FILEBROWSER_ALLOW_FOLDER_SHARE): an archive can contain a whole folder, hidden files included.",
          { source, path },
        );
      }

      const t = shareTexts(ctx.config.lang);
      const until = new Date(Date.now() + seconds * 1000).toISOString();
      const lines = [
        t.head,
        "----",
        `${displayPath(source, path)}（${folder ? t.folder : t.file}）`,
        t.expires(formatTime(until)),
        t.password(args.password !== undefined),
        t.downloads(args.downloadsLimit),
      ];
      if (folder) lines.push(t.folderWarning);
      const answer = await askUser(
        ctx.elicitor,
        { message: lines.join("\n"), confirmDescription: t.confirm },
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
            source,
            path,
          },
          note: cancelMessage(answer.reason),
        };
      }

      // The item must still be what the user approved.
      const now = await new Inspector(ctx.client, facts, {}).probe(source, path);
      if (!sameProbe(probe, now)) {
        throw new ToolError(
          "conflict",
          "The item changed while the share link was being confirmed. Nothing was created.",
          {
            source,
            path,
            details: { reason: "changed_before_send", conflicts: [], allowedResolutions: [] },
          },
        );
      }
      const created = await ctx.client.createShare({
        source,
        path,
        expires: String(args.expiresIn.value), // a string: numbers are rejected (verified)
        unit: args.expiresIn.unit,
        ...(args.password !== undefined ? { password: args.password } : {}),
        ...(args.downloadsLimit !== undefined ? { downloadsLimit: args.downloadsLimit } : {}),
        allowCreate: false,
        allowModify: false,
        allowDelete: false,
        allowReplacements: false,
        showHidden: false,
        keepAfterExpiration: false,
        canEditShare: false,
        enableOnlyOffice: false,
      });
      if (!created.hash)
        throw new ToolError("server_error", "The server did not return the new share.");
      return {
        structured: {
          status: "completed" as const,
          decidedBy: "user" as const,
          id: ctx.shareIds.idFor(created.hash),
          source,
          path,
          ...(created.shareURL ? { shareURL: created.shareURL } : {}),
          expires: iso(created.expire),
          hasPassword: args.password !== undefined,
        },
      };
    },
  });
};

export const registerDeleteShare: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_delete_share",
    title: "Delete share link",
    description: "Delete one of your share links by the id from fb_list_shares or fb_create_share.",
    inputSchema: z.strictObject({ id: z.string().min(1).max(64) }),
    outputSchema: z.strictObject({ id: z.string(), deleted: z.literal(true) }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const notFound = () =>
        new ToolError(
          "not_found",
          "No such share link. Call fb_list_shares to get current ids (ids do not survive a restart).",
        );
      const hash = ctx.shareIds.hashFor(args.id);
      if (!hash) throw notFound();
      // Only the user's own shares in allowed sources (never another user's, design §3.2).
      const mine = ownShares(await ctx.client.listShares({ signal: extra.signal }), facts);
      if (!mine.some((s) => s.hash === hash)) throw notFound();
      await ctx.client.deleteShare(hash, { signal: extra.signal });
      return { structured: { id: args.id, deleted: true as const } };
    },
  });
