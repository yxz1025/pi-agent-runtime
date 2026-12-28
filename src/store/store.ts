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
import type { RuntimeConfig } from "../config.ts";
import { SecretCipher } from "../infra/crypto.ts";
import { MemoryStateStore } from "./memory-store.ts";
import { SqliteStateStore } from "./sqlite-store.ts";
import { PostgresStateStore } from "./postgres-store.ts";

export type ClusterSignalListener = (signal: ClusterSignal) => void;

export interface StateStore {
  init(): Promise<void>;
  close(): Promise<void>;

  // Sessions
  getSession(sessionId: string): Promise<SessionRecord | undefined>;
  saveSession(session: SessionRecord): Promise<void>;
  listSessions(opts?: { includeArchived?: boolean; spaceId?: string; agentId?: string; limit?: number }): Promise<SessionRecord[]>;
  deleteSession(sessionId: string): Promise<boolean>;

  // Session Distributed Lock (prevents concurrent runs mutating the same session across replicas)
  acquireSessionLock(sessionId: string, ownerId: string, ttlMs: number): Promise<boolean>;
  renewSessionLock(sessionId: string, ownerId: string, ttlMs: number): Promise<boolean>;
  releaseSessionLock(sessionId: string, ownerId: string): Promise<void>;

  // Pi SessionManager transcript snapshots (FileEntry[])
  getSessionTranscript(sessionId: string): Promise<unknown[] | undefined>;
  saveSessionTranscript(sessionId: string, entries: unknown[]): Promise<void>;
  deleteSessionTranscript(sessionId: string): Promise<void>;

  // Runs & Distributed Worker Leases
  getRun(runId: string): Promise<RunRecord | undefined>;
  getRunByIdempotencyKey(key: string): Promise<RunRecord | undefined>;
  saveRun(run: RunRecord): Promise<void>;
  listRuns(opts?: { sessionId?: string; spaceId?: string; agentId?: string; limit?: number }): Promise<RunRecord[]>;
  claimRun(runId: string, workerId: string, leaseMs: number): Promise<boolean>;
  renewRunLease(runId: string, workerId: string, leaseMs: number): Promise<void>;
  reclaimExpiredRuns(nowIso: string): Promise<RunRecord[]>;

  // Persistent Run Events (enables cross-instance SSE replay)
  appendRunEvent(event: RuntimeEvent): Promise<void>;
  listRunEvents(runId: string, limit?: number): Promise<RuntimeEvent[]>;

  // Cross-Instance Pub/Sub Signals (PG LISTEN/NOTIFY in postgres; local in memory/sqlite)
  publishSignal(signal: ClusterSignal): Promise<void>;
  subscribeSignals(listener: ClusterSignalListener): () => void;

  // Triggers & Distributed Cron Deduplication
  getTrigger(triggerId: string): Promise<TriggerConfig | undefined>;
  saveTrigger(trigger: TriggerConfig): Promise<void>;
  listTriggers(): Promise<TriggerConfig[]>;
  deleteTrigger(triggerId: string): Promise<boolean>;
  tryAcquireCronSlot(slotKey: string): Promise<boolean>;

  // Shared Skills (multi-instance synced with local read-only skillsDirs)
  listStoredSkills(): Promise<SkillDocument[]>;
  getStoredSkill(name: string): Promise<SkillDocument | undefined>;
  saveStoredSkill(doc: SkillDocument): Promise<void>;
  deleteStoredSkill(name: string): Promise<boolean>;

  // MCP Server Registry (secrets encrypted at rest when cipher enabled)
  getMcpServer(mcpId: string): Promise<McpServerConfig | undefined>;
  saveMcpServer(server: McpServerConfig): Promise<void>;
  listMcpServers(): Promise<McpServerConfig[]>;
  deleteMcpServer(mcpId: string): Promise<boolean>;

  // Model Settings (API keys encrypted at rest when cipher enabled)
  getModelSettings(): Promise<ModelSettings | undefined>;
  saveModelSettings(settings: ModelSettings): Promise<void>;

  // Artifacts Registry
  saveArtifactRecord(record: ArtifactRecord): Promise<void>;
  getArtifactRecord(artifactId: string): Promise<ArtifactRecord | undefined>;
  listRunArtifacts(runId: string): Promise<ArtifactRecord[]>;

  // Spaces
  listSpaces(): Promise<SpaceRecord[]>;
  getSpace(spaceId: string): Promise<SpaceRecord | undefined>;
  saveSpace(space: SpaceRecord): Promise<void>;
  deleteSpace(spaceId: string): Promise<boolean>;

  // Agent Harnesses & Versions
  listAgents(opts?: { spaceId?: string; status?: string; query?: string }): Promise<AgentHarnessRecord[]>;
  getAgent(agentId: string): Promise<AgentHarnessRecord | undefined>;
  getAgentByApiKeyHash(apiKeyHash: string): Promise<AgentHarnessRecord | undefined>;
  saveAgent(agent: AgentHarnessRecord): Promise<void>;
  deleteAgent(agentId: string): Promise<boolean>;

  listAgentVersions(agentId: string): Promise<AgentVersionRecord[]>;
  getAgentVersion(agentId: string, version: string): Promise<AgentVersionRecord | undefined>;
  saveAgentVersion(record: AgentVersionRecord): Promise<void>;
  deleteAgentVersions(agentId: string): Promise<void>;

  // Message Channels & Groups
  listChannels(): Promise<ChannelRecord[]>;
  getChannel(channelId: string): Promise<ChannelRecord | undefined>;
  saveChannel(channel: ChannelRecord): Promise<void>;
  deleteChannel(channelId: string): Promise<boolean>;

