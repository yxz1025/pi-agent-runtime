import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { BuiltinToolName, CallerContext } from "../types.ts";
import type { SkillRegistry } from "../skills/skill-registry.ts";
import { assertOutboundUrlAllowed } from "./ssrf-guard.ts";

export class ExternalTaskWaitSignal extends Error {
  constructor(
    public readonly externalJobId: string,
    public readonly toolCallId: string,
    public readonly toolName: string,
    public readonly summary?: string,
    public readonly metadata?: Record<string, unknown>,
  ) {
    super(`Run paused waiting for external job ${externalJobId}`);
    this.name = "ExternalTaskWaitSignal";
  }
}

export interface BuiltinToolsContext {
  enabledTools: BuiltinToolName[];
  skillRegistry: SkillRegistry;
  selectedSkills: string[];
  callerContext?: CallerContext;
  httpAllowedHosts: string[];
  allowPrivateNetwork: boolean;
  httpTimeoutMs: number;
  dispatchWebhook: (url: string, payload: Record<string, unknown>) => Promise<{ status: number; ok: boolean }>;
}

export function createBuiltinTools(ctx: BuiltinToolsContext): AgentTool<any>[] {
  const enabled = new Set<BuiltinToolName>(ctx.enabledTools);
  const tools: AgentTool<any>[] = [];

  if (enabled.has("http_request")) {
    tools.push({
      name: "http_request",
      label: "HTTP Request",
      description:
        "Invoke an external HTTP/REST/Webhook endpoint. Respects host allowlist and caller header forwarding.",
      parameters: Type.Object({
        method: Type.Union([
          Type.Literal("GET"),
          Type.Literal("POST"),
          Type.Literal("PUT"),
          Type.Literal("PATCH"),
          Type.Literal("DELETE"),
        ]),
        url: Type.String({ description: "Target http:// or https:// URL" }),
        headers: Type.Optional(Type.Record(Type.String(), Type.String())),
        body: Type.Optional(Type.Unknown()),
        timeoutMs: Type.Optional(Type.Number()),
      }),
      async execute(
        _toolCallId,
        rawParams,
        signal,
      ) {
        const params = rawParams as {
          method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
          url: string;
          headers?: Record<string, string>;
          body?: unknown;
          timeoutMs?: number;
        };
        const parsedUrl = assertOutboundUrlAllowed(params.url, {
          allowedHosts: ctx.httpAllowedHosts,
          allowPrivateNetwork: ctx.allowPrivateNetwork,
        });
        const mergedHeaders: Record<string, string> = {
          ...(ctx.callerContext?.forwardHeaders ?? {}),
          ...(params.headers ?? {}),
        };
        if (ctx.callerContext?.traceId) {
          mergedHeaders["x-trace-id"] = ctx.callerContext.traceId;
        }
        let bodyText: string | undefined;
        if (params.body !== undefined && params.method !== "GET") {
          bodyText =
            typeof params.body === "string"
              ? params.body
              : JSON.stringify(params.body);
          if (!Object.keys(mergedHeaders).some((k) => k.toLowerCase() === "content-type")) {
            mergedHeaders["content-type"] = "application/json";
          }
        }
        const controller = new AbortController();
        const timeout = setTimeout(
          () => controller.abort(),
          Math.min(params.timeoutMs ?? ctx.httpTimeoutMs, 120_000),
        );
        const onAbort = () => controller.abort();
        signal?.addEventListener("abort", onAbort, { once: true });

        try {
          const response = await fetch(parsedUrl.toString(), {
            method: params.method,
            headers: mergedHeaders,
            body: bodyText,
            signal: controller.signal,
          });
          const rawText = await response.text();
          const resultPayload = {
            status: response.status,
            ok: response.ok,
            url: parsedUrl.toString(),
            body: rawText,
          };
          return {
            content: [{ type: "text", text: JSON.stringify(resultPayload) }],
            details: { status: response.status, ok: response.ok },
          };
        } finally {
          clearTimeout(timeout);
          signal?.removeEventListener("abort", onAbort);
        }
      },
    });
  }

  if (enabled.has("dispatch_webhook")) {
    tools.push({
      name: "dispatch_webhook",
      label: "Dispatch Webhook",
      description:
        "Push a signed structured JSON event or result payload to an external webhook URL.",
      parameters: Type.Object({
        url: Type.String({ description: "Destination webhook URL" }),
        eventType: Type.String({ description: "Logical event name" }),
        payload: Type.Record(Type.String(), Type.Unknown()),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as {
          url: string;
          eventType: string;
          payload: Record<string, unknown>;
        };
        assertOutboundUrlAllowed(params.url, {
          allowedHosts: ctx.httpAllowedHosts,
          allowPrivateNetwork: ctx.allowPrivateNetwork,
        });
        const delivery = await ctx.dispatchWebhook(params.url, {
          eventType: params.eventType,
          timestamp: new Date().toISOString(),
          callerContext: ctx.callerContext
            ? {
                tenantId: ctx.callerContext.tenantId,
                userId: ctx.callerContext.userId,
                traceId: ctx.callerContext.traceId,
              }
            : undefined,
          payload: params.payload,
        });
        return {
          content: [{ type: "text", text: JSON.stringify(delivery) }],
          details: delivery,
        };
      },
    });
  }

  if (enabled.has("wait_external_task")) {
    tools.push({
      name: "wait_external_task",
      label: "Wait External Task",
      description:
        "Pause the current run while waiting for a long-running external asynchronous job (e.g. GPU rendering, external pipeline). The run will resume when the external system calls POST /v1/runs/:runId/resume with the same externalJobId.",
      parameters: Type.Object({
        externalJobId: Type.String({
          description: "Unique external job identifier used to correlate the resume callback",
        }),
        summary: Type.Optional(Type.String()),
        metadata: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
      }),
      async execute(toolCallId, rawParams) {
        const params = rawParams as {
          externalJobId: string;
          summary?: string;
          metadata?: Record<string, unknown>;
        };
        throw new ExternalTaskWaitSignal(
          params.externalJobId,
          toolCallId,
          "wait_external_task",
          params.summary,
          params.metadata,
        );
      },
    });
  }

  if (enabled.has("read_skill")) {
    tools.push({
      name: "read_skill",
      label: "Read Skill",
      description:
        "Read the full procedural instructions of an attached skill by name.",
      parameters: Type.Object({
        name: Type.String({ description: "Exact skill name from the available skills list" }),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { name: string };
        const doc = ctx.skillRegistry.get(params.name);
        if (!doc) {
          throw new Error(`Skill "${params.name}" not found.`);
        }
        return {
          content: [
            {
              type: "text",
              text: `# Skill: ${doc.name}\n\n${doc.body}`,
            },
          ],
          details: { name: doc.name, filePath: doc.filePath },
        };
      },
    });
  }

  return tools;
}
