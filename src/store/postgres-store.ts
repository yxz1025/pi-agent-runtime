import type {
  AgentHarnessRecord,
  AgentMemoryRecord,
  AgentVersionRecord,
  ArtifactRecord,
  ChannelGroupRecord,
  ChannelRecord,
  ClusterSignal,
  CustomToolRecord,
  McpServerConfig,
  ModelSettings,
  RunRecord,
  RuntimeEvent,
  SessionRecord,
  SkillDocument,
  SpaceRecord,
  TriggerConfig,
} from "../types.ts";
import { SecretCipher } from "../infra/crypto.ts";
import {
  decryptAgentHarness,
  decryptAgentVersion,
  decryptChannel,
  decryptCustomTool,
  decryptMcpServer,
  decryptModelSettings,
  encryptAgentHarness,
  encryptAgentVersion,
  encryptChannel,
  encryptCustomTool,
  encryptMcpServer,
  encryptModelSettings,
  type ClusterSignalListener,
  type StateStore,
} from "./store.ts";

interface PgQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

interface PgPoolLike {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<PgQueryResult<T>>;
  end(): Promise<void>;
}

interface PgClientLike {
  connect(): Promise<void>;
  query(sql: string, params?: unknown[]): Promise<unknown>;
  on(event: string, listener: (msg: { channel?: string; payload?: string }) => void): void;
  end(): Promise<void>;
}

const PG_SIGNAL_CHANNEL = "ar_runtime_signals";

export class PostgresStateStore implements StateStore {
  private pool: PgPoolLike | undefined;
  private listenerClient: PgClientLike | undefined;
  private readonly signalListeners = new Set<ClusterSignalListener>();

  constructor(
    private readonly databaseUrl: string,
    private readonly cipher = new SecretCipher(),
  ) {}

  private getPool(): PgPoolLike {
    if (!this.pool) {
      throw new Error("PostgresStateStore is not initialized. Call init() first.");
    }
    return this.pool;
  }

