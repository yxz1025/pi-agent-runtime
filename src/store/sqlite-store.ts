import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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

export class SqliteStateStore implements StateStore {
  private db: DatabaseSync | undefined;
  private readonly dbPath: string;
  private readonly signalListeners = new Set<ClusterSignalListener>();

  constructor(
    private readonly dataDir: string,
    private readonly cipher = new SecretCipher(),
  ) {
    this.dbPath = join(dataDir, "runtime.db");
  }

  private getDb(): DatabaseSync {
    if (!this.db) {
      throw new Error("SqliteStateStore is not initialized. Call init() first.");
    }
    return this.db;
  }

  async init(): Promise<void> {
    mkdirSync(this.dataDir, { recursive: true });
    const db = new DatabaseSync(this.dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_updated_at ON sessions(updated_at DESC);

      CREATE TABLE IF NOT EXISTS session_locks (
        session_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS session_transcripts (
        session_id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        entries TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        status TEXT NOT NULL,
        worker_id TEXT,
        lease_expires_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_runs_session_id ON runs(session_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS run_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_run_events_run_id ON run_events(run_id, seq ASC);

      CREATE TABLE IF NOT EXISTS triggers (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cron_locks (
        slot_key TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS stored_skills (
        name_key TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS mcp_servers (
        id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS runtime_settings (
        key TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS artifacts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_artifacts_run_id ON artifacts(run_id, created_at ASC);
    `);
    this.db = db;
  }

  async close(): Promise<void> {
    this.db?.close();
    this.db = undefined;
  }

  async getSession(sessionId: string): Promise<SessionRecord | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM sessions WHERE id = ?")
      .get(sessionId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as SessionRecord) : undefined;
  }

  async saveSession(session: SessionRecord): Promise<void> {
    this.getDb()
      .prepare(`
        INSERT INTO sessions (id, archived, created_at, updated_at, data)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          archived = excluded.archived,
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      .run(
        session.id,
        session.archived ? 1 : 0,
        session.createdAt,
        session.updatedAt,
        JSON.stringify(session),
      );
  }

  async listSessions(opts?: {
    includeArchived?: boolean;
    limit?: number;
  }): Promise<SessionRecord[]> {
    const limit = opts?.limit ?? 100;
    const rows = opts?.includeArchived
      ? (this.getDb()
          .prepare("SELECT data FROM sessions ORDER BY updated_at DESC LIMIT ?")
          .all(limit) as { data: string }[])
      : (this.getDb()
          .prepare(
            "SELECT data FROM sessions WHERE archived = 0 ORDER BY updated_at DESC LIMIT ?",
          )
          .all(limit) as { data: string }[]);
    return rows.map((row) => JSON.parse(row.data) as SessionRecord);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    this.getDb()
      .prepare("DELETE FROM session_transcripts WHERE session_id = ?")
      .run(sessionId);
    this.getDb()
      .prepare("DELETE FROM session_locks WHERE session_id = ?")
      .run(sessionId);
    const result = this.getDb()
      .prepare("DELETE FROM sessions WHERE id = ?")
      .run(sessionId);
    return Number(result.changes) > 0;
  }

  async acquireSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const now = Date.now();
    const expiresAt = now + ttlMs;
    const db = this.getDb();
    db.prepare("DELETE FROM session_locks WHERE session_id = ? AND expires_at <= ?").run(
      sessionId,
      now,
    );
    const existing = db
      .prepare("SELECT owner_id FROM session_locks WHERE session_id = ?")
      .get(sessionId) as { owner_id: string } | undefined;
    if (existing && existing.owner_id !== ownerId) {
      return false;
    }
    db.prepare(`
      INSERT INTO session_locks (session_id, owner_id, expires_at)
      VALUES (?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        owner_id = excluded.owner_id,
        expires_at = excluded.expires_at
    `).run(sessionId, ownerId, expiresAt);
    return true;
  }

  async renewSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const result = this.getDb()
      .prepare(
        "UPDATE session_locks SET expires_at = ? WHERE session_id = ? AND owner_id = ?",
      )
      .run(Date.now() + ttlMs, sessionId, ownerId);
    return Number(result.changes) > 0;
  }

  async releaseSessionLock(sessionId: string, ownerId: string): Promise<void> {
    this.getDb()
      .prepare("DELETE FROM session_locks WHERE session_id = ? AND owner_id = ?")
      .run(sessionId, ownerId);
  }

  async getSessionTranscript(sessionId: string): Promise<unknown[] | undefined> {
    const row = this.getDb()
      .prepare("SELECT entries FROM session_transcripts WHERE session_id = ?")
      .get(sessionId) as { entries: string } | undefined;
    return row ? (JSON.parse(row.entries) as unknown[]) : undefined;
  }

  async saveSessionTranscript(sessionId: string, entries: unknown[]): Promise<void> {
    this.getDb()
      .prepare(`
        INSERT INTO session_transcripts (session_id, updated_at, entries)
        VALUES (?, ?, ?)
        ON CONFLICT(session_id) DO UPDATE SET
          updated_at = excluded.updated_at,
          entries = excluded.entries
      `)
      .run(sessionId, new Date().toISOString(), JSON.stringify(entries));
  }

  async deleteSessionTranscript(sessionId: string): Promise<void> {
    this.getDb()
      .prepare("DELETE FROM session_transcripts WHERE session_id = ?")
      .run(sessionId);
  }

  async getRun(runId: string): Promise<RunRecord | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM runs WHERE id = ?")
      .get(runId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as RunRecord) : undefined;
  }

  async getRunByIdempotencyKey(key: string): Promise<RunRecord | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM runs WHERE idempotency_key = ?")
      .get(key) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as RunRecord) : undefined;
  }

  async saveRun(run: RunRecord): Promise<void> {
    this.getDb()
      .prepare(`
        INSERT INTO runs (id, session_id, idempotency_key, status, worker_id, lease_expires_at, created_at, updated_at, data)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          worker_id = excluded.worker_id,
          lease_expires_at = excluded.lease_expires_at,
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      .run(
        run.id,
        run.sessionId,
        run.idempotencyKey ?? null,
        run.status,
        run.workerId ?? null,
        run.leaseExpiresAt ?? null,
        run.createdAt,
        run.updatedAt,
        JSON.stringify(run),
      );
  }

  async listRuns(opts?: { sessionId?: string; limit?: number }): Promise<RunRecord[]> {
    const limit = opts?.limit ?? 100;
    const rows = opts?.sessionId
      ? (this.getDb()
          .prepare(
            "SELECT data FROM runs WHERE session_id = ? ORDER BY created_at DESC LIMIT ?",
          )
          .all(opts.sessionId, limit) as { data: string }[])
      : (this.getDb()
          .prepare("SELECT data FROM runs ORDER BY created_at DESC LIMIT ?")
          .all(limit) as { data: string }[]);
    return rows.map((row) => JSON.parse(row.data) as RunRecord);
  }

  async claimRun(runId: string, workerId: string, leaseMs: number): Promise<boolean> {
    const run = await this.getRun(runId);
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
    await this.saveRun(run);
    return true;
  }

  async renewRunLease(runId: string, workerId: string, leaseMs: number): Promise<void> {
    const run = await this.getRun(runId);
    if (!run || run.workerId !== workerId) return;
    run.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
    run.updatedAt = new Date().toISOString();
    await this.saveRun(run);
  }

  async reclaimExpiredRuns(nowIso: string): Promise<RunRecord[]> {
    const rows = this.getDb()
      .prepare(
        "SELECT data FROM runs WHERE status IN ('running', 'compacting') AND lease_expires_at IS NOT NULL AND lease_expires_at <= ?",
      )
      .all(nowIso) as { data: string }[];
    const reclaimed: RunRecord[] = [];
    for (const row of rows) {
      const run = JSON.parse(row.data) as RunRecord;
      run.status = "failed";
      run.error = {
        code: "WORKER_LEASE_EXPIRED",
        message: `Worker "${run.workerId ?? "unknown"}" lease expired; run reclaimed.`,
      };
      run.completedAt = nowIso;
      run.updatedAt = nowIso;
      await this.saveRun(run);
      reclaimed.push(run);
    }
    return reclaimed;
  }

  async appendRunEvent(event: RuntimeEvent): Promise<void> {
    this.getDb()
      .prepare(
        "INSERT INTO run_events (id, run_id, created_at, data) VALUES (?, ?, ?, ?)",
      )
      .run(event.id, event.runId, event.timestamp, JSON.stringify(event));
  }

  async listRunEvents(runId: string, limit = 500): Promise<RuntimeEvent[]> {
    const rows = this.getDb()
      .prepare(
        "SELECT data FROM run_events WHERE run_id = ? ORDER BY seq ASC LIMIT ?",
      )
      .all(runId, limit) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as RuntimeEvent);
  }

  async publishSignal(signal: ClusterSignal): Promise<void> {
    for (const listener of this.signalListeners) {
      try {
        listener(signal);
      } catch {
        // Ignore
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
    const row = this.getDb()
      .prepare("SELECT data FROM triggers WHERE id = ?")
      .get(triggerId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as TriggerConfig) : undefined;
  }

  async saveTrigger(trigger: TriggerConfig): Promise<void> {
    this.getDb()
      .prepare(`
        INSERT INTO triggers (id, updated_at, data)
        VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      .run(trigger.id, trigger.updatedAt, JSON.stringify(trigger));
  }

  async listTriggers(): Promise<TriggerConfig[]> {
    const rows = this.getDb()
      .prepare("SELECT data FROM triggers ORDER BY id ASC")
      .all() as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as TriggerConfig);
  }

  async deleteTrigger(triggerId: string): Promise<boolean> {
    const result = this.getDb()
      .prepare("DELETE FROM triggers WHERE id = ?")
      .run(triggerId);
    return Number(result.changes) > 0;
  }

  async tryAcquireCronSlot(slotKey: string): Promise<boolean> {
    const result = this.getDb()
      .prepare(
        "INSERT OR IGNORE INTO cron_locks (slot_key, created_at) VALUES (?, ?)",
      )
      .run(slotKey, new Date().toISOString());
    return Number(result.changes) > 0;
  }

  async listStoredSkills(): Promise<SkillDocument[]> {
    const rows = this.getDb()
      .prepare("SELECT data FROM stored_skills ORDER BY name_key ASC")
      .all() as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as SkillDocument);
  }

  async getStoredSkill(name: string): Promise<SkillDocument | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM stored_skills WHERE name_key = ?")
      .get(name.toLowerCase()) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as SkillDocument) : undefined;
  }

  async saveStoredSkill(doc: SkillDocument): Promise<void> {
    this.getDb()
      .prepare(`
        INSERT INTO stored_skills (name_key, updated_at, data)
        VALUES (?, ?, ?)
        ON CONFLICT(name_key) DO UPDATE SET
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      .run(doc.name.toLowerCase(), new Date().toISOString(), JSON.stringify(doc));
  }

  async deleteStoredSkill(name: string): Promise<boolean> {
    const result = this.getDb()
      .prepare("DELETE FROM stored_skills WHERE name_key = ?")
      .run(name.toLowerCase());
    return Number(result.changes) > 0;
  }

  async getMcpServer(mcpId: string): Promise<McpServerConfig | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM mcp_servers WHERE id = ?")
      .get(mcpId) as { data: string } | undefined;
    return row
      ? decryptMcpServer(JSON.parse(row.data) as McpServerConfig, this.cipher)
      : undefined;
  }

  async saveMcpServer(server: McpServerConfig): Promise<void> {
    const encrypted = encryptMcpServer(server, this.cipher);
    this.getDb()
      .prepare(`
        INSERT INTO mcp_servers (id, updated_at, data)
        VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      .run(server.id, new Date().toISOString(), JSON.stringify(encrypted));
  }

  async listMcpServers(): Promise<McpServerConfig[]> {
    const rows = this.getDb()
      .prepare("SELECT data FROM mcp_servers ORDER BY id ASC")
      .all() as { data: string }[];
    return rows.map((row) =>
      decryptMcpServer(JSON.parse(row.data) as McpServerConfig, this.cipher),
    );
  }

  async deleteMcpServer(mcpId: string): Promise<boolean> {
    const result = this.getDb()
      .prepare("DELETE FROM mcp_servers WHERE id = ?")
      .run(mcpId);
    return Number(result.changes) > 0;
  }

  async getModelSettings(): Promise<ModelSettings | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM runtime_settings WHERE key = ?")
      .get("model_settings") as { data: string } | undefined;
    return row
      ? decryptModelSettings(JSON.parse(row.data) as ModelSettings, this.cipher)
      : undefined;
  }

  async saveModelSettings(settings: ModelSettings): Promise<void> {
    const encrypted = encryptModelSettings(settings, this.cipher);
    this.getDb()
      .prepare(`
        INSERT INTO runtime_settings (key, updated_at, data)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET
          updated_at = excluded.updated_at,
          data = excluded.data
      `)
      .run("model_settings", settings.updatedAt, JSON.stringify(encrypted));
  }

  async saveArtifactRecord(record: ArtifactRecord): Promise<void> {
    this.getDb()
      .prepare(`
        INSERT INTO artifacts (id, run_id, session_id, created_at, data)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET data = excluded.data
      `)
      .run(
        record.id,
        record.runId,
        record.sessionId,
        record.createdAt,
        JSON.stringify(record),
      );
  }

  async getArtifactRecord(artifactId: string): Promise<ArtifactRecord | undefined> {
    const row = this.getDb()
      .prepare("SELECT data FROM artifacts WHERE id = ?")
      .get(artifactId) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as ArtifactRecord) : undefined;
  }

  async listRunArtifacts(runId: string): Promise<ArtifactRecord[]> {
    const rows = this.getDb()
      .prepare("SELECT data FROM artifacts WHERE run_id = ? ORDER BY created_at ASC")
      .all(runId) as { data: string }[];
    return rows.map((row) => JSON.parse(row.data) as ArtifactRecord);
  }
}
