import { z } from "zod";
import { readTextFile } from "../core/content.js";
import { normalizePath } from "../core/paths.js";
import { resolveSource } from "../core/sources.js";
import { sliceUtf8 } from "../core/text.js";
import { defineTool, pathArg, READ_ONLY_ANNOTATIONS, type Registrar, sourceArg } from "./common.js";

const inputSchema = z.strictObject({
  source: sourceArg,
  path: pathArg("File path inside the source, starting with /."),
  offset: z.number().int().min(0).default(0).describe("Start position in UTF-8 bytes."),
  maxBytes: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Maximum bytes to return. Values above the server's limit are reduced to it."),
});

const outputSchema = z.strictObject({
  source: z.string(),
  path: z.string(),
  type: z.string(),
  size: z.number(),
  modified: z
    .string()
    .describe(
      "Modification time with the server's precision. Pass it to fb_write_file as expectedModified.",
    ),
  content: z.string(),
  offset: z.number().int(),
  returnedBytes: z.number().int(),
  nextOffset: z
    .number()
    .int()
    .nullable()
    .describe("Offset for the next call, or null at the end of the file."),
});

export const registerReadFile: Registrar = (server, ctx) =>
  defineTool(server, ctx.log, {
    name: "fb_read_file",
    title: "Read text file",
    description: `Read a UTF-8 text file (up to ${ctx.config.maxReadBytes} bytes per call; continue with nextOffset). Binary files and other encodings are not supported. The first content block is metadata, the second the text itself.`,
    inputSchema,
    outputSchema,
    annotations: READ_ONLY_ANNOTATIONS,
    handler: async (args, extra) => {
      const facts = await ctx.state.ready();
      const source = resolveSource(facts, args.source);
      const path = normalizePath(args.path);
      const file = await readTextFile(ctx.client, source.name, path, { signal: extra.signal });

      const maxBytes = Math.min(args.maxBytes ?? ctx.config.maxReadBytes, ctx.config.maxReadBytes);
      const slice = sliceUtf8(Buffer.from(file.text, "utf8"), args.offset, maxBytes);
      ctx.reads.record(
        source.name,
        path,
        file.modified,
        slice.start,
        slice.start + slice.bytes,
        slice.nextOffset === null,
      );

      const meta = {
        source: source.name,
        path,
        type: file.type,
        size: file.size,
        modified: file.modified,
        offset: slice.start,
        returnedBytes: slice.bytes,
        nextOffset: slice.nextOffset,
      };
      return {
        structured: { ...meta, content: slice.text },
        // Metadata first so that it survives truncation and cannot be faked by the file's tail (§5.3).
        content: [
          { type: "text", text: JSON.stringify(meta) },
          { type: "text", text: slice.text },
        ],
      };
    },
  });
