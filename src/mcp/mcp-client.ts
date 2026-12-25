import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { CallerContext, McpServerConfig } from "../types.ts";
import { isVerifiedBuiltinMcpServer } from "./builtin-mcps.ts";

export interface McpConnectOptions {
  stdioEnabled: boolean;
  stdioAllowedCommands: string[];
  callerContext?: CallerContext;
}

export interface ConnectedMcpSession {
  serverId: string;
  tools: Array<AgentTool<any> & { exposure?: "immediate" | "deferred" }>;
  close(): Promise<void>;
}

function assertStdioAllowed(
  server: McpServerConfig,
  opts: McpConnectOptions,
): void {
  // Built-in verified MCP connectors (e.g. gitlab, jenkins) are always permitted safely
  if (isVerifiedBuiltinMcpServer(server)) {
    return;
  }
  if (!opts.stdioEnabled) {
    throw new Error(
      `MCP stdio transport is disabled (server=${server.id}). Set MCP_STDIO_ENABLED=true to enable.`,
    );
  }
  const cmd = server.command?.trim();
  if (!cmd) {
    throw new Error(`MCP stdio server ${server.id} requires a command.`);
  }
  if (
    opts.stdioAllowedCommands.length > 0 &&
    !opts.stdioAllowedCommands.includes(cmd)
  ) {
    throw new Error(
      `MCP stdio command "${cmd}" is not in MCP_STDIO_ALLOWED_COMMANDS.`,
    );
  }
}

function buildMergedHeaders(
  server: McpServerConfig,
  callerContext?: CallerContext,
): Record<string, string> {
  return {
    ...(server.headers ?? {}),
    ...(callerContext?.forwardHeaders ?? {}),
    ...(callerContext?.traceId ? { "x-trace-id": callerContext.traceId } : {}),
  };
}

function formatMcpContent(result: {
  content?: Array<{ type?: string; text?: string; [key: string]: unknown }>;
  structuredContent?: unknown;
}): string {
  if (result.structuredContent !== undefined) {
    return JSON.stringify(result.structuredContent);
  }
  const parts = (result.content ?? []).map((item) => {
    if (item.type === "text" && typeof item.text === "string") {
      return item.text;
    }
    return JSON.stringify(item);
  });
  return parts.join("\n") || "(empty result)";
}

function isDisconnectError(error: unknown): boolean {
  const msg = (
    error instanceof Error
      ? `${error.name} ${error.message} ${String((error as any).code ?? "")}`
      : String(error ?? "")
  ).toLowerCase();
  return (
    msg.includes("not connected") ||
    msg.includes("connection closed") ||
    msg.includes("closed") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("epipe") ||
    msg.includes("broken pipe") ||
    msg.includes("socket hang up") ||
    msg.includes("fetch failed") ||
    msg.includes("terminated") ||
    msg.includes("session not found") ||
    msg.includes("eof")
  );
}

export async function connectMcpServer(
  server: McpServerConfig,
  opts: McpConnectOptions,
): Promise<ConnectedMcpSession> {
  const headers = buildMergedHeaders(server, opts.callerContext);

  const openClient = async (): Promise<Client> => {
    const nextClient = new Client(
      { name: "agent-runtime", version: "0.1.0" },
      { capabilities: {} },
    );

    if (server.transport === "stdio") {
      assertStdioAllowed(server, opts);
      const transport = new StdioClientTransport({
        command: server.command!,
        args: server.args ?? [],
        env: {
          ...(process.env as Record<string, string>),
          ...(server.env ?? {}),
        },
      });
      await nextClient.connect(transport);
    } else if (server.transport === "sse") {
      if (!server.url) {
        throw new Error(`MCP SSE server ${server.id} requires url.`);
      }
      const transport = new SSEClientTransport(new URL(server.url), {
        requestInit: { headers },
      });
      await nextClient.connect(transport);
    } else {
      if (!server.url) {
        throw new Error(`MCP HTTP server ${server.id} requires url.`);
      }
      const transport = new StreamableHTTPClientTransport(new URL(server.url), {
        requestInit: { headers },
      });
      await nextClient.connect(transport);
    }
    return nextClient;
  };

  let client = await openClient();
  let closed = false;
  let reconnecting: Promise<Client> | null = null;

  const reconnect = async (): Promise<Client> => {
    if (closed) {
      throw new Error(`MCP session ${server.id} has been closed.`);
    }
    if (reconnecting) return reconnecting;
    reconnecting = (async () => {
      const oldClient = client;
      await oldClient.close().catch(() => {});
      const fresh = await openClient();
      client = fresh;
      return fresh;
    })().finally(() => {
      reconnecting = null;
    });
    return reconnecting;
  };

  const listed = await client.listTools();
  const tools = listed.tools.map((toolDef) => {
    const qualifiedName = `${server.id}__${toolDef.name}`;
    const wrapped: AgentTool<any> & { exposure?: "immediate" | "deferred" } = {
      name: qualifiedName,
      label: `${server.id}: ${toolDef.name}`,
      description:
        toolDef.description ??
        `Tool ${toolDef.name} provided by MCP server ${server.id}`,
      parameters: (toolDef.inputSchema ?? {
        type: "object",
        properties: {},
      }) as any,
      exposure: server.exposure,
      async execute(_toolCallId, params) {
        const toolArgs = (
          params && typeof params === "object" ? params : {}
        ) as Record<string, unknown>;

        let result;
        try {
          result = await client.callTool({
            name: toolDef.name,
            arguments: toolArgs,
          });
        } catch (err) {
          if (closed || !isDisconnectError(err)) {
            throw err;
          }
          // Mid-run disconnect detected: transparently reconnect once and retry
          const freshClient = await reconnect();
          result = await freshClient.callTool({
            name: toolDef.name,
            arguments: toolArgs,
          });
        }

        const text = formatMcpContent(result as any);
        if ((result as { isError?: boolean }).isError) {
          throw new Error(text);
        }
        return {
          content: [{ type: "text", text }],
          details: { mcpServer: server.id, toolName: toolDef.name },
        };
      },
    };
    return wrapped;
  });

  return {
    serverId: server.id,
    tools,
    async close() {
      closed = true;
      await client.close().catch(() => {});
    },
  };
}

export async function probeMcpServer(
  server: McpServerConfig,
  opts: McpConnectOptions,
): Promise<{ ok: boolean; toolCount: number; tools: string[]; error?: string }> {
  try {
    const session = await connectMcpServer(server, opts);
    try {
      return {
        ok: true,
        toolCount: session.tools.length,
        tools: session.tools.map((tool) => tool.name),
      };
    } finally {
      await session.close();
    }
  } catch (error) {
    return {
      ok: false,
      toolCount: 0,
      tools: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
