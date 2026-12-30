import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ArtifactStore } from "../artifacts/artifact-store.ts";
import type { StateStore } from "../store/store.ts";
import type { BuiltinToolName, CallerContext, WidgetRecord } from "../types.ts";
import type { SkillRegistry } from "../skills/skill-registry.ts";
import { assertOutboundUrlAllowed } from "./ssrf-guard.ts";
import { createWidgetTools } from "./widget-tools.ts";

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function htmlToReadableText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim() : "";
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<(br|p|div|li|tr|h[1-6]|section|article)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities(cleaned)
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

function extractDdgResults(html: string, limit: number): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const blockRegex = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>([\s\S]*?)(?=<a[^>]+class="[^"]*result__a|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(html)) && results.length < limit) {
    let url = decodeHtmlEntities(match[1]);
    // Unwrap DuckDuckGo redirect URLs (?uddg=...)
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) {
      try {
        url = decodeURIComponent(uddg[1]);
      } catch {
        // keep original
      }
    }
    const title = decodeHtmlEntities(match[2].replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    const snippetMatch = match[3].match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>|class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
    const snippetRaw = snippetMatch ? (snippetMatch[1] ?? snippetMatch[2] ?? "") : "";
    const snippet = decodeHtmlEntities(snippetRaw.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    if (title && url) {
      results.push({ title, url, snippet });
    }
  }
  return results;
}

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
  store?: StateStore;
  artifactStore?: ArtifactStore;
  sandboxEnabled?: boolean;
  envVars?: Record<string, string>;
  spaceId?: string;
  agentId?: string;
  sessionId?: string;
  delegationDepth?: number;
  listPeerAgents?: () => Promise<Array<{ id: string; name: string; description: string }>>;
  consultAgent?: (targetIdOrName: string, question: string) => Promise<{ agentName: string; answer: string }>;
  runSubagent?: (task: string, systemPrompt?: string) => Promise<{ output: string }>;
  onWidgetCreated?: (widget: WidgetRecord) => void;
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
        const interpolateEnv = (str: string): string => {
          if (!ctx.envVars || !str.includes("{{env.")) return str;
          return str.replace(/\{\{env\.([A-Za-z0-9_.-]+)\}\}/g, (m, key: string) =>
            ctx.envVars && key in ctx.envVars ? ctx.envVars[key] : m,
          );
        };
        const resolvedUrl = interpolateEnv(params.url);
        const parsedUrl = assertOutboundUrlAllowed(resolvedUrl, {
          allowedHosts: ctx.httpAllowedHosts,
          allowPrivateNetwork: ctx.allowPrivateNetwork,
        });
        const mergedHeaders: Record<string, string> = {
          ...(ctx.callerContext?.forwardHeaders ?? {}),
        };
        for (const [k, v] of Object.entries(params.headers ?? {})) {
          mergedHeaders[k] = interpolateEnv(String(v));
        }
        if (ctx.callerContext?.traceId) {
          mergedHeaders["x-trace-id"] = ctx.callerContext.traceId;
        }
        let bodyText: string | undefined;
        if (params.body !== undefined && params.method !== "GET") {
          bodyText = interpolateEnv(
            typeof params.body === "string"
              ? params.body
              : JSON.stringify(params.body),
          );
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
        "Read an attached skill's SKILL.md instructions (omit filePath) or read/search any bundled reference/script file inside the skill package (provide filePath, e.g. 'references/service-map.json').",
      parameters: Type.Object({
        name: Type.String({ description: "Exact skill name from the available skills list" }),
        filePath: Type.Optional(
          Type.String({
            description:
              "Optional relative file path inside the skill package (e.g. 'references/service-map.json'). Omit to read SKILL.md and list all bundled files.",
          }),
        ),
        search: Type.Optional(
          Type.String({
            description:
              "Optional case-insensitive keyword filter when reading a large bundled file; returns matching lines with surrounding context.",
          }),
        ),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { name: string; filePath?: string; search?: string };
        const doc = ctx.skillRegistry.get(params.name);
        if (!doc) {
          throw new Error(`Skill "${params.name}" not found.`);
        }

        const relPath = params.filePath?.trim().replace(/\\/g, "/").replace(/^\/+/, "");
        if (!relPath) {
          const files = doc.packageFiles ?? [];
          let extra = "";
          if (files.length > 0) {
            const listed = files.slice(0, 80).map((f) => `- \`${f}\``).join("\n");
            const more = files.length > 80 ? `\n- ... (${files.length - 80} more files)` : "";
            const sandboxHint = ctx.sandboxEnabled
              ? `These files are also synced in sandbox at \`/workspace/skills/${doc.name}/<filePath>\` (use \`sandbox_exec\` to run scripts), or call \`read_skill(name="${doc.name}", filePath="<path>", search?="<keyword>")\` directly.`
              : `Use \`read_skill(name="${doc.name}", filePath="<path>", search?="<keyword>")\` to read or search any bundled file directly.`;
            extra = `\n\n## Bundled Skill Package Files (${files.length})\n${sandboxHint}\n${listed}${more}`;
          }
          return {
            content: [
              {
                type: "text",
                text: `# Skill: ${doc.name}\n\n${doc.body}${extra}`,
              },
            ],
            details: {
              name: doc.name,
              filePath: doc.filePath,
              packageFilesCount: files.length,
            },
          };
        }

        if (relPath.includes("..")) {
          throw new Error(`Invalid relative filePath: "${relPath}"`);
        }

        let fileText: string | undefined;
        if (doc.packageKey && ctx.artifactStore) {
          const rawBundle = await ctx.artifactStore.get(doc.packageKey);
          if (rawBundle) {
            const parsed = JSON.parse(rawBundle.toString("utf-8")) as {
              files?: Array<{ path: string; contentBase64: string }>;
            };
            const target = (parsed.files ?? []).find(
              (f) => f.path.toLowerCase() === relPath.toLowerCase(),
            );
            if (target) {
              fileText = Buffer.from(target.contentBase64, "base64").toString("utf-8");
            }
          }
        } else if (doc.filePath && !doc.filePath.startsWith("store://") && !doc.filePath.startsWith("artifact://")) {
          const skillDir = dirname(doc.filePath);
          const abs = resolve(skillDir, relPath);
          if (abs.startsWith(resolve(skillDir))) {
            try {
              fileText = readFileSync(abs, "utf-8");
            } catch {
              fileText = undefined;
            }
          }
        }

        if (fileText === undefined) {
          const available = (doc.packageFiles ?? []).slice(0, 40).join(", ");
          throw new Error(
            `File "${relPath}" not found in skill "${doc.name}".` +
              (available ? ` Available files: ${available}` : ""),
          );
        }

        const searchTerm = params.search?.trim().toLowerCase();
        const MAX_CHARS = 24_000;
        let outputText = fileText;

        if (searchTerm) {
          const lines = fileText.split(/\r?\n/);
          const matchedIndices = new Set<number>();
          for (let i = 0; i < lines.length; i++) {
            if (lines[i].toLowerCase().includes(searchTerm)) {
              for (let j = Math.max(0, i - 3); j <= Math.min(lines.length - 1, i + 5); j++) {
                matchedIndices.add(j);
              }
            }
          }
          if (matchedIndices.size === 0) {
            outputText = `No lines matching "${params.search}" found in ${doc.name}/${relPath} (${lines.length} lines total).`;
          } else {
            const sorted = [...matchedIndices].sort((a, b) => a - b);
            const chunks: string[] = [];
            let prev = -2;
            for (const idx of sorted) {
              if (idx > prev + 1 && chunks.length > 0) chunks.push("---");
              chunks.push(`${idx + 1}: ${lines[idx]}`);
              prev = idx;
            }
            outputText = chunks.join("\n");
          }
        }

        if (outputText.length > MAX_CHARS) {
          outputText =
            outputText.slice(0, MAX_CHARS) +
            `\n\n...[truncated at ${MAX_CHARS} chars; pass the \`search\` parameter to filter specific entries]`;
        }

        return {
          content: [
            {
              type: "text",
              text: `# Skill File: ${doc.name}/${relPath}\n\n${outputText}`,
            },
          ],
          details: { name: doc.name, filePath: relPath, chars: outputText.length },
        };
      },
    });
  }

  if (enabled.has("web_fetch")) {
    tools.push({
      name: "web_fetch",
      label: "Web Fetch",
      description:
        "Fetch a public web page (http/https) and extract clean readable text content.",
      parameters: Type.Object({
        url: Type.String({ description: "Target http:// or https:// URL to read" }),
        maxChars: Type.Optional(
          Type.Number({ description: "Maximum characters to return (default 16000)" }),
        ),
      }),
      async execute(_toolCallId, rawParams, signal) {
        const params = rawParams as { url: string; maxChars?: number };
        const parsed = assertOutboundUrlAllowed(params.url, {
          allowedHosts: ctx.httpAllowedHosts,
          allowPrivateNetwork: ctx.allowPrivateNetwork,
        });
        const maxChars = Math.min(Math.max(params.maxChars ?? 16_000, 500), 40_000);
        const res = await fetch(parsed.toString(), {
          method: "GET",
          headers: {
            "user-agent": "pi-agent-runtime/1.0 (+https://github.com/yxz1025/pi-agent-runtime)",
            accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.8",
          },
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
            : AbortSignal.timeout(20_000),
        });
        if (!res.ok) {
          throw new Error(`web_fetch failed: HTTP ${res.status} ${res.statusText}`);
        }
        const contentType = res.headers.get("content-type") ?? "";
        const raw = await res.text();
        let output: string;
        if (contentType.includes("text/html") || raw.trim().startsWith("<")) {
          const { title, text } = htmlToReadableText(raw);
          output = title ? `# ${title}\nURL: ${parsed.toString()}\n\n${text}` : text;
        } else {
          output = raw;
        }
        if (output.length > maxChars) {
          output = `${output.slice(0, maxChars)}\n...(truncated ${output.length - maxChars} chars)`;
        }
        return {
          content: [{ type: "text", text: output || "(empty page)" }],
          details: { url: parsed.toString(), status: res.status },
        };
      },
    });
  }

  if (enabled.has("web_search")) {
    tools.push({
      name: "web_search",
      label: "Web Search",
      description:
        "Search the internet for up-to-date information, documentation, or news. Returns titles, URLs, and snippets.",
      parameters: Type.Object({
        query: Type.String({ description: "Search query keywords" }),
        limit: Type.Optional(
          Type.Number({ description: "Max number of results (default 6, max 10)" }),
        ),
      }),
      async execute(_toolCallId, rawParams, signal) {
        const params = rawParams as { query: string; limit?: number };
        const q = params.query?.trim();
        if (!q) throw new Error("query is required");
        const limit = Math.min(Math.max(params.limit ?? 6, 1), 10);

        // Optional Tavily API if configured in environment
        const tavilyKey = process.env.TAVILY_API_KEY?.trim();
        if (tavilyKey) {
          const res = await fetch("https://api.tavily.com/search", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ api_key: tavilyKey, query: q, max_results: limit }),
            signal: signal
              ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
              : AbortSignal.timeout(15_000),
          });
          if (res.ok) {
            const data = (await res.json()) as {
              results?: Array<{ title?: string; url?: string; content?: string }>;
            };
            const lines = (data.results ?? []).map(
              (r, i) => `${i + 1}. **${r.title ?? ""}**\n   URL: ${r.url ?? ""}\n   ${r.content ?? ""}`,
            );
            return {
              content: [{ type: "text", text: lines.join("\n\n") || "未找到相关搜索结果。" }],
              details: { provider: "tavily", count: lines.length },
            };
          }
        }

        // Default zero-config DuckDuckGo HTML search
        const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`;
        const res = await fetch(ddgUrl, {
          method: "GET",
          headers: {
            "user-agent": "Mozilla/5.0 (compatible; pi-agent-runtime/1.0)",
            accept: "text/html",
          },
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
            : AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          throw new Error(`web_search failed: HTTP ${res.status}`);
        }
        const html = await res.text();
        const items = extractDdgResults(html, limit);
        const text = items.length
          ? items
              .map(
                (r, i) =>
                  `${i + 1}. **${r.title}**\n   URL: ${r.url}${r.snippet ? `\n   ${r.snippet}` : ""}`,
              )
              .join("\n\n")
          : `未搜索到关于「${q}」的结果。`;
        return {
          content: [{ type: "text", text }],
          details: { provider: "duckduckgo", count: items.length },
        };
      },
    });
  }

  if (enabled.has("memory_write") && ctx.store) {
    const store = ctx.store;
    const ownerAgentId = ctx.agentId ?? ctx.sessionId ?? "default";
    tools.push({
      name: "memory_write",
      label: "Write Long-Term Memory",
      description:
        "Save an important fact, business rule, SOP, or user preference into this Agent's persistent long-term memory across sessions.",
      parameters: Type.Object({
        content: Type.String({ description: "Clear, concise memory content to persist" }),
        key: Type.Optional(
          Type.String({ description: "Optional unique key to update/overwrite an existing memory (e.g. refund_rule)" }),
        ),
        category: Type.Optional(
          Type.String({ description: "Category such as rule, fact, sop, preference" }),
        ),
        tags: Type.Optional(Type.Array(Type.String())),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as {
          content: string;
          key?: string;
          category?: string;
          tags?: string[];
        };
        const content = params.content?.trim();
        if (!content) throw new Error("memory content is required");
        const now = new Date().toISOString();
        const record = {
          id: `mem_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          spaceId: ctx.spaceId,
          agentId: ownerAgentId,
          key: params.key?.trim() || undefined,
          category: params.category?.trim() || "fact",
          content,
          tags: Array.isArray(params.tags) ? params.tags.map(String) : [],
          createdAt: now,
          updatedAt: now,
        };
        await store.saveAgentMemory(record);
        return {
          content: [
            {
              type: "text",
              text: `已写入长期记忆 (id=${record.id}${record.key ? `, key=${record.key}` : ""})。`,
            },
          ],
          details: { id: record.id, key: record.key },
        };
      },
    });
  }

  if (enabled.has("memory_recall") && ctx.store) {
    const store = ctx.store;
    const ownerAgentId = ctx.agentId ?? ctx.sessionId ?? "default";
    tools.push({
      name: "memory_recall",
      label: "Recall Long-Term Memory",
      description:
        "Search and retrieve this Agent's persistent long-term memories (rules, SOPs, facts, preferences) from previous sessions.",
      parameters: Type.Object({
        query: Type.Optional(
          Type.String({ description: "Optional keyword to filter memories; omit to list recent memories" }),
        ),
        limit: Type.Optional(Type.Number({ description: "Max items to return (default 10)" })),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { query?: string; limit?: number };
        const items = await store.listAgentMemories({
          spaceId: ctx.spaceId,
          agentId: ownerAgentId,
          query: params.query,
          limit: Math.min(Math.max(params.limit ?? 10, 1), 50),
        });
        if (items.length === 0) {
          return {
            content: [{ type: "text", text: "暂无匹配的长期记忆。" }],
            details: { count: 0 },
          };
        }
        const text = items
          .map(
            (m, i) =>
              `${i + 1}. [${m.category ?? "fact"}${m.key ? `:${m.key}` : ""}] ${m.content}${m.tags.length ? ` (tags: ${m.tags.join(", ")})` : ""}`,
          )
          .join("\n");
        return {
          content: [{ type: "text", text }],
          details: { count: items.length },
        };
      },
    });
  }

  const depth = ctx.delegationDepth ?? 0;

  if (enabled.has("consult_agent") && ctx.consultAgent && ctx.listPeerAgents && depth < 2) {
    const listPeers = ctx.listPeerAgents;
    const consult = ctx.consultAgent;
    tools.push({
      name: "consult_agent",
      label: "Consult Peer Agent",
      description:
        "List or consult another specialized Agent in the same Space to collaborate on cross-domain questions.",
      parameters: Type.Object({
        action: Type.Union([Type.Literal("list"), Type.Literal("ask")], {
          description: "'list' to discover available peer agents, or 'ask' to query a specific peer agent",
        }),
        target: Type.Optional(
          Type.String({ description: "Target peer Agent ID or exact Name (required when action='ask')" }),
        ),
        question: Type.Optional(
          Type.String({ description: "Clear question/task to delegate (required when action='ask')" }),
        ),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as {
          action: "list" | "ask";
          target?: string;
          question?: string;
        };
        if (params.action === "list") {
          const peers = await listPeers();
          if (peers.length === 0) {
            return {
              content: [{ type: "text", text: "当前空间内暂无其他可协同的 Agent。" }],
              details: { count: 0 },
            };
          }
          const lines = peers.map(
            (p) => `- **${p.name}** (id: \`${p.id}\`)${p.description ? `：${p.description}` : ""}`,
          );
          return {
            content: [{ type: "text", text: lines.join("\n") }],
            details: { count: peers.length },
          };
        }
        if (!params.target?.trim() || !params.question?.trim()) {
          throw new Error("action='ask' requires both target and question");
        }
        const res = await consult(params.target.trim(), params.question.trim());
        return {
          content: [
            {
              type: "text",
              text: `[来自协同 Agent「${res.agentName}」的回复]\n\n${res.answer}`,
            },
          ],
          details: { agentName: res.agentName },
        };
      },
    });
  }

  if (enabled.has("subagent") && ctx.runSubagent && depth < 2) {
    const runSub = ctx.runSubagent;
    tools.push({
      name: "subagent",
      label: "Spawn Subagent",
      description:
        "Spawn an isolated ephemeral subagent with a clean context window to handle a focused research, analysis, or multi-step subtask without polluting the main conversation.",
      parameters: Type.Object({
        task: Type.String({ description: "Complete, self-contained task description for the subagent" }),
        systemPrompt: Type.Optional(
          Type.String({ description: "Optional specialized system instruction for the subagent" }),
        ),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { task: string; systemPrompt?: string };
        if (!params.task?.trim()) throw new Error("task is required");
        const res = await runSub(params.task.trim(), params.systemPrompt?.trim());
        return {
          content: [{ type: "text", text: res.output || "(subagent returned empty output)" }],
          details: { depth: depth + 1 },
        };
      },
    });
  }

  if (enabled.has("show_widget")) {
    tools.push(...createWidgetTools(ctx.onWidgetCreated));
  }

  return tools;
}
