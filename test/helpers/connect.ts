import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { expect } from "vitest";
import { type Config, loadConfig } from "../../src/config.js";
import { FatalStartupError } from "../../src/core/state.js";
import { createLogger } from "../../src/log.js";
import { buildServer } from "../../src/server.js";

export interface Connected {
  client: Client;
  config: Config;
  logs: string[];
  fatal: FatalStartupError[];
  close: () => Promise<void>;
}

/** Start the MCP server in-process and connect an SDK client to it. */
export async function connect(
  env: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
): Promise<Connected> {
  const config = loadConfig(env);
  const logs: string[] = [];
  const fatal: FatalStartupError[] = [];
  const log = createLogger("debug", (l) => logs.push(l));
  const { server, state } = buildServer(config, log, (e) => fatal.push(e), fetchImpl);
  await state.initialize();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  return {
    client,
    config,
    logs,
    fatal,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/** Call a tool through the SDK client, which validates structuredContent against outputSchema. */
export async function call(
  c: Connected,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallToolResult> {
  return (await c.client.callTool({ name, arguments: args })) as CallToolResult;
}

export function errorOf(
  result: CallToolResult,
): { kind: string; message: string } & Record<string, unknown> {
  if (!result.isError) throw new Error(`expected an error, got ${JSON.stringify(result)}`);
  expect(result.structuredContent).toBeUndefined();
  const first = result.content[0];
  if (first?.type !== "text") throw new Error("no text content");
  return (JSON.parse(first.text) as { error: { kind: string; message: string } }).error;
}

export function ok<T = Record<string, unknown>>(result: CallToolResult): T {
  if (result.isError) throw new Error(`tool failed: ${JSON.stringify(result.content)}`);
  return result.structuredContent as T;
}

export { FatalStartupError };
