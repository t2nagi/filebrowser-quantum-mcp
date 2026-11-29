import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  type CallToolResult,
  type ElicitRequest,
  ElicitRequestSchema,
  type ElicitResult,
} from "@modelcontextprotocol/sdk/types.js";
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
  /** Elicitation requests the server sent (when the client supports elicitation). */
  asked: ElicitRequest["params"][];
  close: () => Promise<void>;
}

/** How the test client answers elicitation. Omit to make a client without elicitation. */
export type Answerer = (params: ElicitRequest["params"]) => ElicitResult | Promise<ElicitResult>;

/** Start the MCP server in-process and connect an SDK client to it. */
export async function connect(
  env: Record<string, string | undefined>,
  fetchImpl?: typeof fetch,
  answer?: Answerer,
): Promise<Connected> {
  const config = loadConfig(env);
  const logs: string[] = [];
  const fatal: FatalStartupError[] = [];
  const log = createLogger("debug", (l) => logs.push(l));
  const { server, state } = buildServer(config, log, (e) => fatal.push(e), fetchImpl);
  await state.initialize();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const asked: ElicitRequest["params"][] = [];
  const client = new Client(
    { name: "test", version: "0.0.0" },
    answer ? { capabilities: { elicitation: { form: {} } } } : {},
  );
  if (answer) {
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      asked.push(req.params);
      return answer(req.params);
    });
  }
  await client.connect(clientTransport);
  return {
    client,
    config,
    logs,
    fatal,
    asked,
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
): { kind: string; message: string; details?: Record<string, unknown> } & Record<string, unknown> {
  if (!result.isError) throw new Error(`expected an error, got ${JSON.stringify(result)}`);
  expect(result.structuredContent).toBeUndefined();
  const first = result.content[0];
  if (first?.type !== "text") throw new Error("no text content");
  return (
    JSON.parse(first.text) as {
      error: { kind: string; message: string; details?: Record<string, unknown> };
    }
  ).error;
}

export function ok<T = Record<string, unknown>>(result: CallToolResult): T {
  if (result.isError) throw new Error(`tool failed: ${JSON.stringify(result.content)}`);
  return result.structuredContent as T;
}

export { FatalStartupError };