  listChannelGroups(channelId: string): Promise<ChannelGroupRecord[]>;
  getChannelGroup(groupId: string): Promise<ChannelGroupRecord | undefined>;
  getChannelGroupByConversation(
    channelId: string,
    conversationId: string,
  ): Promise<ChannelGroupRecord | undefined>;
  saveChannelGroup(group: ChannelGroupRecord): Promise<void>;
  deleteChannelGroup(groupId: string): Promise<boolean>;
  deleteChannelGroupsByChannel(channelId: string): Promise<void>;

  // Online Custom Tools
  listCustomTools(): Promise<CustomToolRecord[]>;
  getCustomTool(toolId: string): Promise<CustomToolRecord | undefined>;
  saveCustomTool(tool: CustomToolRecord): Promise<void>;
  deleteCustomTool(toolId: string): Promise<boolean>;

  // Agent Long-Term Memory
  listAgentMemories(opts: {
    spaceId?: string;
    agentId?: string;
    query?: string;
    limit?: number;
  }): Promise<AgentMemoryRecord[]>;
  saveAgentMemory(record: AgentMemoryRecord): Promise<void>;
  deleteAgentMemory(memoryId: string): Promise<boolean>;
}

export function encryptAgentHarness(
  agent: AgentHarnessRecord,
  cipher: SecretCipher,
): AgentHarnessRecord {
  return {
    ...agent,
    config: {
      ...agent.config,
      envVars: cipher.encryptRecord(agent.config.envVars) ?? {},
    },
  };
}

export function decryptAgentHarness(
  agent: AgentHarnessRecord,
  cipher: SecretCipher,
): AgentHarnessRecord {
  return {
    ...agent,
    config: {
      ...agent.config,
      envVars: cipher.decryptRecord(agent.config.envVars) ?? {},
    },
  };
}

export function encryptAgentVersion(
  record: AgentVersionRecord,
  cipher: SecretCipher,
): AgentVersionRecord {
  return {
    ...record,
    config: {
      ...record.config,
      envVars: cipher.encryptRecord(record.config.envVars) ?? {},
    },
  };
}

export function decryptAgentVersion(
  record: AgentVersionRecord,
  cipher: SecretCipher,
): AgentVersionRecord {
  return {
    ...record,
    config: {
      ...record.config,
      envVars: cipher.decryptRecord(record.config.envVars) ?? {},
    },
  };
}

export function encryptMcpServer(
  server: McpServerConfig,
  cipher: SecretCipher,
): McpServerConfig {
  return {
    ...server,
    headers: cipher.encryptRecord(server.headers),
    env: cipher.encryptRecord(server.env),
  };
}

export function decryptMcpServer(
  server: McpServerConfig,
  cipher: SecretCipher,
): McpServerConfig {
  return {
    ...server,
    headers: cipher.decryptRecord(server.headers),
    env: cipher.decryptRecord(server.env),
  };
}

export function encryptModelSettings(
  settings: ModelSettings,
  cipher: SecretCipher,
): ModelSettings {
  const providers: ModelSettings["providers"] = {};
  for (const [key, item] of Object.entries(settings.providers)) {
    providers[key] = {
      ...item,
      ...(item.apiKey ? { apiKey: cipher.encrypt(item.apiKey) } : {}),
    };
  }
  return { ...settings, providers };
}

export function decryptModelSettings(
  settings: ModelSettings,
  cipher: SecretCipher,
): ModelSettings {
  const providers: ModelSettings["providers"] = {};
  for (const [key, item] of Object.entries(settings.providers)) {
    providers[key] = {
      ...item,
      ...(item.apiKey ? { apiKey: cipher.decrypt(item.apiKey) } : {}),
    };
  }
  return { ...settings, providers };
}

export function encryptChannel(
  channel: ChannelRecord,
  cipher: SecretCipher,
): ChannelRecord {
  return {
    ...channel,
    credentials: {
      clientId: channel.credentials.clientId,
      clientSecret: channel.credentials.clientSecret
        ? cipher.encrypt(channel.credentials.clientSecret)
        : "",
    },
  };
}

export function decryptChannel(
  channel: ChannelRecord,
  cipher: SecretCipher,
): ChannelRecord {
  return {
    ...channel,
    credentials: {
      clientId: channel.credentials.clientId,
      clientSecret: channel.credentials.clientSecret
        ? cipher.decrypt(channel.credentials.clientSecret)
        : "",
    },
  };
}

export function encryptCustomTool(
  tool: CustomToolRecord,
  cipher: SecretCipher,
): CustomToolRecord {
  if (!tool.http?.headers) return tool;
  return {
    ...tool,
    http: {
      ...tool.http,
      headers: cipher.encryptRecord(tool.http.headers),
    },
  };
}

export function decryptCustomTool(
  tool: CustomToolRecord,
  cipher: SecretCipher,
): CustomToolRecord {
  if (!tool.http?.headers) return tool;
  return {
    ...tool,
    http: {
      ...tool.http,
      headers: cipher.decryptRecord(tool.http.headers),
    },
  };
}

export function createStateStore(
  config: RuntimeConfig["store"],
  encryptionKey?: string,
): StateStore {
  const cipher = new SecretCipher(encryptionKey);
  if (config.type === "memory") {
    return new MemoryStateStore(cipher);
  }
  if (config.type === "sqlite") {
    return new SqliteStateStore(config.dataDir, cipher);
  }
  if (config.type === "postgres") {
    if (!config.databaseUrl) {
      throw new Error("DATABASE_URL is required when STORE_TYPE=postgres");
    }
    return new PostgresStateStore(config.databaseUrl, cipher);
  }
  throw new Error(`Unsupported STORE_TYPE: ${String(config.type)}`);
}
