import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import type { AgentRuntime } from "../runtime/runtime.ts";
import type {
  ApproveRunInput,
  CallerContext,
  CreateSessionInput,
  InstallSkillPackageInput,
  McpServerConfig,
  ResumeRunInput,
  RunMode,
  StartRunInput,
  TriggerConfig,
  UpdateModelSettingsInput,
  UpsertSkillInput,
} from "../types.ts";
import { ADMIN_UI_HTML } from "./admin-ui.ts";
import { verifyApiKey, verifyWebhookSignature } from "./auth.ts";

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

      // All other /v1/* endpoints require API key (when configured)
      if (!verifyApiKey(req, runtime.config.apiKey)) {
        return sendError(res, 401, "UNAUTHORIZED", "Invalid or missing Bearer API key.");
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
        const sessions = await runtime.listSessions({ includeArchived, limit });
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
        const limit = Number(url.searchParams.get("limit") ?? "100");
        const runs = await runtime.listRuns({ sessionId, limit });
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
          const settings = await runtime.getSanitizedModelSettings();
          return sendJson(res, 200, settings);
        }
        if (method === "PUT") {
          const { data } = await readJsonBody<UpdateModelSettingsInput>(req);
          const updated = await runtime.updateModelSettings(data);
          return sendJson(res, 200, updated);
        }
      }

      // ===== Skills =====
      if (method === "GET" && pathname === "/v1/skills") {
        const includeDisabled = url.searchParams.get("includeDisabled") === "true";
        return sendJson(res, 200, {
          skills: runtime.skills.list({ includeDisabled }),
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
      if (method === "GET" && pathname === "/v1/mcps") {
        const mcps = await runtime.listSanitizedMcpServers();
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
      const status = message.includes("not found") ? 404 : 400;
      return sendError(res, status, "REQUEST_ERROR", message);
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
