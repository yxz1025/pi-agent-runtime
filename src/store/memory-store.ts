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
  private readonly spaces = new Map<string, SpaceRecord>();
  private readonly agents = new Map<string, AgentHarnessRecord>();
  private readonly agentVersions = new Map<string, AgentVersionRecord[]>();
  private readonly channels = new Map<string, ChannelRecord>();
  private readonly channelGroups = new Map<string, ChannelGroupRecord>();
  private readonly customTools = new Map<string, CustomToolRecord>();
  private readonly memories = new Map<string, AgentMemoryRecord>();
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
    spaceId?: string;
    agentId?: string;
    limit?: number;
  }): Promise<SessionRecord[]> {
    const items = [...this.sessions.values()]
      .filter((item) => opts?.includeArchived || !item.archived)
      .filter((item) => !opts?.spaceId || item.spaceId === opts.spaceId)
      .filter((item) => !opts?.agentId || item.agentId === opts.agentId)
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

  async listRuns(opts?: {
    sessionId?: string;
    spaceId?: string;
    agentId?: string;
    limit?: number;
  }): Promise<RunRecord[]> {
    const items = [...this.runs.values()]
      .filter((item) => !opts?.sessionId || item.sessionId === opts.sessionId)
      .filter((item) => !opts?.spaceId || item.spaceId === opts.spaceId)
      .filter((item) => !opts?.agentId || item.agentId === opts.agentId)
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

  async listSpaces(): Promise<SpaceRecord[]> {
    return [...this.spaces.values()]
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map(clone);
  }

  async getSpace(spaceId: string): Promise<SpaceRecord | undefined> {
    const found = this.spaces.get(spaceId);
    return found ? clone(found) : undefined;
  }

  async saveSpace(space: SpaceRecord): Promise<void> {
    this.spaces.set(space.id, clone(space));
  }

  async deleteSpace(spaceId: string): Promise<boolean> {
    return this.spaces.delete(spaceId);
  }

  async listAgents(opts?: {
    spaceId?: string;
    status?: string;
    query?: string;
  }): Promise<AgentHarnessRecord[]> {
    const q = opts?.query?.trim().toLowerCase();
    return [...this.agents.values()]
      .map((item) => decryptAgentHarness(clone(item), this.cipher))
      .filter((item) => !opts?.spaceId || item.spaceId === opts.spaceId)
      .filter((item) => !opts?.status || item.status === opts.status)
      .filter(
        (item) =>
          !q ||
          item.name.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getAgent(agentId: string): Promise<AgentHarnessRecord | undefined> {
    const found = this.agents.get(agentId);
    return found ? decryptAgentHarness(clone(found), this.cipher) : undefined;
  }

  async getAgentByApiKeyHash(apiKeyHash: string): Promise<AgentHarnessRecord | undefined> {
    for (const item of this.agents.values()) {
      if (item.apiKeyHash && item.apiKeyHash === apiKeyHash) {
        return decryptAgentHarness(clone(item), this.cipher);
      }
    }
    return undefined;
  }

  async saveAgent(agent: AgentHarnessRecord): Promise<void> {
    this.agents.set(agent.id, encryptAgentHarness(clone(agent), this.cipher));
  }

  async deleteAgent(agentId: string): Promise<boolean> {
    this.agentVersions.delete(agentId);
    return this.agents.delete(agentId);
  }

  async listAgentVersions(agentId: string): Promise<AgentVersionRecord[]> {
    const list = this.agentVersions.get(agentId) ?? [];
    return [...list]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((item) => decryptAgentVersion(clone(item), this.cipher));
  }

  async getAgentVersion(
    agentId: string,
    version: string,
  ): Promise<AgentVersionRecord | undefined> {
    const found = (this.agentVersions.get(agentId) ?? []).find(
      (item) => item.version === version,
    );
    return found ? decryptAgentVersion(clone(found), this.cipher) : undefined;
  }

  async saveAgentVersion(record: AgentVersionRecord): Promise<void> {
    const encrypted = encryptAgentVersion(clone(record), this.cipher);
    const list = this.agentVersions.get(record.agentId) ?? [];
    const idx = list.findIndex((item) => item.version === record.version);
    if (idx >= 0) list[idx] = encrypted;
    else list.push(encrypted);
    this.agentVersions.set(record.agentId, list);
  }

  async deleteAgentVersions(agentId: string): Promise<void> {
    this.agentVersions.delete(agentId);
  }

  async listChannels(): Promise<ChannelRecord[]> {
    return [...this.channels.values()]
      .map((c) => decryptChannel(clone(c), this.cipher))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getChannel(channelId: string): Promise<ChannelRecord | undefined> {
    const found = this.channels.get(channelId);
    return found ? decryptChannel(clone(found), this.cipher) : undefined;
  }

  async saveChannel(channel: ChannelRecord): Promise<void> {
    this.channels.set(channel.id, encryptChannel(clone(channel), this.cipher));
  }

  async deleteChannel(channelId: string): Promise<boolean> {
    await this.deleteChannelGroupsByChannel(channelId);
    return this.channels.delete(channelId);
  }

  async listChannelGroups(channelId: string): Promise<ChannelGroupRecord[]> {
    return [...this.channelGroups.values()]
      .filter((g) => g.channelId === channelId)
      .sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt))
      .map(clone);
  }

  async getChannelGroup(groupId: string): Promise<ChannelGroupRecord | undefined> {
    const found = this.channelGroups.get(groupId);
    return found ? clone(found) : undefined;
  }

  async getChannelGroupByConversation(
    channelId: string,
    conversationId: string,
  ): Promise<ChannelGroupRecord | undefined> {
    for (const g of this.channelGroups.values()) {
      if (g.channelId === channelId && g.conversationId === conversationId) {
        return clone(g);
      }
    }
    return undefined;
  }

  async saveChannelGroup(group: ChannelGroupRecord): Promise<void> {
    this.channelGroups.set(group.id, clone(group));
  }

  async deleteChannelGroup(groupId: string): Promise<boolean> {
    return this.channelGroups.delete(groupId);
  }

  async deleteChannelGroupsByChannel(channelId: string): Promise<void> {
    for (const [id, g] of this.channelGroups.entries()) {
      if (g.channelId === channelId) this.channelGroups.delete(id);
    }
  }

  async listCustomTools(): Promise<CustomToolRecord[]> {
    return [...this.customTools.values()]
      .map((t) => decryptCustomTool(clone(t), this.cipher))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getCustomTool(toolId: string): Promise<CustomToolRecord | undefined> {
    const found = this.customTools.get(toolId);
    return found ? decryptCustomTool(clone(found), this.cipher) : undefined;
  }

  async saveCustomTool(tool: CustomToolRecord): Promise<void> {
    this.customTools.set(tool.id, encryptCustomTool(clone(tool), this.cipher));
  }

  async deleteCustomTool(toolId: string): Promise<boolean> {
    return this.customTools.delete(toolId);
  }

  async listAgentMemories(opts: {
    spaceId?: string;
    agentId?: string;
    query?: string;
    limit?: number;
  }): Promise<AgentMemoryRecord[]> {
    const q = opts.query?.trim().toLowerCase();
    const limit = opts.limit ?? 50;
    return [...this.memories.values()]
      .filter((m) => !opts.spaceId || m.spaceId === opts.spaceId)
      .filter((m) => !opts.agentId || m.agentId === opts.agentId)
      .filter(
        (m) =>
          !q ||
          m.content.toLowerCase().includes(q) ||
          (m.key ?? "").toLowerCase().includes(q) ||
          (m.category ?? "").toLowerCase().includes(q) ||
          m.tags.some((t) => t.toLowerCase().includes(q)),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
      .map(clone);
  }

  async saveAgentMemory(record: AgentMemoryRecord): Promise<void> {
    if (record.key) {
      for (const [id, existing] of this.memories.entries()) {
        if (existing.agentId === record.agentId && existing.key === record.key && id !== record.id) {
          this.memories.delete(id);
        }
      }
    }
    this.memories.set(record.id, clone(record));
  }

  async deleteAgentMemory(memoryId: string): Promise<boolean> {
    return this.memories.delete(memoryId);
  }
}
