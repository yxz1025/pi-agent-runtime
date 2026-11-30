import type {
  ArtifactRecord,
  ClusterSignal,
  McpServerConfig,
  ModelSettings,
  RunRecord,
  RuntimeEvent,
  SessionRecord,
  SkillDocument,
  TriggerConfig,
} from "../types.ts";
import { SecretCipher } from "../infra/crypto.ts";
import {
  decryptMcpServer,
  decryptModelSettings,
  encryptMcpServer,
  encryptModelSettings,
  type ClusterSignalListener,
  type StateStore,
} from "./store.ts";

function clone<T>(value: T): T {
  return structuredClone(value);
}

export class MemoryStateStore implements StateStore {
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly sessionLocks = new Map<
    string,
    { ownerId: string; expiresAt: number }
  >();
  private readonly transcripts = new Map<string, unknown[]>();
  private readonly runs = new Map<string, RunRecord>();
  private readonly runEvents = new Map<string, RuntimeEvent[]>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly triggers = new Map<string, TriggerConfig>();
  private readonly cronSlots = new Set<string>();
  private readonly skills = new Map<string, SkillDocument>();
  private readonly mcpServers = new Map<string, McpServerConfig>();
  private readonly signalListeners = new Set<ClusterSignalListener>();
  private readonly artifacts = new Map<string, ArtifactRecord>();
  private modelSettings: ModelSettings | undefined;

  constructor(private readonly cipher = new SecretCipher()) {}

  async init(): Promise<void> {}
  async close(): Promise<void> {}

  async getSession(sessionId: string): Promise<SessionRecord | undefined> {
    const record = this.sessions.get(sessionId);
    return record ? clone(record) : undefined;
  }

  async saveSession(session: SessionRecord): Promise<void> {
    this.sessions.set(session.id, clone(session));
  }

  async listSessions(opts?: {
    includeArchived?: boolean;
    limit?: number;
  }): Promise<SessionRecord[]> {
    const items = [...this.sessions.values()]
      .filter((item) => opts?.includeArchived || !item.archived)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return items.slice(0, opts?.limit ?? 100).map(clone);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    this.transcripts.delete(sessionId);
    this.sessionLocks.delete(sessionId);
    return this.sessions.delete(sessionId);
  }

