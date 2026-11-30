import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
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

const SA_TOKEN_PATH = "/var/run/secrets/kubernetes.io/serviceaccount/token";

function runKubectl(
  args: string[],
  opts?: { stdin?: Buffer; timeoutMs?: number },
): Promise<{ exitCode: number; stdout: Buffer; stderr: Buffer; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn("kubectl", args, { stdio: ["pipe", "pipe", "pipe"] });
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
 * Native Kubernetes Sandbox Provider (Rakazo-inspired hardening):
 * - Creates isolated sandbox Pods in a dedicated namespace (K8S_NAMESPACE)
 * - Disables automountServiceAccountToken so scripts cannot call the K8s API
 * - Drops ALL Linux capabilities, disables privilege escalation, applies RuntimeDefault seccomp
 * - Sets CPU/Memory limits and activeDeadlineSeconds as a hard zombie-pod backstop
 */
export class KubernetesSandboxProvider implements SandboxProvider {
  readonly kind = "kubernetes" as const;
  private readonly instances = new Map<string, SandboxInstanceInfo>();

  constructor(private readonly cfg: RuntimeConfig["sandbox"]) {}

  private resolveApiServer(): string {
    if (this.cfg.k8sApiServer) {
      return this.cfg.k8sApiServer.replace(/\/+$/, "");
    }
    const host = process.env.KUBERNETES_SERVICE_HOST;
    const port = process.env.KUBERNETES_SERVICE_PORT || "443";
    if (host) return `https://${host}:${port}`;
    return "";
  }

  private resolveToken(): string {
    if (this.cfg.k8sToken) return this.cfg.k8sToken;
    if (existsSync(SA_TOKEN_PATH)) {
      return readFileSync(SA_TOKEN_PATH, "utf-8").trim();
    }
    return "";
  }

  private async k8sApiRequest(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Response> {
    const server = this.resolveApiServer();
    const token = this.resolveToken();
    if (!server || !token) {
      throw new Error(
        "Kubernetes API server or ServiceAccount token not configured (set K8S_API_SERVER & K8S_TOKEN or run in-cluster).",
      );
    }
    return fetch(`${server}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  }

  private buildPodManifest(podName: string, sessionId: string, image: string) {
    const deadlineSeconds = Math.max(
      300,
      Math.ceil((this.cfg.idleMs || 600_000) / 1000) * 3,
    );
    return {
      apiVersion: "v1",
      kind: "Pod",
      metadata: {
        name: podName,
        namespace: this.cfg.k8sNamespace,
        labels: {
          "managed-by": "agent-runtime",
          "agent-runtime/session": sanitizeContainerName("s", sessionId),
        },
      },
      spec: {
        restartPolicy: "Never",
        automountServiceAccountToken: false,
        activeDeadlineSeconds: deadlineSeconds,
        securityContext: {
          seccompProfile: { type: "RuntimeDefault" },
        },
        containers: [
          {
            name: "sandbox",
            image,
            workingDir: "/workspace",
            command: [
              "sh",
              "-c",
              "mkdir -p /workspace/skills /workspace/output && sleep infinity",
            ],
            securityContext: {
              allowPrivilegeEscalation: false,
              capabilities: { drop: ["ALL"] },
            },
            resources: {
              limits: {
                cpu: this.cfg.cpuLimit,
                memory: this.cfg.memoryLimit,
              },
              requests: {
                cpu: "100m",
                memory: "256Mi",
              },
            },
            volumeMounts: [{ name: "workspace", mountPath: "/workspace" }],
          },
        ],
        volumes: [{ name: "workspace", emptyDir: {} }],
      },
    };
  }

  private async waitForPodRunning(podName: string, timeoutMs = 45_000): Promise<void> {
    const ns = encodeURIComponent(this.cfg.k8sNamespace);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const res = await this.k8sApiRequest(
        "GET",
        `/api/v1/namespaces/${ns}/pods/${encodeURIComponent(podName)}`,
      );
      if (res.ok) {
        const pod = (await res.json()) as { status?: { phase?: string } };
        if (pod.status?.phase === "Running") return;
        if (pod.status?.phase === "Failed" || pod.status?.phase === "Succeeded") {
          throw new Error(`Sandbox Pod ${podName} terminated prematurely (${pod.status.phase}).`);
        }
      }
      await new Promise((r) => setTimeout(r, 600));
    }
    throw new Error(`Timed out waiting for Kubernetes sandbox Pod ${podName} to become Running.`);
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
    const podName = sanitizeContainerName("ar-sbx", sessionId);
    const ns = encodeURIComponent(this.cfg.k8sNamespace);

    const check = await this.k8sApiRequest(
      "GET",
      `/api/v1/namespaces/${ns}/pods/${encodeURIComponent(podName)}`,
    );
    if (!check.ok) {
      const manifest = this.buildPodManifest(podName, sessionId, image);
      const createRes = await this.k8sApiRequest(
        "POST",
        `/api/v1/namespaces/${ns}/pods`,
        manifest,
      );
      if (!createRes.ok && createRes.status !== 409) {
        throw new Error(
          `Failed to create Kubernetes sandbox Pod ${podName} (${createRes.status}): ${await createRes.text()}`,
        );
      }
    }

    await this.waitForPodRunning(podName);

    const info: SandboxInstanceInfo = {
      sessionId,
      provider: "kubernetes",
      containerId: podName,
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
    const envPrefix = Object.entries(opts?.env ?? {})
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(" ");
    const fullCmd = `cd "${cwd}" && ${envPrefix ? `${envPrefix} ` : ""}${command}`;

    const res = await runKubectl(
      [
        "exec",
        "-n",
        this.cfg.k8sNamespace,
        info.containerId,
        "-c",
        "sandbox",
        "--",
        "sh",
        "-lc",
        fullCmd,
      ],
      { timeoutMs: opts?.timeoutMs ?? 60_000 },
    );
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
    const res = await runKubectl([
      "exec",
      "-n",
      this.cfg.k8sNamespace,
      info.containerId,
      "-c",
      "sandbox",
      "--",
      "cat",
      safePath,
    ]);
    if (res.exitCode !== 0) {
      throw new Error(
        `Failed to read K8s sandbox file ${safePath}: ${res.stderr.toString("utf-8")}`,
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
    const dir = safePath.slice(0, safePath.lastIndexOf("/")) || "/workspace";
    const res = await runKubectl(
      [
        "exec",
        "-i",
        "-n",
        this.cfg.k8sNamespace,
        info.containerId,
        "-c",
        "sandbox",
        "--",
        "sh",
        "-c",
        `mkdir -p "${dir}" && cat > "${safePath}"`,
      ],
      { stdin: content },
    );
    if (res.exitCode !== 0) {
      throw new Error(
        `Failed to write K8s sandbox file ${safePath}: ${res.stderr.toString("utf-8")}`,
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
    const res = await runKubectl([
      "exec",
      "-n",
      this.cfg.k8sNamespace,
      info.containerId,
      "-c",
      "sandbox",
      "--",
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
    await runKubectl(
      [
        "exec",
        "-i",
        "-n",
        this.cfg.k8sNamespace,
        info.containerId,
        "-c",
        "sandbox",
        "--",
        "tar",
        "-xzf",
        "-",
        "-C",
        "/workspace",
      ],
      { stdin: archive },
    );
  }

  async destroySandbox(sessionId: string): Promise<void> {
    const info = this.instances.get(sessionId);
    this.instances.delete(sessionId);
    const podName =
      info?.containerId ?? sanitizeContainerName("ar-sbx", sessionId);
    const ns = encodeURIComponent(this.cfg.k8sNamespace);
    await this.k8sApiRequest(
      "DELETE",
      `/api/v1/namespaces/${ns}/pods/${encodeURIComponent(podName)}`,
    ).catch(() => {});
  }

  async listSandboxes(): Promise<SandboxInstanceInfo[]> {
    return [...this.instances.values()];
  }
}
