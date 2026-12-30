import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { SandboxManager } from "../sandbox/sandbox-manager.ts";
import { assertWorkspacePath } from "../sandbox/sandbox-provider.ts";
import type { ArtifactRecord, BuiltinToolName } from "../types.ts";

export interface SandboxToolsContext {
  sessionId: string;
  runId: string;
  sandboxManager: SandboxManager;
  enabledTools: BuiltinToolName[];
  env?: Record<string, string>;
  onArtifactExported?: (artifact: ArtifactRecord) => void;
}

function redactSecrets(text: string, env?: Record<string, string>): string {
  if (!text || !env) return text;
  let out = text;
  for (const val of Object.values(env)) {
    if (val && val.length >= 6 && out.includes(val)) {
      out = out.split(val).join("***REDACTED***");
    }
  }
  return out;
}

export function createSandboxTools(ctx: SandboxToolsContext): AgentTool<any>[] {
  if (!ctx.sandboxManager.provider) return [];
  const provider = ctx.sandboxManager.provider;
  const enabled = new Set<BuiltinToolName>(ctx.enabledTools);
  const tools: AgentTool<any>[] = [];

  if (enabled.has("sandbox_exec")) {
    tools.push({
      name: "sandbox_exec",
      label: "Sandbox Exec",
      description:
        "Execute a shell command or skill script inside the isolated session sandbox (/workspace). Installed skill files are synced under /workspace/skills/<skillName>/. Place output deliverables in /workspace/output/.",
      parameters: Type.Object({
        command: Type.String({
          description: "Shell command to run inside /workspace",
        }),
        cwd: Type.Optional(
          Type.String({ description: "Working directory inside /workspace" }),
        ),
        timeoutMs: Type.Optional(Type.Number()),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as {
          command: string;
          cwd?: string;
          timeoutMs?: number;
        };
        const result = await provider.exec(ctx.sessionId, params.command, {
          cwd: params.cwd,
          timeoutMs: Math.min(params.timeoutMs ?? 60_000, 300_000),
          env: ctx.env,
        });
        const safeResult = {
          ...result,
          stdout: redactSecrets(result.stdout, ctx.env),
          stderr: redactSecrets(result.stderr, ctx.env),
        };
        return {
          content: [{ type: "text", text: JSON.stringify(safeResult) }],
          details: { exitCode: result.exitCode, timedOut: result.timedOut },
        };
      },
    });
  }

  if (enabled.has("sandbox_read_file")) {
    tools.push({
      name: "sandbox_read_file",
      label: "Sandbox Read File",
      description: "Read a UTF-8 text file inside the sandbox /workspace directory.",
      parameters: Type.Object({
        path: Type.String({ description: "Path inside /workspace" }),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { path: string };
        const safePath = assertWorkspacePath(params.path);
        const buf = await provider.readFile(ctx.sessionId, safePath);
        return {
          content: [{ type: "text", text: buf.toString("utf-8") }],
          details: { path: safePath, sizeBytes: buf.length },
        };
      },
    });
  }

  if (enabled.has("sandbox_write_file")) {
    tools.push({
      name: "sandbox_write_file",
      label: "Sandbox Write File",
      description: "Write a UTF-8 text file inside the sandbox /workspace directory.",
      parameters: Type.Object({
        path: Type.String({ description: "Path inside /workspace" }),
        content: Type.String({ description: "File content to write" }),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { path: string; content: string };
        const safePath = assertWorkspacePath(params.path);
        const buf = Buffer.from(params.content, "utf-8");
        await provider.writeFile(ctx.sessionId, safePath, buf);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ ok: true, path: safePath, sizeBytes: buf.length }),
            },
          ],
          details: { path: safePath, sizeBytes: buf.length },
        };
      },
    });
  }

  if (enabled.has("sandbox_export_artifact")) {
    tools.push({
      name: "sandbox_export_artifact",
      label: "Sandbox Export Artifact",
      description:
        "Export a generated file from /workspace into the shared ArtifactStore so external callers can download it via /v1/artifacts/:artifactId.",
      parameters: Type.Object({
        path: Type.String({ description: "File path inside /workspace to export" }),
      }),
      async execute(_toolCallId, rawParams) {
        const params = rawParams as { path: string };
        const safePath = assertWorkspacePath(params.path);
        const record = await ctx.sandboxManager.exportArtifact(
          ctx.sessionId,
          ctx.runId,
          safePath,
        );
        ctx.onArtifactExported?.(record);
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                artifactId: record.id,
                filename: record.filename,
                mimeType: record.mimeType,
                sizeBytes: record.sizeBytes,
                downloadPath: `/v1/artifacts/${record.id}`,
              }),
            },
          ],
          details: record,
        };
      },
    });
  }

  return tools;
}
