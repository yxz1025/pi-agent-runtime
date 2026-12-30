import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { AgentRuntime } from "../runtime/runtime.ts";
import type {
  AgentHarnessStatus,
  ApproveRunInput,
  CallerContext,
  CreateAgentInput,
  CreateChannelInput,
  CreateCustomToolInput,
  CreateSessionInput,
  CreateSpaceInput,
  InstallSkillPackageInput,
  McpServerConfig,
  ResumeRunInput,
  RunMode,
  StartRunInput,
  TriggerConfig,
  UpdateAgentInput,
  UpdateChannelGroupInput,
  UpdateChannelInput,
  UpdateCustomToolInput,
  UpdateModelSettingsInput,
  UpsertSkillInput,
} from "../types.ts";
import { ADMIN_UI_HTML } from "./admin-ui.ts";
import { parseUploadedAttachment } from "./attachment-parser.ts";
import { renderSharedChatHtml } from "./chat-ui.ts";
import {
  extractBearerToken,
  verifyApiKey,
  verifyWebhookSignature,
} from "./auth.ts";

const MAX_BODY_BYTES = 20 * 1024 * 1024; // 20 MB (supports multi-file skill package uploads)

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text, "utf-8"),
  });
  res.end(text);
}

function sendError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
): void {
  sendJson(res, status, { error: { code, message } });
}

async function readRawBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error("Request body exceeds 4MB limit.");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

async function readJsonBody<T = Record<string, unknown>>(
  req: IncomingMessage,
): Promise<{ raw: string; data: T }> {
  const raw = await readRawBody(req);
  if (!raw.trim()) return { raw: "", data: {} as T };
  try {
    return { raw, data: JSON.parse(raw) as T };
  } catch {
    throw new Error("Invalid JSON request body.");
  }
}

async function streamRunEvents(
  res: ServerResponse,
  runtime: AgentRuntime,
  runId: string,
): Promise<void> {
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
  });

  const keepAlive = setInterval(() => {
    res.write(": ping\n\n");
  }, 15_000);

  let unsubscribe: (() => void) | undefined;
  const cleanup = () => {
    clearInterval(keepAlive);
    unsubscribe?.();
    unsubscribe = undefined;
  };

  res.on("close", cleanup);

  unsubscribe = await runtime.events.subscribeWithStoreReplay(
    runId,
    (event) => {
      if (res.writableEnded) return;
      res.write(`id: ${event.id}\n`);
      res.write(`event: ${event.type}\n`);
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (
        event.type === "run.completed" ||
        event.type === "run.failed" ||
        event.type === "run.cancelled"
      ) {
        cleanup();
        res.end();
      }
    },
  );
}

export interface RuntimeHttpServer {
  server: Server;
  url: string;
  close(): Promise<void>;
}