  async init(): Promise<void> {
    const pgModuleName = "pg";
    const pgMod = (await import(pgModuleName)) as {
      Pool: new (opts: { connectionString: string }) => PgPoolLike;
      Client: new (opts: { connectionString: string }) => PgClientLike;
    };

    const pool = new pgMod.Pool({ connectionString: this.databaseUrl });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS ar_sessions (
        id TEXT PRIMARY KEY,
        archived BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ar_sessions_updated_at ON ar_sessions(updated_at DESC);

      CREATE TABLE IF NOT EXISTS ar_session_locks (
        session_id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_session_transcripts (
        session_id TEXT PRIMARY KEY,
        updated_at TIMESTAMPTZ NOT NULL,
        entries JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_runs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        idempotency_key TEXT UNIQUE,
        status TEXT NOT NULL,
        worker_id TEXT,
        lease_expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ar_runs_session_id ON ar_runs(session_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ar_runs_lease ON ar_runs(status, lease_expires_at);

      CREATE TABLE IF NOT EXISTS ar_run_events (
        seq BIGSERIAL PRIMARY KEY,
        id TEXT NOT NULL,
        run_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ar_run_events_run_id ON ar_run_events(run_id, seq ASC);

      CREATE TABLE IF NOT EXISTS ar_triggers (
        id TEXT PRIMARY KEY,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_cron_locks (
        slot_key TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_skills (
        name_key TEXT PRIMARY KEY,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_mcp_servers (
        id TEXT PRIMARY KEY,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_runtime_settings (
        key TEXT PRIMARY KEY,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_artifacts (
        id TEXT PRIMARY KEY,
        run_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ar_artifacts_run_id ON ar_artifacts(run_id, created_at ASC);

      CREATE TABLE IF NOT EXISTS ar_spaces (
        id TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_agents (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL,
        status TEXT NOT NULL,
        api_key_hash TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ar_agents_space_id ON ar_agents(space_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ar_agents_api_key_hash ON ar_agents(api_key_hash);

      CREATE TABLE IF NOT EXISTS ar_agent_versions (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        version TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL,
        UNIQUE(agent_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_ar_agent_versions_agent_id ON ar_agent_versions(agent_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS ar_channels (
        id TEXT PRIMARY KEY,
        bound_agent_id TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_channel_groups (
        id TEXT PRIMARY KEY,
        channel_id TEXT NOT NULL,
        conversation_id TEXT NOT NULL,
        last_active_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL,
        UNIQUE(channel_id, conversation_id)
      );
      CREATE INDEX IF NOT EXISTS idx_ar_channel_groups_channel ON ar_channel_groups(channel_id, last_active_at DESC);

      CREATE TABLE IF NOT EXISTS ar_custom_tools (
        id TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ar_agent_memories (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        space_id TEXT,
        mem_key TEXT,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ar_agent_memories_agent ON ar_agent_memories(agent_id, updated_at DESC);
    `);
    this.pool = pool;

    // Dedicated LISTEN connection for cross-instance SSE events, cancels, and config reloads
    const listener = new pgMod.Client({ connectionString: this.databaseUrl });
    await listener.connect();
    await listener.query(`LISTEN ${PG_SIGNAL_CHANNEL}`);
    listener.on("notification", (msg) => {
      if (msg.channel !== PG_SIGNAL_CHANNEL || !msg.payload) return;
      try {
        const signal = JSON.parse(msg.payload) as ClusterSignal;
        for (const fn of this.signalListeners) {
          try {
            fn(signal);
          } catch {
            // Ignore
          }
        }
      } catch {
        // Ignore malformed payloads
      }
    });
    this.listenerClient = listener;
  }

  async close(): Promise<void> {
    await this.listenerClient?.end().catch(() => {});
    this.listenerClient = undefined;
    await this.pool?.end();
    this.pool = undefined;
  }

  async getSession(sessionId: string): Promise<SessionRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: SessionRecord }>(
      "SELECT data FROM ar_sessions WHERE id = $1",
      [sessionId],
    );
    return rows[0]?.data;
  }

  async saveSession(session: SessionRecord): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_sessions (id, archived, created_at, updated_at, data)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          archived = EXCLUDED.archived,
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [
        session.id,
        session.archived,
        session.createdAt,
        session.updatedAt,
        JSON.stringify(session),
      ],
    );
  }

  async listSessions(opts?: {
    includeArchived?: boolean;
    spaceId?: string;
    agentId?: string;
    limit?: number;
  }): Promise<SessionRecord[]> {
    const limit = opts?.limit ?? 100;
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (!opts?.includeArchived) clauses.push("archived = FALSE");
    if (opts?.spaceId) {
      params.push(opts.spaceId);
      clauses.push(`data->>'spaceId' = $${params.length}`);
    }
    if (opts?.agentId) {
      params.push(opts.agentId);
      clauses.push(`data->>'agentId' = $${params.length}`);
    }
    params.push(limit);
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { rows } = await this.getPool().query<{ data: SessionRecord }>(
      `SELECT data FROM ar_sessions ${where} ORDER BY updated_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map((row: { data: SessionRecord }) => row.data);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    await this.getPool().query(
      "DELETE FROM ar_session_transcripts WHERE session_id = $1",
      [sessionId],
    );
    await this.getPool().query(
      "DELETE FROM ar_session_locks WHERE session_id = $1",
      [sessionId],
    );
    const result = await this.getPool().query(
      "DELETE FROM ar_sessions WHERE id = $1",
      [sessionId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async acquireSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const { rows } = await this.getPool().query<{ owner_id: string }>(
      `
        INSERT INTO ar_session_locks (session_id, owner_id, expires_at)
        VALUES ($1, $2, $3)
        ON CONFLICT (session_id) DO UPDATE SET
          owner_id = EXCLUDED.owner_id,
          expires_at = EXCLUDED.expires_at
        WHERE ar_session_locks.expires_at <= NOW()
           OR ar_session_locks.owner_id = EXCLUDED.owner_id
        RETURNING owner_id
      `,
      [sessionId, ownerId, expiresAt],
    );
    return rows.length > 0 && rows[0].owner_id === ownerId;
  }

  async renewSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
  ): Promise<boolean> {
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    const result = await this.getPool().query(
      "UPDATE ar_session_locks SET expires_at = $1 WHERE session_id = $2 AND owner_id = $3",
      [expiresAt, sessionId, ownerId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async releaseSessionLock(sessionId: string, ownerId: string): Promise<void> {
    await this.getPool().query(
      "DELETE FROM ar_session_locks WHERE session_id = $1 AND owner_id = $2",
      [sessionId, ownerId],
    );
  }

  async getSessionTranscript(sessionId: string): Promise<unknown[] | undefined> {
    const { rows } = await this.getPool().query<{ entries: unknown[] }>(
      "SELECT entries FROM ar_session_transcripts WHERE session_id = $1",
      [sessionId],
    );
    return rows[0]?.entries;
  }

  async saveSessionTranscript(sessionId: string, entries: unknown[]): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_session_transcripts (session_id, updated_at, entries)
        VALUES ($1, NOW(), $2::jsonb)
        ON CONFLICT (session_id) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          entries = EXCLUDED.entries
      `,
      [sessionId, JSON.stringify(entries)],
    );
  }

  async deleteSessionTranscript(sessionId: string): Promise<void> {
    await this.getPool().query(
      "DELETE FROM ar_session_transcripts WHERE session_id = $1",
      [sessionId],
    );
  }

  async getRun(runId: string): Promise<RunRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: RunRecord }>(
      "SELECT data FROM ar_runs WHERE id = $1",
      [runId],
    );
    return rows[0]?.data;
  }

  async getRunByIdempotencyKey(key: string): Promise<RunRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: RunRecord }>(
      "SELECT data FROM ar_runs WHERE idempotency_key = $1",
      [key],
    );
    return rows[0]?.data;
  }

  async saveRun(run: RunRecord): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_runs (id, session_id, idempotency_key, status, worker_id, lease_expires_at, created_at, updated_at, data)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          status = EXCLUDED.status,
          worker_id = EXCLUDED.worker_id,
          lease_expires_at = CASE
            WHEN ar_runs.lease_expires_at IS NOT NULL AND EXCLUDED.lease_expires_at IS NOT NULL
              THEN GREATEST(ar_runs.lease_expires_at, EXCLUDED.lease_expires_at)
            ELSE EXCLUDED.lease_expires_at
          END,
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [
        run.id,
        run.sessionId,
        run.idempotencyKey ?? null,
        run.status,
        run.workerId ?? null,
        run.leaseExpiresAt ?? null,
        run.createdAt,
        run.updatedAt,
        JSON.stringify(run),
      ],
    );
  }

  async listRuns(opts?: {
    sessionId?: string;
    spaceId?: string;
    agentId?: string;
    limit?: number;
  }): Promise<RunRecord[]> {
    const limit = opts?.limit ?? 100;
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (opts?.sessionId) {
      params.push(opts.sessionId);
      clauses.push(`session_id = $${params.length}`);
    }
    if (opts?.spaceId) {
      params.push(opts.spaceId);
      clauses.push(`data->>'spaceId' = $${params.length}`);
    }
    if (opts?.agentId) {
      params.push(opts.agentId);
      clauses.push(`data->>'agentId' = $${params.length}`);
    }
    params.push(limit);
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { rows } = await this.getPool().query<{ data: RunRecord }>(
      `SELECT data FROM ar_runs ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
      params,
    );
    return rows.map((row: { data: RunRecord }) => row.data);
  }

  async claimRun(runId: string, workerId: string, leaseMs: number): Promise<boolean> {
    const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
    const { rows } = await this.getPool().query<{ id: string }>(
      `
        UPDATE ar_runs
        SET worker_id = $2::text,
            lease_expires_at = ($3::text)::timestamptz,
            updated_at = NOW(),
            data = jsonb_set(
              jsonb_set(data, '{workerId}', to_jsonb($2::text), true),
              '{leaseExpiresAt}', to_jsonb($3::text), true
            )
        WHERE id = $1
          AND (
            status <> 'running'
            OR worker_id IS NULL
            OR worker_id = $2::text
            OR lease_expires_at <= NOW()
          )
        RETURNING id
      `,
      [runId, workerId, leaseExpiresAt],
    );
    return rows.length > 0;
  }

  async renewRunLease(runId: string, workerId: string, leaseMs: number): Promise<void> {
    const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
    await this.getPool().query(
      `
        UPDATE ar_runs
        SET lease_expires_at = ($3::text)::timestamptz,
            updated_at = NOW(),
            data = jsonb_set(data, '{leaseExpiresAt}', to_jsonb($3::text), true)
        WHERE id = $1 AND worker_id = $2::text
      `,
      [runId, workerId, leaseExpiresAt],
    );
  }

  async reclaimExpiredRuns(nowIso: string): Promise<RunRecord[]> {
    const { rows } = await this.getPool().query<{ data: RunRecord }>(
      `
        SELECT data FROM ar_runs
        WHERE status IN ('running', 'compacting')
          AND lease_expires_at IS NOT NULL
          AND lease_expires_at <= $1
        FOR UPDATE SKIP LOCKED
      `,
      [nowIso],
    );
    const reclaimed: RunRecord[] = [];
    for (const row of rows) {
      const run = row.data;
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
    await this.getPool().query(
      `
        INSERT INTO ar_run_events (id, run_id, created_at, data)
        VALUES ($1, $2, $3, $4::jsonb)
      `,
      [event.id, event.runId, event.timestamp, JSON.stringify(event)],
    );
  }

  async listRunEvents(runId: string, limit = 500): Promise<RuntimeEvent[]> {
    const { rows } = await this.getPool().query<{ data: RuntimeEvent }>(
      "SELECT data FROM ar_run_events WHERE run_id = $1 ORDER BY seq ASC LIMIT $2",
      [runId, limit],
    );
    return rows.map((row: { data: RuntimeEvent }) => row.data);
  }

  async publishSignal(signal: ClusterSignal): Promise<void> {
    const payload = JSON.stringify(signal);
    // PostgreSQL NOTIFY payload limit is 8000 bytes; trim huge delta payloads if needed
    if (Buffer.byteLength(payload, "utf-8") < 7800) {
      await this.getPool().query("SELECT pg_notify($1, $2)", [
        PG_SIGNAL_CHANNEL,
        payload,
      ]);
    }
  }

  subscribeSignals(listener: ClusterSignalListener): () => void {
    this.signalListeners.add(listener);
    return () => {
      this.signalListeners.delete(listener);
    };
  }

  async getTrigger(triggerId: string): Promise<TriggerConfig | undefined> {
    const { rows } = await this.getPool().query<{ data: TriggerConfig }>(
      "SELECT data FROM ar_triggers WHERE id = $1",
      [triggerId],
    );
    return rows[0]?.data;
  }

  async saveTrigger(trigger: TriggerConfig): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_triggers (id, updated_at, data)
        VALUES ($1, $2, $3::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [trigger.id, trigger.updatedAt, JSON.stringify(trigger)],
    );
  }

  async listTriggers(): Promise<TriggerConfig[]> {
    const { rows } = await this.getPool().query<{ data: TriggerConfig }>(
      "SELECT data FROM ar_triggers ORDER BY id ASC",
    );
    return rows.map((row: { data: TriggerConfig }) => row.data);
  }

  async deleteTrigger(triggerId: string): Promise<boolean> {
    const result = await this.getPool().query(
      "DELETE FROM ar_triggers WHERE id = $1",
      [triggerId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async tryAcquireCronSlot(slotKey: string): Promise<boolean> {
    const result = await this.getPool().query(
      `
        INSERT INTO ar_cron_locks (slot_key, created_at)
        VALUES ($1, NOW())
        ON CONFLICT (slot_key) DO NOTHING
      `,
      [slotKey],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async listStoredSkills(): Promise<SkillDocument[]> {
    const { rows } = await this.getPool().query<{ data: SkillDocument }>(
      "SELECT data FROM ar_skills ORDER BY name_key ASC",
    );
    return rows.map((row: { data: SkillDocument }) => row.data);
  }

  async getStoredSkill(name: string): Promise<SkillDocument | undefined> {
    const { rows } = await this.getPool().query<{ data: SkillDocument }>(
      "SELECT data FROM ar_skills WHERE name_key = $1",
      [name.toLowerCase()],
    );
    return rows[0]?.data;
  }

  async saveStoredSkill(doc: SkillDocument): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_skills (name_key, updated_at, data)
        VALUES ($1, NOW(), $2::jsonb)
        ON CONFLICT (name_key) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [doc.name.toLowerCase(), JSON.stringify(doc)],
    );
  }

  async deleteStoredSkill(name: string): Promise<boolean> {
    const result = await this.getPool().query(
      "DELETE FROM ar_skills WHERE name_key = $1",
      [name.toLowerCase()],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async getMcpServer(mcpId: string): Promise<McpServerConfig | undefined> {
    const { rows } = await this.getPool().query<{ data: McpServerConfig }>(
      "SELECT data FROM ar_mcp_servers WHERE id = $1",
      [mcpId],
    );
    return rows[0]?.data
      ? decryptMcpServer(rows[0].data, this.cipher)
      : undefined;
  }

  async saveMcpServer(server: McpServerConfig): Promise<void> {
    const encrypted = encryptMcpServer(server, this.cipher);
    await this.getPool().query(
      `
        INSERT INTO ar_mcp_servers (id, updated_at, data)
        VALUES ($1, NOW(), $2::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [server.id, JSON.stringify(encrypted)],
    );
  }

  async listMcpServers(): Promise<McpServerConfig[]> {
    const { rows } = await this.getPool().query<{ data: McpServerConfig }>(
      "SELECT data FROM ar_mcp_servers ORDER BY id ASC",
    );
    return rows.map((row: { data: McpServerConfig }) =>
      decryptMcpServer(row.data, this.cipher),
    );
  }

  async deleteMcpServer(mcpId: string): Promise<boolean> {
    const result = await this.getPool().query(
      "DELETE FROM ar_mcp_servers WHERE id = $1",
      [mcpId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async getModelSettings(): Promise<ModelSettings | undefined> {
    const { rows } = await this.getPool().query<{ data: ModelSettings }>(
      "SELECT data FROM ar_runtime_settings WHERE key = $1",
      ["model_settings"],
    );
    return rows[0]?.data
      ? decryptModelSettings(rows[0].data, this.cipher)
      : undefined;
  }

  async saveModelSettings(settings: ModelSettings): Promise<void> {
    const encrypted = encryptModelSettings(settings, this.cipher);
    await this.getPool().query(
      `
        INSERT INTO ar_runtime_settings (key, updated_at, data)
        VALUES ($1, $2, $3::jsonb)
        ON CONFLICT (key) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      ["model_settings", settings.updatedAt, JSON.stringify(encrypted)],
    );
  }

  async saveArtifactRecord(record: ArtifactRecord): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_artifacts (id, run_id, session_id, created_at, data)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data
      `,
      [
        record.id,
        record.runId,
        record.sessionId,
        record.createdAt,
        JSON.stringify(record),
      ],
    );
  }

  async getArtifactRecord(artifactId: string): Promise<ArtifactRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: ArtifactRecord }>(
      "SELECT data FROM ar_artifacts WHERE id = $1",
      [artifactId],
    );
    return rows[0]?.data;
  }

  async listRunArtifacts(runId: string): Promise<ArtifactRecord[]> {
    const { rows } = await this.getPool().query<{ data: ArtifactRecord }>(
      "SELECT data FROM ar_artifacts WHERE run_id = $1 ORDER BY created_at ASC",
      [runId],
    );
    return rows.map((row: { data: ArtifactRecord }) => row.data);
  }

  async listSpaces(): Promise<SpaceRecord[]> {
    const { rows } = await this.getPool().query<{ data: SpaceRecord }>(
      "SELECT data FROM ar_spaces ORDER BY created_at ASC",
    );
    return rows.map((row: { data: SpaceRecord }) => row.data);
  }

  async getSpace(spaceId: string): Promise<SpaceRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: SpaceRecord }>(
      "SELECT data FROM ar_spaces WHERE id = $1",
      [spaceId],
    );
    return rows[0]?.data;
  }

  async saveSpace(space: SpaceRecord): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_spaces (id, created_at, updated_at, data)
        VALUES ($1, $2, $3, $4::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [space.id, space.createdAt, space.updatedAt, JSON.stringify(space)],
    );
  }

  async deleteSpace(spaceId: string): Promise<boolean> {
    const { rowCount } = await this.getPool().query(
      "DELETE FROM ar_spaces WHERE id = $1",
      [spaceId],
    );
    return (rowCount ?? 0) > 0;
  }

  async listAgents(opts?: {
    spaceId?: string;
    status?: string;
    query?: string;
  }): Promise<AgentHarnessRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (opts?.spaceId) {
      params.push(opts.spaceId);
      clauses.push(`space_id = $${params.length}`);
    }
    if (opts?.status) {
      params.push(opts.status);
      clauses.push(`status = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { rows } = await this.getPool().query<{ data: AgentHarnessRecord }>(
      `SELECT data FROM ar_agents ${where} ORDER BY updated_at DESC`,
      params,
    );
    const q = opts?.query?.trim().toLowerCase();
    return rows
      .map((row: { data: AgentHarnessRecord }) => decryptAgentHarness(row.data, this.cipher))
      .filter(
        (item) =>
          !q ||
          item.name.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q),
      );
  }

  async getAgent(agentId: string): Promise<AgentHarnessRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: AgentHarnessRecord }>(
      "SELECT data FROM ar_agents WHERE id = $1",
      [agentId],
    );
    return rows[0]?.data ? decryptAgentHarness(rows[0].data, this.cipher) : undefined;
  }

  async getAgentByApiKeyHash(apiKeyHash: string): Promise<AgentHarnessRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: AgentHarnessRecord }>(
      "SELECT data FROM ar_agents WHERE api_key_hash = $1",
      [apiKeyHash],
    );
    return rows[0]?.data ? decryptAgentHarness(rows[0].data, this.cipher) : undefined;
  }

  async saveAgent(agent: AgentHarnessRecord): Promise<void> {
    const encrypted = encryptAgentHarness(agent, this.cipher);
    await this.getPool().query(
      `
        INSERT INTO ar_agents (id, space_id, status, api_key_hash, created_at, updated_at, data)
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          space_id = EXCLUDED.space_id,
          status = EXCLUDED.status,
          api_key_hash = EXCLUDED.api_key_hash,
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [
        agent.id,
        agent.spaceId,
        agent.status,
        agent.apiKeyHash ?? null,
        agent.createdAt,
        agent.updatedAt,
        JSON.stringify(encrypted),
      ],
    );
  }

  async deleteAgent(agentId: string): Promise<boolean> {
    await this.getPool().query("DELETE FROM ar_agent_versions WHERE agent_id = $1", [
      agentId,
    ]);
    const { rowCount } = await this.getPool().query(
      "DELETE FROM ar_agents WHERE id = $1",
      [agentId],
    );
    return (rowCount ?? 0) > 0;
  }

  async listAgentVersions(agentId: string): Promise<AgentVersionRecord[]> {
    const { rows } = await this.getPool().query<{ data: AgentVersionRecord }>(
      "SELECT data FROM ar_agent_versions WHERE agent_id = $1 ORDER BY created_at DESC",
      [agentId],
    );
    return rows.map((row: { data: AgentVersionRecord }) =>
      decryptAgentVersion(row.data, this.cipher),
    );
  }

  async getAgentVersion(
    agentId: string,
    version: string,
  ): Promise<AgentVersionRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: AgentVersionRecord }>(
      "SELECT data FROM ar_agent_versions WHERE agent_id = $1 AND version = $2",
      [agentId, version],
    );
    return rows[0]?.data ? decryptAgentVersion(rows[0].data, this.cipher) : undefined;
  }

  async saveAgentVersion(record: AgentVersionRecord): Promise<void> {
    const encrypted = encryptAgentVersion(record, this.cipher);
    await this.getPool().query(
      `
        INSERT INTO ar_agent_versions (id, agent_id, version, created_at, data)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (agent_id, version) DO UPDATE SET
          data = EXCLUDED.data
      `,
      [
        record.id,
        record.agentId,
        record.version,
        record.createdAt,
        JSON.stringify(encrypted),
      ],
    );
  }

  async deleteAgentVersions(agentId: string): Promise<void> {
    await this.getPool().query("DELETE FROM ar_agent_versions WHERE agent_id = $1", [
      agentId,
    ]);
  }

  async listChannels(): Promise<ChannelRecord[]> {
    const { rows } = await this.getPool().query<{ data: ChannelRecord }>(
      "SELECT data FROM ar_channels ORDER BY created_at DESC",
    );
    return rows.map((row: { data: ChannelRecord }) =>
      decryptChannel(row.data, this.cipher),
    );
  }

  async getChannel(channelId: string): Promise<ChannelRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: ChannelRecord }>(
      "SELECT data FROM ar_channels WHERE id = $1",
      [channelId],
    );
    return rows[0]?.data ? decryptChannel(rows[0].data, this.cipher) : undefined;
  }

  async saveChannel(channel: ChannelRecord): Promise<void> {
    const encrypted = encryptChannel(channel, this.cipher);
    await this.getPool().query(
      `
        INSERT INTO ar_channels (id, bound_agent_id, created_at, updated_at, data)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          bound_agent_id = EXCLUDED.bound_agent_id,
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [
        channel.id,
        channel.boundAgentId ?? null,
        channel.createdAt,
        channel.updatedAt,
        JSON.stringify(encrypted),
      ],
    );
  }

  async deleteChannel(channelId: string): Promise<boolean> {
    await this.deleteChannelGroupsByChannel(channelId);
    const { rowCount } = await this.getPool().query(
      "DELETE FROM ar_channels WHERE id = $1",
      [channelId],
    );
    return (rowCount ?? 0) > 0;
  }

  async listChannelGroups(channelId: string): Promise<ChannelGroupRecord[]> {
    const { rows } = await this.getPool().query<{ data: ChannelGroupRecord }>(
      "SELECT data FROM ar_channel_groups WHERE channel_id = $1 ORDER BY last_active_at DESC",
      [channelId],
    );
    return rows.map((row: { data: ChannelGroupRecord }) => row.data);
  }

  async getChannelGroup(groupId: string): Promise<ChannelGroupRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: ChannelGroupRecord }>(
      "SELECT data FROM ar_channel_groups WHERE id = $1",
      [groupId],
    );
    return rows[0]?.data;
  }

  async getChannelGroupByConversation(
    channelId: string,
    conversationId: string,
  ): Promise<ChannelGroupRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: ChannelGroupRecord }>(
      "SELECT data FROM ar_channel_groups WHERE channel_id = $1 AND conversation_id = $2",
      [channelId, conversationId],
    );
    return rows[0]?.data;
  }

  async saveChannelGroup(group: ChannelGroupRecord): Promise<void> {
    await this.getPool().query(
      `
        INSERT INTO ar_channel_groups (id, channel_id, conversation_id, last_active_at, data)
        VALUES ($1, $2, $3, $4, $5::jsonb)
        ON CONFLICT (channel_id, conversation_id) DO UPDATE SET
          last_active_at = EXCLUDED.last_active_at,
          data = EXCLUDED.data
      `,
      [
        group.id,
        group.channelId,
        group.conversationId,
        group.lastActiveAt,
        JSON.stringify(group),
      ],
    );
  }

  async deleteChannelGroup(groupId: string): Promise<boolean> {
    const { rowCount } = await this.getPool().query(
      "DELETE FROM ar_channel_groups WHERE id = $1",
      [groupId],
    );
    return (rowCount ?? 0) > 0;
  }

  async deleteChannelGroupsByChannel(channelId: string): Promise<void> {
    await this.getPool().query(
      "DELETE FROM ar_channel_groups WHERE channel_id = $1",
      [channelId],
    );
  }

  async listCustomTools(): Promise<CustomToolRecord[]> {
    const { rows } = await this.getPool().query<{ data: CustomToolRecord }>(
      "SELECT data FROM ar_custom_tools ORDER BY updated_at DESC",
    );
    return rows.map((row: { data: CustomToolRecord }) =>
      decryptCustomTool(row.data, this.cipher),
    );
  }

  async getCustomTool(toolId: string): Promise<CustomToolRecord | undefined> {
    const { rows } = await this.getPool().query<{ data: CustomToolRecord }>(
      "SELECT data FROM ar_custom_tools WHERE id = $1",
      [toolId],
    );
    return rows[0]?.data
      ? decryptCustomTool(rows[0].data, this.cipher)
      : undefined;
  }

  async saveCustomTool(tool: CustomToolRecord): Promise<void> {
    const encrypted = encryptCustomTool(tool, this.cipher);
    await this.getPool().query(
      `
        INSERT INTO ar_custom_tools (id, created_at, updated_at, data)
        VALUES ($1, $2, $3, $4::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [tool.id, tool.createdAt, tool.updatedAt, JSON.stringify(encrypted)],
    );
  }

  async deleteCustomTool(toolId: string): Promise<boolean> {
    const { rowCount } = await this.getPool().query(
      "DELETE FROM ar_custom_tools WHERE id = $1",
      [toolId],
    );
    return (rowCount ?? 0) > 0;
  }

  async listAgentMemories(opts: {
    spaceId?: string;
    agentId?: string;
    query?: string;
    limit?: number;
  }): Promise<AgentMemoryRecord[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (opts.agentId) {
      params.push(opts.agentId);
      clauses.push(`agent_id = $${params.length}`);
    }
    if (opts.spaceId) {
      params.push(opts.spaceId);
      clauses.push(`space_id = $${params.length}`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const { rows } = await this.getPool().query<{ data: AgentMemoryRecord }>(
      `SELECT data FROM ar_agent_memories ${where} ORDER BY updated_at DESC LIMIT 200`,
      params,
    );
    const q = opts.query?.trim().toLowerCase();
    const limit = opts.limit ?? 50;
    return rows
      .map((r: { data: AgentMemoryRecord }) => r.data)
      .filter(
        (m: AgentMemoryRecord) =>
          !q ||
          m.content.toLowerCase().includes(q) ||
          (m.key ?? "").toLowerCase().includes(q) ||
          (m.category ?? "").toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .slice(0, limit);
  }

  async saveAgentMemory(record: AgentMemoryRecord): Promise<void> {
    if (record.key) {
      await this.getPool().query(
        "DELETE FROM ar_agent_memories WHERE agent_id = $1 AND mem_key = $2 AND id <> $3",
        [record.agentId, record.key, record.id],
      );
    }
    await this.getPool().query(
      `
        INSERT INTO ar_agent_memories (id, agent_id, space_id, mem_key, updated_at, data)
        VALUES ($1, $2, $3, $4, $5, $6::jsonb)
        ON CONFLICT (id) DO UPDATE SET
          updated_at = EXCLUDED.updated_at,
          data = EXCLUDED.data
      `,
      [
        record.id,
        record.agentId,
        record.spaceId ?? null,
        record.key ?? null,
        record.updatedAt,
        JSON.stringify(record),
      ],
    );
  }

  async deleteAgentMemory(memoryId: string): Promise<boolean> {
    const { rowCount } = await this.getPool().query(
      "DELETE FROM ar_agent_memories WHERE id = $1",
      [memoryId],
    );
    return (rowCount ?? 0) > 0;
  }
}
