import { spawn } from "node:child_process";
import type { RuntimeConfig } from "../config.ts";
import type {
  SandboxConfig,
  SandboxExecResult,
  SandboxInstanceInfo,
} from "../types.ts";
import {
  assertWorkspacePath,
  sanitizeContainerName,
  type SandboxFileEntry,
  type SandboxProvider,
} from "./sandbox-provider.ts";

function runProcess(
  command: string,
  args: string[],
  opts?: { stdin?: Buffer; timeoutMs?: number },
): Promise<{ exitCode: number; stdout: Buffer; stderr: Buffer; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const outChunks: Buffer[] = [];
    const errChunks: Buffer[] = [];
    let timedOut = false;

    const timer = opts?.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          child.kill("SIGKILL");
        }, opts.timeoutMs)
      : undefined;

    child.stdout.on("data", (chunk: Buffer) => outChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => errChunks.push(chunk));
    child.on("error", (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      resolve({
        exitCode: code ?? (timedOut ? 124 : 1),
        stdout: Buffer.concat(outChunks),
        stderr: Buffer.concat(errChunks),
        timedOut,
      });
    });

    if (opts?.stdin) {
      child.stdin.write(opts.stdin);
    }
    child.stdin.end();
  });
}

/**
 * Docker Sandbox Provider with Rakazo-inspired hardening:
 * - Drops all Linux capabilities (--cap-drop=ALL)
 * - Enforces no-new-privileges, CPU, memory, and PID limits
 * - Defaults to network=none (air-gapped script execution)
 * - Optionally proxies through SANDBOX_SUPERVISOR_URL so the main API container
 *   never needs direct access to the host Docker socket.
 */
export class DockerSandboxProvider implements SandboxProvider {
  readonly kind = "docker" as const;
  private readonly instances = new Map<string, SandboxInstanceInfo>();

  constructor(private readonly cfg: RuntimeConfig["sandbox"]) {}

  private get supervisorUrl(): string {
    return this.cfg.supervisorUrl.replace(/\/+$/, "");
  }

