import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import type { ArtifactStore } from "../artifacts/artifact-store.ts";
import type { RuntimeConfig } from "../config.ts";
import type { StateStore } from "../store/store.ts";
import type {
  ArtifactRecord,
  SandboxConfig,
  SandboxInstanceInfo,
  SkillDocument,
} from "../types.ts";
import { DockerSandboxProvider } from "./docker-sandbox.ts";
import { KubernetesSandboxProvider } from "./k8s-sandbox.ts";
import type { SandboxFileEntry, SandboxProvider } from "./sandbox-provider.ts";

const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024; // 50 MB

function guessMimeType(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv; charset=utf-8";
  if (lower.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (lower.endsWith(".txt") || lower.endsWith(".log")) return "text/plain; charset=utf-8";
  if (lower.endsWith(".html")) return "text/html; charset=utf-8";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (lower.endsWith(".pptx")) {
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  }
  if (lower.endsWith(".docx")) {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  return "application/octet-stream";
}

export class SandboxManager {
  readonly provider: SandboxProvider | undefined;
  private idleTimer: NodeJS.Timeout | undefined;
  private readonly restoredSessions = new Set<string>();

  constructor(
    private readonly config: RuntimeConfig["sandbox"],
    private readonly store: StateStore,
    private readonly artifacts: ArtifactStore,
  ) {
    if (config.provider === "docker") {
      this.provider = new DockerSandboxProvider(config);
    } else if (config.provider === "kubernetes") {
      this.provider = new KubernetesSandboxProvider(config);
    }
  }

  get enabled(): boolean {
    return Boolean(this.provider);
  }

  start(): void {
    if (!this.provider || this.config.idleMs <= 0 || this.idleTimer) return;
    this.idleTimer = setInterval(() => {
      void this.reapIdleSandboxes().catch(() => {});
    }, Math.max(15_000, Math.floor(this.config.idleMs / 3)));
    this.idleTimer.unref?.();
  }

  async close(): Promise<void> {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  /**
   * Ensures a session sandbox is running, restores any persisted workspace snapshot
   * from ArtifactStore, and syncs selected Skill packages by sha256.
   */
  async prepareForRun(
    sessionId: string,
    skills: SkillDocument[],
    override?: SandboxConfig,
  ): Promise<SandboxInstanceInfo> {
    if (!this.provider) {
      throw new Error(
        "Sandbox requested but SANDBOX_PROVIDER is set to 'none'. Set SANDBOX_PROVIDER=docker or kubernetes.",
      );
    }
    const info = await this.provider.ensureSandbox(sessionId, override);

    // Restore cross-pod workspace snapshot if this pod hasn't restored it yet
    if (!this.restoredSessions.has(sessionId)) {
      const snapshotKey = `workspaces/${sessionId}/workspace.tar.gz`;
      const snapshot = await this.artifacts.get(snapshotKey);
      if (snapshot) {
        await this.provider.importWorkspaceArchive(sessionId, snapshot);
      }
      this.restoredSessions.add(sessionId);
    }

    // Sync selected multi-file skill packages into /workspace/skills/<name>/
    for (const skill of skills) {
      if (!skill.packageKey || !skill.packageSha256) continue;
      if (info.syncedSkills[skill.name] === skill.packageSha256) continue;
      const rawPkg = await this.artifacts.get(skill.packageKey);
      if (!rawPkg) continue;

      const parsed = JSON.parse(rawPkg.toString("utf-8")) as {
        files: Array<{ path: string; contentBase64: string }>;
      };
      const entries: SandboxFileEntry[] = parsed.files.map((file) => ({
        path: posix.join("/workspace/skills", skill.name, file.path),
        content: Buffer.from(file.contentBase64, "base64"),
      }));
      await this.provider.syncFiles(sessionId, entries);
      info.syncedSkills[skill.name] = skill.packageSha256;
    }

    return info;
  }

  /**
   * Exports a single file from the sandbox into ArtifactStore and records metadata in StateStore.
   */
  async exportArtifact(
    sessionId: string,
    runId: string,
    sandboxPath: string,
  ): Promise<ArtifactRecord> {
    if (!this.provider) {
      throw new Error("Sandbox provider is not enabled.");
    }
    const data = await this.provider.readFile(sessionId, sandboxPath);
    if (data.length > MAX_ARTIFACT_BYTES) {
      throw new Error(
        `Artifact "${sandboxPath}" exceeds 50MB limit (${data.length} bytes).`,
      );
    }

    const filename = posix.basename(sandboxPath) || "artifact.bin";
    const mimeType = guessMimeType(filename);
    const sha256 = createHash("sha256").update(data).digest("hex");
    const artifactId = `art_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const storageKey = `artifacts/${sessionId}/${runId}/${artifactId}-${filename}`;

    await this.artifacts.put(storageKey, data, mimeType);
    const record: ArtifactRecord = {
      id: artifactId,
      runId,
      sessionId,
      filename,
      mimeType,
      sizeBytes: data.length,
      sha256,
      storageKey,
      createdAt: new Date().toISOString(),
    };
    await this.store.saveArtifactRecord(record);
    return record;
  }

  /**
   * Automatically collects all files placed in /workspace/output/ at the end of a run
   * and persists the workspace tar snapshot for cross-pod continuity.
   */
  async finalizeRun(
    sessionId: string,
    runId: string,
    existingArtifactSha256s: Set<string>,
  ): Promise<ArtifactRecord[]> {
    if (!this.provider) return [];
    const collected: ArtifactRecord[] = [];
    const outputFiles = await this.provider.listOutputFiles(sessionId);
    for (const filePath of outputFiles) {
      try {
        const data = await this.provider.readFile(sessionId, filePath);
        if (data.length === 0 || data.length > MAX_ARTIFACT_BYTES) continue;
        const sha256 = createHash("sha256").update(data).digest("hex");
        if (existingArtifactSha256s.has(sha256)) continue;
        const record = await this.exportArtifact(sessionId, runId, filePath);
        existingArtifactSha256s.add(sha256);
        collected.push(record);
      } catch {
        // Best-effort collection
      }
    }

    // Snapshot /workspace to ArtifactStore so another K8s pod can restore it later
    await this.snapshotWorkspace(sessionId).catch(() => {});
    return collected;
  }

  async snapshotWorkspace(sessionId: string): Promise<void> {
    if (!this.provider) return;
    const archive = await this.provider.exportWorkspaceArchive(sessionId);
    if (!archive || archive.length === 0) return;
    await this.artifacts.put(
      `workspaces/${sessionId}/workspace.tar.gz`,
      archive,
      "application/gzip",
    );
  }

  async destroySandbox(sessionId: string): Promise<void> {
    if (!this.provider) return;
    await this.snapshotWorkspace(sessionId).catch(() => {});
    await this.provider.destroySandbox(sessionId);
    this.restoredSessions.delete(sessionId);
  }

  async listSandboxes(): Promise<SandboxInstanceInfo[]> {
    return this.provider ? this.provider.listSandboxes() : [];
  }

  async reapIdleSandboxes(): Promise<void> {
    if (!this.provider || this.config.idleMs <= 0) return;
    const now = Date.now();
    const list = await this.provider.listSandboxes();
    for (const item of list) {
      if (now - Date.parse(item.lastActiveAt) >= this.config.idleMs) {
        await this.destroySandbox(item.sessionId).catch(() => {});
      }
    }
  }
}