export async function startRuntimeHttpServer(
  runtime: AgentRuntime,
  opts?: { host?: string; port?: number },
): Promise<RuntimeHttpServer> {
  const host = opts?.host ?? runtime.config.host;
  const port = opts?.port ?? runtime.config.port;

  const server = createServer(async (req, res) => {
    const method = (req.method ?? "GET").toUpperCase();
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    try {
      // Shareable Dedicated Agent Web Chat Page: GET /chat/:agentId
      const chatPageMatch = pathname.match(/^\/chat\/([^/]+)$/);
      if (method === "GET" && chatPageMatch) {
        const agentId = decodeURIComponent(chatPageMatch[1]);
        const html = renderSharedChatHtml(agentId);
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": Buffer.byteLength(html, "utf-8"),
        });
        res.end(html);
        return;
      }

      // ===== Shareable Agent Chat User APIs (/api/chat/:agentId/*) =====
      const chatApiMatch = pathname.match(/^\/api\/chat\/([^/]+)(\/.*)?$/);
      if (chatApiMatch) {
        const ownerUserId = String(req.headers["x-user-id"] ?? "").trim() || "guest";
        const agentId = decodeURIComponent(chatApiMatch[1]);
        const subPath = chatApiMatch[2] || "";

        const agent = await runtime.getAgent(agentId);
        if (!agent) {
          return sendError(res, 404, "AGENT_NOT_FOUND", `Agent "${agentId}" 不存在。`);
        }

        if (method === "GET" && subPath === "/info") {
          return sendJson(res, 200, {
            id: agent.id,
            name: agent.name,
            description: agent.description ?? "",
            status: agent.status,
            modelId: agent.config.modelId,
          });
        }

        if (method === "GET" && subPath === "/sessions") {
          const allSessions = await runtime.listSessions({ agentId, limit: 200 });
          const mine = allSessions.filter(
            (s) => s.metadata?.ownerUserId === ownerUserId && s.metadata?.source === "shared_chat",
          );
          return sendJson(res, 200, { sessions: mine });
        }

        const chatSessMsgMatch = subPath.match(/^\/sessions\/([^/]+)\/messages$/);
        if (method === "GET" && chatSessMsgMatch) {
          const sessionId = decodeURIComponent(chatSessMsgMatch[1]);
          const sess = await runtime.getSession(sessionId);
          if (!sess || sess.agentId !== agentId || sess.metadata?.ownerUserId !== ownerUserId) {
            return sendError(res, 404, "SESSION_NOT_FOUND", "会话不存在或无权访问。");
          }
          const runs = await runtime.listRuns({ sessionId, limit: 100 });
          const ordered = [...runs].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
          return sendJson(res, 200, { runs: ordered });
        }

        const chatSessCompactMatch = subPath.match(/^\/sessions\/([^/]+)\/compact$/);
        if (method === "POST" && chatSessCompactMatch) {
          const sessionId = decodeURIComponent(chatSessCompactMatch[1]);
          const sess = await runtime.getSession(sessionId);
          if (!sess || sess.agentId !== agentId || sess.metadata?.ownerUserId !== ownerUserId) {
            return sendError(res, 404, "SESSION_NOT_FOUND", "会话不存在或无权访问。");
          }
          const { data } = await readJsonBody<{ instructions?: string }>(req);
          const summary = await runtime.compactSession(sessionId, data.instructions);
          return sendJson(res, 200, summary);
        }

        const chatSessDelMatch = subPath.match(/^\/sessions\/([^/]+)$/);
        if (method === "DELETE" && chatSessDelMatch) {
          const sessionId = decodeURIComponent(chatSessDelMatch[1]);
          const sess = await runtime.getSession(sessionId);
          if (!sess || sess.agentId !== agentId || sess.metadata?.ownerUserId !== ownerUserId) {
            return sendError(res, 404, "SESSION_NOT_FOUND", "会话不存在或无权访问。");
          }
          const deleted = await runtime.deleteSession(sessionId);
          return sendJson(res, 200, { deleted });
        }

        const chatRunCancelMatch = subPath.match(/^\/runs\/([^/]+)\/cancel$/);
        if (method === "POST" && chatRunCancelMatch) {
          const runId = decodeURIComponent(chatRunCancelMatch[1]);
          const run = await runtime.getRun(runId);
          if (!run || run.agentId !== agentId || run.callerContext?.userId !== ownerUserId) {
            return sendError(res, 404, "RUN_NOT_FOUND", "运行不存在或无权操作。");
          }
          const cancelled = await runtime.cancelRun(runId);
          return sendJson(res, 200, { cancelled });
        }

        if (method === "POST" && subPath === "/runs") {
          const { data } = await readJsonBody<{
            sessionId?: string;
            prompt?: string;
            images?: Array<{ data: string; mimeType: string }>;
            attachments?: Array<{ name: string; content?: string; contentBase64?: string }>;
          }>(req);
          const rawPrompt = (data.prompt ?? "").replace(/\u0000/g, "").trim();
          const images = Array.isArray(data.images)
            ? data.images
                .filter((img) => img && typeof img.data === "string" && typeof img.mimeType === "string")
                .slice(0, 6)
            : [];
          const rawAttachments = Array.isArray(data.attachments)
            ? data.attachments
                .filter(
                  (a) =>
                    a &&
                    typeof a.name === "string" &&
                    (typeof a.content === "string" || typeof a.contentBase64 === "string"),
                )
                .slice(0, 6)
            : [];
          if (!rawPrompt && images.length === 0 && rawAttachments.length === 0) {
            return sendError(res, 400, "INVALID_INPUT", "请输入问题或上传附件。");
          }

          let targetSessionId = data.sessionId?.trim() || undefined;
          if (targetSessionId) {
            const existingSess = await runtime.getSession(targetSessionId);
            if (
              !existingSess ||
              existingSess.agentId !== agentId ||
              existingSess.metadata?.ownerUserId !== ownerUserId
            ) {
              return sendError(res, 403, "FORBIDDEN", "无权访问该会话。");
            }
          } else {
            const titleText = (rawPrompt || rawAttachments[0]?.name || "图片分析").slice(0, 32);
            const created = await runtime.createSession({
              spaceId: agent.spaceId,
              agentId: agent.id,
              agentVersion: agent.activeVersion,
              metadata: {
                source: "shared_chat",
                ownerUserId,
                title: titleText,
              },
            });
            targetSessionId = created.id;
          }

          const parsedAttachments = rawAttachments.map((a) => {
            try {
              return parseUploadedAttachment(a);
            } catch (err) {
              return {
                name: a.name.replace(/\u0000/g, ""),
                extractedText: `（解析附件 ${a.name} 失败：${err instanceof Error ? err.message : String(err)}）`,
              };
            }
          });

          // If sandbox is enabled on this Agent, also save uploaded binary files to /workspace/uploads/<name>
          if (agent.config.resources.sandboxEnabled && runtime.sandbox.provider) {
            for (const pa of parsedAttachments) {
              if (!pa.rawBuffer) continue;
              const safeFile = pa.name.replace(/[^a-zA-Z0-9._\u4e00-\u9fa5-]/g, "_").slice(0, 120);
              try {
                await runtime.sandbox.provider.ensureSandbox(targetSessionId, {
                  enabled: true,
                  network: agent.config.resources.networkPolicy,
                });
                await runtime.sandbox.provider.writeFile(
                  targetSessionId,
                  `/workspace/uploads/${safeFile}`,
                  pa.rawBuffer,
                );
              } catch {
                // Best-effort sandbox staging; extracted text is still injected into prompt
              }
            }
          }

          let fullPrompt = rawPrompt || "请分析我上传的附件内容。";
          if (parsedAttachments.length > 0) {
            const attBlocks = parsedAttachments.map((a) => {
              const safeContent = a.extractedText.slice(0, 50_000);
              return `\n\n--- 附件文件: ${a.name} ---\n${safeContent}\n--- 附件结束 ---`;
            });
            fullPrompt += attBlocks.join("");
          }

          const run = await runtime.startAgentRun(agentId, {
            sessionId: targetSessionId,
            mode: "stream",
            input: {
              prompt: fullPrompt,
              ...(images.length > 0 ? { images } : {}),
            },
            callerContext: {
              userId: ownerUserId,
            },
            metadata: {
              source: "shared_chat",
              displayPrompt: rawPrompt,
              attachmentNames: [
                ...parsedAttachments.map((a) => a.name),
                ...images.map((_, idx) => `图片${idx + 1}`),
              ],
            },
          });
          return streamRunEvents(res, runtime, run.id);
        }

        return sendError(res, 404, "NOT_FOUND", "Unsupported chat endpoint.");
      }


      // Lightweight Admin Web UI (GET / and GET /admin)
      if (
        method === "GET" &&
        runtime.config.enableAdminUi &&
        (pathname === "/" || pathname === "/admin")
      ) {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": Buffer.byteLength(ADMIN_UI_HTML, "utf-8"),
        });
        res.end(ADMIN_UI_HTML);
        return;
      }

      // Health probes (unauthenticated)
      if (method === "GET" && pathname === "/healthz") {
        return sendJson(res, 200, { ok: true, service: "agent-runtime" });
      }
      if (method === "GET" && pathname === "/readyz") {
        return sendJson(res, 200, {
          ok: true,
          store: runtime.config.store.type,
          skillsCount: runtime.skills.list().length,
        });
      }

      // Public webhook trigger fire endpoint (uses Trigger HMAC signature or API key)
      const triggerFireMatch = pathname.match(/^\/v1\/triggers\/([^/]+)\/fire$/);
      if (method === "POST" && triggerFireMatch) {
        const triggerId = decodeURIComponent(triggerFireMatch[1]);
        const trigger = await runtime.triggers.get(triggerId);
        if (!trigger) {
          return sendError(res, 404, "TRIGGER_NOT_FOUND", `Trigger "${triggerId}" not found.`);
        }
        const { raw, data } = await readJsonBody<{
          payload?: Record<string, unknown>;
          idempotencyKey?: string;
          mode?: RunMode;
          callerContext?: CallerContext;
        }>(req);
        const secret = trigger.webhookSecret || runtime.config.webhookSecret;
        const sigHeader = req.headers["x-trigger-signature"] as string | undefined;
        const apiKeyOk =
          Boolean(runtime.config.apiKey) &&
          verifyApiKey(req, runtime.config.apiKey);
        const sigOk = verifyWebhookSignature(raw, sigHeader, secret);
        if (!apiKeyOk && !sigOk) {
          return sendError(res, 401, "UNAUTHORIZED", "Invalid trigger signature or API key.");
        }

        const run = await runtime.triggers.fire(triggerId, {
          payload: data.payload ?? (data as unknown as Record<string, unknown>),
          idempotencyKey:
            data.idempotencyKey ??
            (req.headers["idempotency-key"] as string | undefined),
          mode: data.mode,
          callerContext: data.callerContext,
        });
        return sendJson(res, run.mode === "sync" ? 200 : 202, run);
      }

      // Agent-dedicated Data Plane endpoint: POST /v1/agents/:agentId/runs
      // Accepts either global RUNTIME_API_KEY or this Agent's dedicated ar_ag_* API key.
      const agentRunMatch = pathname.match(/^\/v1\/agents\/([^/]+)\/runs$/);
      if (method === "POST" && agentRunMatch) {
        const agentId = decodeURIComponent(agentRunMatch[1]);
        const token = extractBearerToken(req);
        let authorized = false;
        if (token && token.startsWith("ar_ag_")) {
          const matchedAgent = await runtime.authenticateAgentApiKey(token);
          authorized = Boolean(matchedAgent && matchedAgent.id === agentId);
        } else {
          authorized = verifyApiKey(req, runtime.config.apiKey);
        }
        if (!authorized) {
          return sendError(
            res,
            401,
            "UNAUTHORIZED",
            "Invalid or missing Agent API key or Bearer token.",
          );
        }

        const { data } = await readJsonBody<StartRunInput>(req);
        if (!data.input?.prompt) {
          return sendError(res, 400, "INVALID_INPUT", "input.prompt is required.");
        }
        if (!data.idempotencyKey && req.headers["idempotency-key"]) {
          data.idempotencyKey = String(req.headers["idempotency-key"]);
        }
        const acceptStream =
          data.mode === "stream" ||
          String(req.headers.accept ?? "").includes("text/event-stream");
        if (acceptStream && !data.mode) {
          data.mode = "stream";
        }
        const run = await runtime.startAgentRun(agentId, data);
        if (data.mode === "stream") {
          return streamRunEvents(res, runtime, run.id);
        }
        return sendJson(res, run.mode === "sync" ? 200 : 202, run);
      }

      // All other /v1/* endpoints require API key (when configured)
      if (!verifyApiKey(req, runtime.config.apiKey)) {
        return sendError(res, 401, "UNAUTHORIZED", "Invalid or missing Bearer API key.");
      }

      // ===== Admin: Online Custom Tools =====
      if (pathname === "/v1/admin/tools") {
        if (method === "GET") {
          const spaceId = url.searchParams.get("spaceId") ?? undefined;
          const tools = await runtime.listCustomTools(spaceId);
          return sendJson(res, 200, { tools });
        }
        if (method === "POST") {
          const { data } = await readJsonBody<CreateCustomToolInput>(req);
          const created = await runtime.createCustomTool(data);
          return sendJson(res, 201, created);
        }
      }
      const adminToolMatch = pathname.match(/^\/v1\/admin\/tools\/([^/]+)$/);
      if (adminToolMatch) {
        const toolId = decodeURIComponent(adminToolMatch[1]);
        if (method === "GET") {
          const tool = await runtime.getSanitizedCustomTool(toolId);
          if (!tool) return sendError(res, 404, "TOOL_NOT_FOUND", `Tool "${toolId}" not found.`);
          return sendJson(res, 200, tool);
        }
        if (method === "PUT") {
          const { data } = await readJsonBody<UpdateCustomToolInput>(req);
          const updated = await runtime.updateCustomTool(toolId, data);
          return sendJson(res, 200, updated);
        }
        if (method === "DELETE") {
          const deleted = await runtime.deleteCustomTool(toolId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }
      const adminToolTestMatch = pathname.match(/^\/v1\/admin\/tools\/([^/]+)\/test$/);
      if (method === "POST" && adminToolTestMatch) {
        const toolId = decodeURIComponent(adminToolTestMatch[1]);
        const { data } = await readJsonBody<{ params?: Record<string, unknown> }>(req);
        const result = await runtime.testCustomTool(toolId, data.params ?? {});
        return sendJson(res, 200, result);
      }

      // ===== Admin: Message Channels & Groups =====
      if (pathname === "/v1/admin/channels") {
        if (method === "GET") {
          const spaceId = url.searchParams.get("spaceId") ?? undefined;
          const channels = await runtime.listChannels(spaceId);
          return sendJson(res, 200, { channels });
        }
        if (method === "POST") {
          const { data } = await readJsonBody<CreateChannelInput>(req);
          const created = await runtime.createChannel(data);
          return sendJson(res, 201, created);
        }
      }
      const adminChannelMatch = pathname.match(/^\/v1\/admin\/channels\/([^/]+)$/);
      if (adminChannelMatch) {
        const channelId = decodeURIComponent(adminChannelMatch[1]);
        if (method === "PUT") {
          const { data } = await readJsonBody<UpdateChannelInput>(req);
          const updated = await runtime.updateChannel(channelId, data);
          return sendJson(res, 200, updated);
        }
        if (method === "DELETE") {
          const deleted = await runtime.deleteChannel(channelId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }
      const adminChannelBindMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/bind$/,
      );
      if (method === "POST" && adminChannelBindMatch) {
        const channelId = decodeURIComponent(adminChannelBindMatch[1]);
        const { data } = await readJsonBody<{ agentId?: string }>(req);
        if (!data.agentId) {
          return sendError(res, 400, "INVALID_INPUT", "agentId is required.");
        }
        const bound = await runtime.bindChannelToAgent(channelId, data.agentId);
        return sendJson(res, 200, bound);
      }
      const adminChannelUnbindMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/unbind$/,
      );
      if (method === "POST" && adminChannelUnbindMatch) {
        const channelId = decodeURIComponent(adminChannelUnbindMatch[1]);
        const unbound = await runtime.unbindChannel(channelId);
        return sendJson(res, 200, unbound);
      }
      const adminChannelReconnectMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/reconnect$/,
      );
      if (method === "POST" && adminChannelReconnectMatch) {
        const channelId = decodeURIComponent(adminChannelReconnectMatch[1]);
        const reconnected = await runtime.reconnectChannel(channelId);
        return sendJson(res, 200, reconnected);
      }
      const adminChannelGroupsMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/groups$/,
      );
      if (method === "GET" && adminChannelGroupsMatch) {
        const channelId = decodeURIComponent(adminChannelGroupsMatch[1]);
        const groups = await runtime.listChannelGroups(channelId);
        return sendJson(res, 200, { groups });
      }
      const adminChannelGroupItemMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/groups\/([^/]+)$/,
      );
      if (adminChannelGroupItemMatch) {
        const channelId = decodeURIComponent(adminChannelGroupItemMatch[1]);
        const groupId = decodeURIComponent(adminChannelGroupItemMatch[2]);
        if (method === "PUT") {
          const { data } = await readJsonBody<UpdateChannelGroupInput>(req);
          const updated = await runtime.updateChannelGroup(channelId, groupId, data);
          return sendJson(res, 200, updated);
        }
        if (method === "DELETE") {
          const deleted = await runtime.deleteChannelGroup(channelId, groupId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }
      const adminChannelGroupResetMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/groups\/([^/]+)\/reset-session$/,
      );
      if (method === "POST" && adminChannelGroupResetMatch) {
        const channelId = decodeURIComponent(adminChannelGroupResetMatch[1]);
        const groupId = decodeURIComponent(adminChannelGroupResetMatch[2]);
        const updated = await runtime.resetChannelGroupSession(channelId, groupId);
        return sendJson(res, 200, updated);
      }
      const adminChannelGroupCompactMatch = pathname.match(
        /^\/v1\/admin\/channels\/([^/]+)\/groups\/([^/]+)\/compact$/,
      );
      if (method === "POST" && adminChannelGroupCompactMatch) {
        const channelId = decodeURIComponent(adminChannelGroupCompactMatch[1]);
        const groupId = decodeURIComponent(adminChannelGroupCompactMatch[2]);
        const { data } = await readJsonBody<{ instructions?: string }>(req);
        const summary = await runtime.compactChannelGroupSession(
          channelId,
          groupId,
          data.instructions,
        );
        return sendJson(res, 200, summary);
      }

      // ===== Admin: Spaces =====
      if (pathname === "/v1/admin/spaces") {
        if (method === "GET") {
          const spaces = await runtime.listSpaces();
          return sendJson(res, 200, { spaces });
        }
        if (method === "POST") {
          const { data } = await readJsonBody<CreateSpaceInput>(req);
          const space = await runtime.createSpace(data);
          return sendJson(res, 201, space);
        }
      }
      const adminSpaceMatch = pathname.match(/^\/v1\/admin\/spaces\/([^/]+)$/);
      if (adminSpaceMatch && method === "DELETE") {
        const spaceId = decodeURIComponent(adminSpaceMatch[1]);
        const deleted = await runtime.deleteSpace(spaceId);
        return sendJson(res, deleted ? 200 : 404, { deleted });
      }

      // ===== Admin: Agent Harnesses =====
      if (pathname === "/v1/admin/agents") {
        if (method === "GET") {
          const spaceId = url.searchParams.get("spaceId") ?? undefined;
          const statusParam = url.searchParams.get("status") ?? undefined;
          const status =
            statusParam === "healthy" ||
            statusParam === "error" ||
            statusParam === "stopped"
              ? (statusParam as AgentHarnessStatus)
              : undefined;
          const search = url.searchParams.get("search") ?? undefined;
          const result = await runtime.listAgents({ spaceId, status, search });
          return sendJson(res, 200, result);
        }
        if (method === "POST") {
          const { data } = await readJsonBody<CreateAgentInput>(req);
          const created = await runtime.createAgent(data);
          return sendJson(res, 201, created);
        }
      }

      const adminAgentMatch = pathname.match(/^\/v1\/admin\/agents\/([^/]+)$/);
      if (adminAgentMatch) {
        const agentId = decodeURIComponent(adminAgentMatch[1]);
        if (method === "GET") {
          const agent = await runtime.getSanitizedAgent(agentId);
          if (!agent) {
            return sendError(res, 404, "AGENT_NOT_FOUND", `Agent "${agentId}" not found.`);
          }
          return sendJson(res, 200, agent);
        }
        if (method === "PUT") {
          const { data } = await readJsonBody<UpdateAgentInput>(req);
          const updated = await runtime.updateAgent(agentId, data);
          return sendJson(res, 200, updated);
        }
        if (method === "DELETE") {
          const deleted = await runtime.deleteAgent(agentId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }

      const adminAgentVersionsMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/versions$/,
      );
      if (method === "GET" && adminAgentVersionsMatch) {
        const agentId = decodeURIComponent(adminAgentVersionsMatch[1]);
        const versions = await runtime.listAgentVersions(agentId);
        return sendJson(res, 200, { versions });
      }

      const adminAgentActivateMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/versions\/([^/]+)\/activate$/,
      );
      if (method === "POST" && adminAgentActivateMatch) {
        const agentId = decodeURIComponent(adminAgentActivateMatch[1]);
        const version = decodeURIComponent(adminAgentActivateMatch[2]);
        const updated = await runtime.activateAgentVersion(agentId, version);
        return sendJson(res, 200, updated);
      }

      const adminAgentRotateKeyMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/api-key\/rotate$/,
      );
      if (method === "POST" && adminAgentRotateKeyMatch) {
        const agentId = decodeURIComponent(adminAgentRotateKeyMatch[1]);
        const rotated = await runtime.rotateAgentApiKey(agentId);
        return sendJson(res, 200, rotated);
      }

      const adminAgentSessionsMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/sessions$/,
      );
      if (method === "GET" && adminAgentSessionsMatch) {
        const agentId = decodeURIComponent(adminAgentSessionsMatch[1]);
        const limit = Number(url.searchParams.get("limit") ?? "100");
        const sessions = await runtime.listSessions({ agentId, limit });
        return sendJson(res, 200, { sessions });
      }

      const adminAgentSessionCompactMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/sessions\/([^/]+)\/compact$/,
      );
      if (method === "POST" && adminAgentSessionCompactMatch) {
        const sessionId = decodeURIComponent(adminAgentSessionCompactMatch[2]);
        const { data } = await readJsonBody<{ instructions?: string }>(req);
        const summary = await runtime.compactSession(sessionId, data.instructions);
        return sendJson(res, 200, summary);
      }

      const adminAgentRunsMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/runs$/,
      );
      if (method === "GET" && adminAgentRunsMatch) {
        const agentId = decodeURIComponent(adminAgentRunsMatch[1]);
        const limit = Number(url.searchParams.get("limit") ?? "100");
        const runs = await runtime.listRuns({ agentId, limit });
        return sendJson(res, 200, { runs });
      }

      const adminAgentMemoriesMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/memories$/,
      );
      if (adminAgentMemoriesMatch) {
        const agentId = decodeURIComponent(adminAgentMemoriesMatch[1]);
        if (method === "GET") {
          const q = url.searchParams.get("q") ?? undefined;
          const memories = await runtime.listAgentMemories(agentId, q);
          return sendJson(res, 200, { memories });
        }
        if (method === "POST") {
          const { data } = await readJsonBody<{
            id?: string;
            key?: string;
            category?: string;
            content?: string;
            tags?: string[];
          }>(req);
          if (!data.content?.trim()) {
            return sendError(res, 400, "INVALID_INPUT", "content is required.");
          }
          const saved = await runtime.upsertAgentMemory(agentId, {
            id: data.id,
            key: data.key,
            category: data.category,
            content: data.content,
            tags: data.tags,
          });
          return sendJson(res, 200, saved);
        }
      }
      const adminAgentMemoryItemMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/memories\/([^/]+)$/,
      );
      if (method === "DELETE" && adminAgentMemoryItemMatch) {
        const memoryId = decodeURIComponent(adminAgentMemoryItemMatch[2]);
        const deleted = await runtime.deleteAgentMemory(memoryId);
        return sendJson(res, deleted ? 200 : 404, { deleted });
      }
      const adminAgentMemoryPromoteMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/memories\/([^/]+)\/promote$/,
      );
      if (method === "POST" && adminAgentMemoryPromoteMatch) {
        const agentId = decodeURIComponent(adminAgentMemoryPromoteMatch[1]);
        const memoryId = decodeURIComponent(adminAgentMemoryPromoteMatch[2]);
        const candidate = await runtime.promoteMemoryToSkillCandidate(agentId, memoryId);
        return sendJson(res, 200, candidate);
      }

      const adminAgentCandidatesMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/skill-candidates$/,
      );
      if (method === "GET" && adminAgentCandidatesMatch) {
        const agentId = decodeURIComponent(adminAgentCandidatesMatch[1]);
        const candidates = await runtime.listAgentSkillCandidates(agentId);
        return sendJson(res, 200, { candidates });
      }
      const adminAgentCandidateApproveMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/skill-candidates\/([^/]+)\/approve$/,
      );
      if (method === "POST" && adminAgentCandidateApproveMatch) {
        const agentId = decodeURIComponent(adminAgentCandidateApproveMatch[1]);
        const candidateId = decodeURIComponent(adminAgentCandidateApproveMatch[2]);
        const { data } = await readJsonBody<{
          name?: string;
          description?: string;
          body?: string;
          tags?: string[];
        }>(req);
        const result = await runtime.approveAgentSkillCandidate(agentId, candidateId, data);
        return sendJson(res, 200, result);
      }
      const adminAgentCandidateDismissMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/skill-candidates\/([^/]+)\/dismiss$/,
      );
      if (method === "POST" && adminAgentCandidateDismissMatch) {
        const agentId = decodeURIComponent(adminAgentCandidateDismissMatch[1]);
        const candidateId = decodeURIComponent(adminAgentCandidateDismissMatch[2]);
        const updated = await runtime.dismissAgentSkillCandidate(agentId, candidateId);
        return sendJson(res, 200, updated);
      }


      const adminAgentTriggersMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/triggers$/,
      );
      if (adminAgentTriggersMatch) {
        const agentId = decodeURIComponent(adminAgentTriggersMatch[1]);
        if (method === "GET") {
          const all = await runtime.triggers.list();
          return sendJson(res, 200, {
            triggers: all.filter((t) => t.agentId === agentId),
          });
        }
        if (method === "POST") {
          const agent = await runtime.getAgent(agentId);
          if (!agent) {
            return sendError(res, 404, "AGENT_NOT_FOUND", `Agent "${agentId}" not found.`);
          }
          const { data } = await readJsonBody<
            Omit<TriggerConfig, "id" | "createdAt" | "updatedAt"> & {
              id?: string;
            }
          >(req);
          if (!data.promptTemplate) {
            return sendError(res, 400, "INVALID_INPUT", "promptTemplate is required.");
          }
          const triggerId =
            data.id?.trim() ||
            `trg_${agentId.slice(-6)}_${Date.now().toString(36)}`;
          const saved = await runtime.triggers.upsert(triggerId, {
            ...data,
            spaceId: agent.spaceId,
            agentId: agent.id,
          });
          return sendJson(res, 201, saved);
        }
      }
      const adminAgentTriggerItemMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/triggers\/([^/]+)$/,
      );
      if (adminAgentTriggerItemMatch && method === "PUT") {
        const agentId = decodeURIComponent(adminAgentTriggerItemMatch[1]);
        const triggerId = decodeURIComponent(adminAgentTriggerItemMatch[2]);
        const existing = await runtime.triggers.get(triggerId);
        if (!existing || existing.agentId !== agentId) {
          return sendError(res, 404, "TRIGGER_NOT_FOUND", `Trigger "${triggerId}" not found.`);
        }
        const { data } = await readJsonBody<Partial<TriggerConfig>>(req);
        const saved = await runtime.triggers.upsert(triggerId, {
          ...existing,
          ...data,
          spaceId: existing.spaceId,
          agentId: existing.agentId,
        });
        return sendJson(res, 200, saved);
      }
      const adminAgentTriggerRunMatch = pathname.match(
        /^\/v1\/admin\/agents\/([^/]+)\/triggers\/([^/]+)\/run$/,
      );
      if (adminAgentTriggerRunMatch && method === "POST") {
        const agentId = decodeURIComponent(adminAgentTriggerRunMatch[1]);
        const triggerId = decodeURIComponent(adminAgentTriggerRunMatch[2]);
        const existing = await runtime.triggers.get(triggerId);
        if (!existing || existing.agentId !== agentId) {
          return sendError(res, 404, "TRIGGER_NOT_FOUND", `Trigger "${triggerId}" not found.`);
        }
        const { data } = await readJsonBody<{
          payload?: Record<string, unknown>;
          mode?: RunMode;
        }>(req);
        const run = await runtime.triggers.fire(triggerId, {
          payload: data.payload ?? { manualTest: true, triggeredAt: new Date().toISOString() },
          mode: data.mode ?? "async",
          force: true,
        });
        return sendJson(res, run.mode === "sync" ? 200 : 202, run);
      }

      // ===== Sessions =====
      if (method === "POST" && pathname === "/v1/sessions") {
        const { data } = await readJsonBody<CreateSessionInput>(req);
        const session = await runtime.createSession(data);
        return sendJson(res, 201, session);
      }
      if (method === "GET" && pathname === "/v1/sessions") {
        const includeArchived = url.searchParams.get("includeArchived") === "true";
        const limit = Number(url.searchParams.get("limit") ?? "100");
        const spaceId = url.searchParams.get("spaceId") ?? undefined;
        const agentId = url.searchParams.get("agentId") ?? undefined;
        const sessions = await runtime.listSessions({
          includeArchived,
          limit,
          spaceId,
          agentId,
        });
        return sendJson(res, 200, { sessions });
      }
      const sessionMatch = pathname.match(/^\/v1\/sessions\/([^/]+)$/);
      if (sessionMatch) {
        const sessionId = decodeURIComponent(sessionMatch[1]);
        if (method === "GET") {
          const session = await runtime.getSession(sessionId);
          if (!session) return sendError(res, 404, "SESSION_NOT_FOUND", `Session "${sessionId}" not found.`);
          return sendJson(res, 200, session);
        }
        if (method === "DELETE") {
          const deleted = await runtime.deleteSession(sessionId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }
      const sessionContextMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/context$/);
      if (method === "GET" && sessionContextMatch) {
        const sessionId = decodeURIComponent(sessionContextMatch[1]);
        const budget = await runtime.inspectSessionContext(sessionId);
        return sendJson(res, 200, budget);
      }
      const sessionCompactMatch = pathname.match(/^\/v1\/sessions\/([^/]+)\/compact$/);
      if (method === "POST" && sessionCompactMatch) {
        const sessionId = decodeURIComponent(sessionCompactMatch[1]);
        const { data } = await readJsonBody<{ instructions?: string }>(req);
        const summary = await runtime.compactSession(sessionId, data.instructions);
        return sendJson(res, 200, summary);
      }

      // ===== Runs =====
      if (method === "POST" && pathname === "/v1/runs") {
        const { data } = await readJsonBody<StartRunInput>(req);
        if (!data.input?.prompt) {
          return sendError(res, 400, "INVALID_INPUT", "input.prompt is required.");
        }
        if (!data.idempotencyKey && req.headers["idempotency-key"]) {
          data.idempotencyKey = String(req.headers["idempotency-key"]);
        }
        const run = await runtime.startRun(data);
        if (data.mode === "stream") {
          return streamRunEvents(res, runtime, run.id);
        }
        return sendJson(res, run.mode === "sync" ? 200 : 202, run);
      }
      if (method === "GET" && pathname === "/v1/runs") {
        const sessionId = url.searchParams.get("sessionId") ?? undefined;
        const spaceId = url.searchParams.get("spaceId") ?? undefined;
        const agentId = url.searchParams.get("agentId") ?? undefined;
        const limit = Number(url.searchParams.get("limit") ?? "100");
        const runs = await runtime.listRuns({ sessionId, spaceId, agentId, limit });
        return sendJson(res, 200, { runs });
      }
      const runMatch = pathname.match(/^\/v1\/runs\/([^/]+)$/);
      if (method === "GET" && runMatch) {
        const runId = decodeURIComponent(runMatch[1]);
        const run = await runtime.getRun(runId);
        if (!run) return sendError(res, 404, "RUN_NOT_FOUND", `Run "${runId}" not found.`);
        return sendJson(res, 200, run);
      }
      const runEventsMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/events$/);
      if (method === "GET" && runEventsMatch) {
        const runId = decodeURIComponent(runEventsMatch[1]);
        const run = await runtime.getRun(runId);
        if (!run) return sendError(res, 404, "RUN_NOT_FOUND", `Run "${runId}" not found.`);
        return streamRunEvents(res, runtime, runId);
      }
      const runApproveMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/approve$/);
      if (method === "POST" && runApproveMatch) {
        const runId = decodeURIComponent(runApproveMatch[1]);
        const { data } = await readJsonBody<ApproveRunInput>(req);
        if (typeof data.approved !== "boolean") {
          return sendError(res, 400, "INVALID_INPUT", "approved (boolean) is required.");
        }
        const run = await runtime.approveRun(runId, data);
        return sendJson(res, 200, run);
      }
      const runResumeMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/resume$/);
      if (method === "POST" && runResumeMatch) {
        const runId = decodeURIComponent(runResumeMatch[1]);
        const { data } = await readJsonBody<ResumeRunInput>(req);
        if (!data.externalJobId || !data.status) {
          return sendError(res, 400, "INVALID_INPUT", "externalJobId and status are required.");
        }
        const run = await runtime.resumeRun(runId, data);
        return sendJson(res, 200, run);
      }
      const runCancelMatch = pathname.match(/^\/v1\/runs\/([^/]+)\/cancel$/);
      if (method === "POST" && runCancelMatch) {
        const runId = decodeURIComponent(runCancelMatch[1]);
        const run = await runtime.cancelRun(runId);
        return sendJson(res, 200, run);
      }

      // ===== Triggers =====
      if (method === "GET" && pathname === "/v1/triggers") {
        const triggers = await runtime.triggers.list();
        return sendJson(res, 200, { triggers });
      }
      const triggerMatch = pathname.match(/^\/v1\/triggers\/([^/]+)$/);
      if (triggerMatch) {
        const triggerId = decodeURIComponent(triggerMatch[1]);
        if (method === "PUT") {
          const { data } = await readJsonBody<
            Omit<TriggerConfig, "id" | "createdAt" | "updatedAt">
          >(req);
          if (!data.promptTemplate) {
            return sendError(res, 400, "INVALID_INPUT", "promptTemplate is required.");
          }
          const saved = await runtime.triggers.upsert(triggerId, data);
          return sendJson(res, 200, saved);
        }
        if (method === "DELETE") {
          const deleted = await runtime.triggers.remove(triggerId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }

      // ===== Model Settings =====
      if (pathname === "/v1/models/settings") {
        if (method === "GET") {
          const spaceId = url.searchParams.get("spaceId") ?? undefined;
          const settings = await runtime.getSanitizedModelSettings(spaceId);
          return sendJson(res, 200, settings);
        }
        if (method === "PUT") {
          const { data } = await readJsonBody<UpdateModelSettingsInput>(req);
          const updated = await runtime.updateModelSettings(data);
          return sendJson(res, 200, updated);
        }
      }
      if (method === "POST" && pathname === "/v1/models/catalog") {
        const { data } = await readJsonBody<{
          provider: string;
          baseUrl?: string;
          apiKey?: string;
          persist?: boolean;
        }>(req);
        if (!data.provider) {
          return sendError(res, 400, "INVALID_INPUT", "provider is required.");
        }
        const catalog = await runtime.fetchModelCatalog(data);
        return sendJson(res, 200, catalog);
      }

      // ===== Skills =====
      if (method === "GET" && pathname === "/v1/skills") {
        const includeDisabled = url.searchParams.get("includeDisabled") === "true";
        const spaceId = url.searchParams.get("spaceId") ?? undefined;
        return sendJson(res, 200, {
          skills: runtime.skills.list({ includeDisabled, spaceId }),
          diagnostics: runtime.skills.getDiagnostics(),
        });
      }
      if (method === "POST" && pathname === "/v1/skills/reload") {
        const result = await runtime.skills.reloadAsync();
        return sendJson(res, 200, result);
      }
      const skillMatch = pathname.match(/^\/v1\/skills\/([^/]+)$/);
      if (skillMatch) {
        const skillName = decodeURIComponent(skillMatch[1]);
        if (method === "GET") {
          const doc = runtime.skills.get(skillName, { includeDisabled: true });
          if (!doc) {
            return sendError(res, 404, "SKILL_NOT_FOUND", `Skill "${skillName}" not found.`);
          }
          return sendJson(res, 200, doc);
        }
        if (method === "PUT") {
          const { data } = await readJsonBody<UpsertSkillInput>(req);
          if (typeof data.body !== "string") {
            return sendError(res, 400, "INVALID_INPUT", "body (string) is required.");
          }
          const saved = await runtime.skills.upsertSkillAsync(skillName, data);
          return sendJson(res, 200, saved);
        }
        if (method === "DELETE") {
          const deleted = await runtime.skills.deleteSkillAsync(skillName);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }

      const skillPkgMatch = pathname.match(/^\/v1\/skills\/([^/]+)\/package$/);
      if (method === "POST" && skillPkgMatch) {
        const skillName = decodeURIComponent(skillPkgMatch[1]);
        const { data } = await readJsonBody<InstallSkillPackageInput>(req);
        if (!Array.isArray(data.files) || data.files.length === 0) {
          return sendError(res, 400, "INVALID_INPUT", "files (non-empty array) is required.");
        }
        const saved = await runtime.installSkillPackage(skillName, data);
        return sendJson(res, 200, saved);
      }

      // ===== Artifacts =====
      const artifactMatch = pathname.match(/^\/v1\/artifacts\/([^/]+)$/);
      if (method === "GET" && artifactMatch) {
        const artifactId = decodeURIComponent(artifactMatch[1]);
        const found = await runtime.getArtifactDownload(artifactId);
        if (!found) {
          return sendError(res, 404, "ARTIFACT_NOT_FOUND", `Artifact "${artifactId}" not found.`);
        }
        res.writeHead(200, {
          "content-type": found.record.mimeType,
          "content-length": found.data.length,
          "content-disposition": `attachment; filename="${encodeURIComponent(found.record.filename)}"`,
        });
        res.end(found.data);
        return;
      }

      // ===== Sandboxes =====
      if (method === "GET" && pathname === "/v1/sandboxes") {
        const sandboxes = await runtime.listSandboxes();
        return sendJson(res, 200, {
          provider: runtime.config.sandbox.provider,
          sandboxes,
        });
      }
      const sandboxMatch = pathname.match(/^\/v1\/sandboxes\/([^/]+)$/);
      if (method === "DELETE" && sandboxMatch) {
        const sessionId = decodeURIComponent(sandboxMatch[1]);
        await runtime.destroySandbox(sessionId);
        return sendJson(res, 200, { destroyed: true, sessionId });
      }

      // ===== MCP Servers =====
      if (method === "GET" && pathname === "/v1/mcps/builtins") {
        const builtins = await runtime.listBuiltinMcps();
        return sendJson(res, 200, { builtins });
      }
      const builtinMcpMatch = pathname.match(/^\/v1\/mcps\/builtins\/([^/]+)$/);
      if (method === "PUT" && builtinMcpMatch) {
        const builtinId = decodeURIComponent(builtinMcpMatch[1]);
        const { data } = await readJsonBody<Record<string, unknown>>(req);
        const status = await runtime.configureBuiltinMcp(
          builtinId as "gitlab" | "jenkins",
          data,
        );
        return sendJson(res, 200, status);
      }
      if (method === "GET" && pathname === "/v1/mcps") {
        const spaceId = url.searchParams.get("spaceId") ?? undefined;
        const mcps = await runtime.listSanitizedMcpServers(spaceId);
        return sendJson(res, 200, { mcps });
      }
      const mcpMatch = pathname.match(/^\/v1\/mcps\/([^/]+)$/);
      if (mcpMatch) {
        const mcpId = decodeURIComponent(mcpMatch[1]);
        if (method === "PUT") {
          const { data } = await readJsonBody<Omit<McpServerConfig, "id">>(req);
          if (!data.transport) {
            return sendError(res, 400, "INVALID_INPUT", "transport is required.");
          }
          await runtime.upsertMcpServer({ ...data, id: mcpId });
          return sendJson(res, 200, { id: mcpId, saved: true });
        }
        if (method === "DELETE") {
          const deleted = await runtime.mcps.remove(mcpId);
          return sendJson(res, deleted ? 200 : 404, { deleted });
        }
      }
      const mcpHealthMatch = pathname.match(/^\/v1\/mcps\/([^/]+)\/health$/);
      if (method === "POST" && mcpHealthMatch) {
        const mcpId = decodeURIComponent(mcpHealthMatch[1]);
        const health = await runtime.probeMcpServer(mcpId);
        return sendJson(res, health.ok ? 200 : 502, health);
      }

      return sendError(res, 404, "NOT_FOUND", `Route ${method} ${pathname} not found.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = message.startsWith("CHANNEL_ALREADY_BOUND")
        ? 409
        : message.includes("not found")
        ? 404
        : 400;
      const code = message.startsWith("CHANNEL_ALREADY_BOUND")
        ? "CHANNEL_ALREADY_BOUND"
        : "REQUEST_ERROR";
      return sendError(res, status, code, message.replace(/^CHANNEL_ALREADY_BOUND:\s*/, ""));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const displayHost = addr.address === "0.0.0.0" || addr.address === "::" ? "127.0.0.1" : addr.address;

  return {
    server,
    url: `http://${displayHost}:${addr.port}`,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
  };
}