  private async callSupervisor<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (this.cfg.supervisorToken) {
      headers["authorization"] = `Bearer ${this.cfg.supervisorToken}`;
    }
    const res = await fetch(`${this.supervisorUrl}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      throw new Error(
        `Sandbox supervisor ${method} ${path} failed (${res.status}): ${await res.text()}`,
      );
    }
    return (await res.json()) as T;
  }

  async ensureSandbox(
    sessionId: string,
    override?: SandboxConfig,
  ): Promise<SandboxInstanceInfo> {
    const now = new Date().toISOString();
    const existing = this.instances.get(sessionId);
    if (existing) {
      existing.lastActiveAt = now;
      return existing;
    }

    const image = override?.image || this.cfg.image;
    const network = override?.network || this.cfg.network;

    if (this.supervisorUrl) {
      const info = await this.callSupervisor<SandboxInstanceInfo>(
        "POST",
        "/sandboxes",
        {
          sessionId,
          image,
          network,
          cpuLimit: this.cfg.cpuLimit,
          memoryLimit: this.cfg.memoryLimit,
          pidsLimit: this.cfg.pidsLimit,
        },
      );
      this.instances.set(sessionId, info);
      return info;
    }

    const containerName = sanitizeContainerName("ar-sbx", sessionId);

    // Reuse if container already exists and is running
    const inspect = await runProcess("docker", [
      "inspect",
      "-f",
      "{{.State.Running}}",
      containerName,
    ]).catch(() => ({ exitCode: 1, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), timedOut: false }));

    if (inspect.exitCode === 0 && inspect.stdout.toString("utf-8").trim() === "true") {
      const info: SandboxInstanceInfo = {
        sessionId,
        provider: "docker",
        containerId: containerName,
        image,
        createdAt: now,
        lastActiveAt: now,
        syncedSkills: {},
      };
      this.instances.set(sessionId, info);
      return info;
    }

    // Remove stale stopped container with same name if any
    await runProcess("docker", ["rm", "-f", containerName]).catch(() => {});

    const createRes = await runProcess("docker", [
      "run",
      "-d",
      "--name",
      containerName,
      "--label",
      "managed-by=agent-runtime",
      "--label",
      `session-id=${sessionId}`,
      "--cap-drop=ALL",
      "--security-opt=no-new-privileges:true",
      `--cpus=${this.cfg.cpuLimit}`,
      `--memory=${this.cfg.memoryLimit}`,
      `--pids-limit=${this.cfg.pidsLimit}`,
      `--network=${network}`,
      "-w",
      "/workspace",
      image,
      "sh",
      "-c",
      "mkdir -p /workspace/skills /workspace/output && sleep infinity",
    ]);

    if (createRes.exitCode !== 0) {
      throw new Error(
        `Failed to start Docker sandbox container: ${createRes.stderr.toString("utf-8")}`,
      );
    }

    const info: SandboxInstanceInfo = {
      sessionId,
      provider: "docker",
      containerId: containerName,
      image,
      createdAt: now,
      lastActiveAt: now,
      syncedSkills: {},
    };
    this.instances.set(sessionId, info);
    return info;
  }

  async exec(
    sessionId: string,
    command: string,
    opts?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> },
  ): Promise<SandboxExecResult> {
    const info = await this.ensureSandbox(sessionId);
    const cwd = opts?.cwd ? assertWorkspacePath(opts.cwd) : "/workspace";

    if (this.supervisorUrl) {
      return this.callSupervisor<SandboxExecResult>(
        "POST",
        `/sandboxes/${encodeURIComponent(sessionId)}/exec`,
        { command, cwd, timeoutMs: opts?.timeoutMs ?? 60_000, env: opts?.env },
      );
    }

    const args = ["exec", "-w", cwd];
    for (const [k, v] of Object.entries(opts?.env ?? {})) {
      args.push("-e", `${k}=${v}`);
    }
    args.push(info.containerId, "sh", "-lc", command);

    const res = await runProcess("docker", args, {
      timeoutMs: opts?.timeoutMs ?? 60_000,
    });
    info.lastActiveAt = new Date().toISOString();
    return {
      exitCode: res.exitCode,
      stdout: res.stdout.toString("utf-8"),
      stderr: res.stderr.toString("utf-8"),
      timedOut: res.timedOut,
    };
  }

  async readFile(sessionId: string, workspacePath: string): Promise<Buffer> {
    const safePath = assertWorkspacePath(workspacePath);
    const info = await this.ensureSandbox(sessionId);

    if (this.supervisorUrl) {
      const res = await this.callSupervisor<{ contentBase64: string }>(
        "POST",
        `/sandboxes/${encodeURIComponent(sessionId)}/read`,
        { path: safePath },
      );
      return Buffer.from(res.contentBase64, "base64");
    }

    const res = await runProcess("docker", ["exec", info.containerId, "cat", safePath]);
    if (res.exitCode !== 0) {
      throw new Error(
        `Failed to read sandbox file ${safePath}: ${res.stderr.toString("utf-8")}`,
      );
    }
    info.lastActiveAt = new Date().toISOString();
    return res.stdout;
  }

  async writeFile(
    sessionId: string,
    workspacePath: string,
    content: Buffer,
  ): Promise<void> {
    const safePath = assertWorkspacePath(workspacePath);
    const info = await this.ensureSandbox(sessionId);

    if (this.supervisorUrl) {
      await this.callSupervisor(
        "POST",
        `/sandboxes/${encodeURIComponent(sessionId)}/write`,
        { path: safePath, contentBase64: content.toString("base64") },
      );
      return;
    }

    const dir = safePath.slice(0, safePath.lastIndexOf("/")) || "/workspace";
    const res = await runProcess(
      "docker",
      [
        "exec",
        "-i",
        info.containerId,
        "sh",
        "-c",
        `mkdir -p "${dir}" && cat > "${safePath}"`,
      ],
      { stdin: content },
    );
    if (res.exitCode !== 0) {
      throw new Error(
        `Failed to write sandbox file ${safePath}: ${res.stderr.toString("utf-8")}`,
      );
    }
    info.lastActiveAt = new Date().toISOString();
  }

  async syncFiles(sessionId: string, files: SandboxFileEntry[]): Promise<void> {
    for (const file of files) {
      await this.writeFile(sessionId, file.path, file.content);
    }
  }

  async listOutputFiles(sessionId: string): Promise<string[]> {
    const res = await this.exec(
      sessionId,
      "if [ -d /workspace/output ]; then find /workspace/output -type f; fi",
    );
    if (res.exitCode !== 0) return [];
    return res.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  }

  async exportWorkspaceArchive(sessionId: string): Promise<Buffer | undefined> {
    const info = this.instances.get(sessionId);
    if (!info) return undefined;
    if (this.supervisorUrl) {
      const res = await this.callSupervisor<{ archiveBase64?: string }>(
        "POST",
        `/sandboxes/${encodeURIComponent(sessionId)}/export`,
      );
      return res.archiveBase64
        ? Buffer.from(res.archiveBase64, "base64")
        : undefined;
    }
    const res = await runProcess("docker", [
      "exec",
      info.containerId,
      "tar",
      "-czf",
      "-",
      "-C",
      "/workspace",
      ".",
    ]);
    return res.exitCode === 0 ? res.stdout : undefined;
  }

  async importWorkspaceArchive(
    sessionId: string,
    archive: Buffer,
  ): Promise<void> {
    const info = await this.ensureSandbox(sessionId);
    if (this.supervisorUrl) {
      await this.callSupervisor(
        "POST",
        `/sandboxes/${encodeURIComponent(sessionId)}/import`,
        { archiveBase64: archive.toString("base64") },
      );
      return;
    }
    await runProcess(
      "docker",
      ["exec", "-i", info.containerId, "tar", "-xzf", "-", "-C", "/workspace"],
      { stdin: archive },
    );
  }

  async destroySandbox(sessionId: string): Promise<void> {
    const info = this.instances.get(sessionId);
    this.instances.delete(sessionId);
    if (this.supervisorUrl) {
      await this.callSupervisor(
        "DELETE",
        `/sandboxes/${encodeURIComponent(sessionId)}`,
      ).catch(() => {});
      return;
    }
    const containerName =
      info?.containerId ?? sanitizeContainerName("ar-sbx", sessionId);
    await runProcess("docker", ["rm", "-f", containerName]).catch(() => {});
  }

  async listSandboxes(): Promise<SandboxInstanceInfo[]> {
    return [...this.instances.values()];
  }
}