  async acquireSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const now = Date.now();
    const existing = this.sessionLocks.get(sessionId);
    if (existing && existing.expiresAt > now && existing.ownerId !== ownerId) {
      return false;
    }
    this.sessionLocks.set(sessionId, { ownerId, expiresAt: now + ttlMs });
    return true;
  }

  async renewSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const existing = this.sessionLocks.get(sessionId);
    if (!existing || existing.ownerId !== ownerId) return false;
    existing.expiresAt = Date.now() + ttlMs;
    return true;
  }

  async releaseSessionLock(sessionId: string, ownerId: string): Promise<void> {
    const existing = this.sessionLocks.get(sessionId);
    if (existing && existing.ownerId === ownerId) {
      this.sessionLocks.delete(sessionId);
    }
  }

  async getSessionTranscript(sessionId: string): Promise<unknown[] | undefined> {
    const entries = this.transcripts.get(sessionId);
    return entries ? clone(entries) : undefined;
  }

  async saveSessionTranscript(sessionId: string, entries: unknown[]): Promise<void> {
    this.transcripts.set(sessionId, clone(entries));
  }

  async deleteSessionTranscript(sessionId: string): Promise<void> {
    this.transcripts.delete(sessionId);
  }

  async getRun(runId: string): Promise<RunRecord | undefined> {
    const record = this.runs.get(runId);
    return record ? clone(record) : undefined;
  }

  async getRunByIdempotencyKey(key: string): Promise<RunRecord | undefined> {
    const runId = this.idempotencyIndex.get(key);
    return runId ? this.getRun(runId) : undefined;
  }

  async saveRun(run: RunRecord): Promise<void> {
    this.runs.set(run.id, clone(run));
    if (run.idempotencyKey) {
      this.idempotencyIndex.set(run.idempotencyKey, run.id);
    }
  }

  async listRuns(opts?: { sessionId?: string; limit?: number }): Promise<RunRecord[]> {
    const items = [...this.runs.values()]
      .filter((item) => !opts?.sessionId || item.sessionId === opts.sessionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return items.slice(0, opts?.limit ?? 100).map(clone);
  }

  async claimRun(runId: string, workerId: string, leaseMs: number): Promise<boolean> {
    const run = this.runs.get(runId);
    if (!run) return false;
    const now = Date.now();
    if (
      run.status === "running" &&
      run.workerId &&
      run.workerId !== workerId &&
      run.leaseExpiresAt &&
      Date.parse(run.leaseExpiresAt) > now
    ) {
      return false;
    }
    run.workerId = workerId;
    run.leaseExpiresAt = new Date(now + leaseMs).toISOString();
    run.updatedAt = new Date(now).toISOString();
    return true;
  }

  async renewRunLease(runId: string, workerId: string, leaseMs: number): Promise<void> {
    const run = this.runs.get(runId);
    if (run && run.workerId === workerId) {
      run.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
      run.updatedAt = new Date().toISOString();
    }
  }

  async reclaimExpiredRuns(nowIso: string): Promise<RunRecord[]> {
    const nowMs = Date.parse(nowIso);
    const reclaimed: RunRecord[] = [];
    for (const run of this.runs.values()) {
      if (
        (run.status === "running" || run.status === "compacting") &&
        run.leaseExpiresAt &&
        Date.parse(run.leaseExpiresAt) <= nowMs
      ) {
        run.status = "failed";
        run.error = {
          code: "WORKER_LEASE_EXPIRED",
          message: `Worker "${run.workerId ?? "unknown"}" lease expired; run reclaimed.`,
        };
        run.completedAt = nowIso;
        run.updatedAt = nowIso;
        reclaimed.push(clone(run));
      }
    }
    return reclaimed;
  }

  async appendRunEvent(event: RuntimeEvent): Promise<void> {
    const bucket = this.runEvents.get(event.runId) ?? [];
    bucket.push(clone(event));
    if (bucket.length > 1000) bucket.splice(0, bucket.length - 1000);
    this.runEvents.set(event.runId, bucket);
  }

  async listRunEvents(runId: string, limit = 500): Promise<RuntimeEvent[]> {
    const bucket = this.runEvents.get(runId) ?? [];
    return bucket.slice(-limit).map(clone);
  }

  async publishSignal(signal: ClusterSignal): Promise<void> {
    for (const listener of this.signalListeners) {
      try {
        listener(signal);
      } catch {
        // Ignore listener errors
      }
    }
  }

  subscribeSignals(listener: ClusterSignalListener): () => void {
    this.signalListeners.add(listener);
    return () => {
      this.signalListeners.delete(listener);
    };
  }

  async getTrigger(triggerId: string): Promise<TriggerConfig | undefined> {
    const record = this.triggers.get(triggerId);
    return record ? clone(record) : undefined;
  }

  async saveTrigger(trigger: TriggerConfig): Promise<void> {
    this.triggers.set(trigger.id, clone(trigger));
  }

  async listTriggers(): Promise<TriggerConfig[]> {
    return [...this.triggers.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(clone);
  }

  async deleteTrigger(triggerId: string): Promise<boolean> {
    return this.triggers.delete(triggerId);
  }

  async tryAcquireCronSlot(slotKey: string): Promise<boolean> {
    if (this.cronSlots.has(slotKey)) return false;
    this.cronSlots.add(slotKey);
    return true;
  }

  async listStoredSkills(): Promise<SkillDocument[]> {
    return [...this.skills.values()].map(clone);
  }

  async getStoredSkill(name: string): Promise<SkillDocument | undefined> {
    const found = this.skills.get(name.toLowerCase());
    return found ? clone(found) : undefined;
  }

  async saveStoredSkill(doc: SkillDocument): Promise<void> {
    this.skills.set(doc.name.toLowerCase(), clone(doc));
  }

  async deleteStoredSkill(name: string): Promise<boolean> {
    return this.skills.delete(name.toLowerCase());
  }

  async getMcpServer(mcpId: string): Promise<McpServerConfig | undefined> {
    const record = this.mcpServers.get(mcpId);
    return record ? decryptMcpServer(clone(record), this.cipher) : undefined;
  }

  async saveMcpServer(server: McpServerConfig): Promise<void> {
    this.mcpServers.set(server.id, encryptMcpServer(clone(server), this.cipher));
  }

  async listMcpServers(): Promise<McpServerConfig[]> {
    return [...this.mcpServers.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((item) => decryptMcpServer(clone(item), this.cipher));
  }

  async deleteMcpServer(mcpId: string): Promise<boolean> {
    return this.mcpServers.delete(mcpId);
  }

  async getModelSettings(): Promise<ModelSettings | undefined> {
    return this.modelSettings
      ? decryptModelSettings(clone(this.modelSettings), this.cipher)
      : undefined;
  }

  async saveModelSettings(settings: ModelSettings): Promise<void> {
    this.modelSettings = encryptModelSettings(clone(settings), this.cipher);
  }

  async saveArtifactRecord(record: ArtifactRecord): Promise<void> {
    this.artifacts.set(record.id, clone(record));
  }

  async getArtifactRecord(artifactId: string): Promise<ArtifactRecord | undefined> {
    const found = this.artifacts.get(artifactId);
    return found ? clone(found) : undefined;
  }

  async listRunArtifacts(runId: string): Promise<ArtifactRecord[]> {
    return [...this.artifacts.values()]
      .filter((item) => item.runId === runId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }
}
