import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createArtifactStore,
  type ArtifactStore,
} from "../artifacts/artifact-store.ts";
import { ChannelManager } from "../channels/channel-manager.ts";
import { loadConfig, type RuntimeConfig } from "../config.ts";
import { RuntimeEventBus } from "../events/event-bus.ts";
import { probeMcpServer } from "../mcp/mcp-client.ts";
import {
  BUILTIN_MCP_CATALOG,
  buildBuiltinMcpServerConfig,
  buildBuiltinMcpStatus,
  type BuiltinMcpId,
  type BuiltinMcpStatusItem,
} from "../mcp/builtin-mcps.ts";
import { McpRegistry, sanitizeMcpServer } from "../mcp/mcp-registry.ts";
import { SandboxManager } from "../sandbox/sandbox-manager.ts";
import { SkillRegistry } from "../skills/skill-registry.ts";
import { createStateStore, type StateStore } from "../store/store.ts";
import { CronScheduler } from "../triggers/cron-scheduler.ts";
import { TriggerRegistry } from "../triggers/trigger-registry.ts";
import { executeCustomTool } from "../tools/custom-tool-runner.ts";
import type {
  AgentHarnessConfigSnapshot,
  AgentHarnessRecord,
  AgentHarnessStatus,
  AgentResourceSpec,
  AgentVersionRecord,
  ApproveRunInput,
  ArtifactRecord,
  BuiltinToolName,
  ChannelGroupRecord,
  ChannelRecord,
  CompactionSummary,
  ContextBudgetEstimate,
  CreateAgentInput,
  CreateChannelInput,
  CreateCustomToolInput,
  CreateSessionInput,
  CreateSpaceInput,
  CustomToolRecord,
  HostTool,
  InstallSkillPackageInput,
  McpServerConfig,
  ModelSettings,
  ResumeRunInput,
  RunRecord,
  SanitizedAgentHarnessConfigSnapshot,
  SanitizedAgentHarnessRecord,
  SanitizedChannelRecord,
  SanitizedCustomToolRecord,
  SanitizedModelProviderSetting,
  SanitizedModelSettings,
  SessionRecord,
  SkillDocument,
  SpaceRecord,
  StartRunInput,
  UpdateAgentInput,
  UpdateChannelGroupInput,
  UpdateChannelInput,
  UpdateCustomToolInput,
  UpdateModelSettingsInput,
} from "../types.ts";
import { RunExecutor } from "./executor.ts";
import { SKILL_CANDIDATE_CATEGORY } from "./memory-distiller.ts";
import {
  fetchProviderModelCatalog,
  type CatalogModelItem,
} from "./model-catalog.ts";
import { BUILTIN_MODEL_PRESETS } from "./model-presets.ts";

const DEFAULT_BUILTIN_TOOLS: BuiltinToolName[] = [
  "http_request",
  "dispatch_webhook",
  "wait_external_task",
  "read_skill",
  "web_search",
  "web_fetch",
  "memory_write",
  "memory_recall",
  "consult_agent",
  "subagent",
];

export const DEFAULT_SPACE_ID = "space_default";
const DEFAULT_HARNESS_VERSION = "20261223";

function hashApiKey(rawKey: string): string {
  return createHash("sha256").update(rawKey, "utf-8").digest("hex");
}

function generateAgentApiKey(): {
  rawKey: string;
  hash: string;
  preview: string;
} {
  const token = randomBytes(24).toString("hex");
  const rawKey = `ar_ag_${token}`;
  return {
    rawKey,
    hash: hashApiKey(rawKey),
    preview: `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`,
  };
}

function maskEnvValue(value: string): string {
  if (!value) return "";
  if (value.length <= 6) return "••••••";
  return `${value.slice(0, 2)}••••${value.slice(-2)}`;
}

function sanitizeAgentConfig(
  config: AgentHarnessConfigSnapshot,
): SanitizedAgentHarnessConfigSnapshot {
  const masked: Record<string, string> = {};
  const keys = Object.keys(config.envVars ?? {});
  for (const key of keys) {
    masked[key] = maskEnvValue(config.envVars[key] ?? "");
  }
  return {
    ...config,
    envVars: masked,
    envVarKeys: keys,
  };
}

function sanitizeAgentRecord(
  agent: AgentHarnessRecord,
): SanitizedAgentHarnessRecord {
  const { apiKeyHash, config, ...rest } = agent;
  return {
    ...rest,
    config: sanitizeAgentConfig(config),
    hasApiKey: Boolean(apiKeyHash),
  };
}

function defaultAgentResources(
  partial?: Partial<AgentResourceSpec>,
): AgentResourceSpec {
  return {
    cpu: partial?.cpu?.trim() || "1核",
    memoryMb:
      typeof partial?.memoryMb === "number" && partial.memoryMb > 0
        ? partial.memoryMb
        : 2048,
    maxConcurrentSessions:
      typeof partial?.maxConcurrentSessions === "number" &&
      partial.maxConcurrentSessions > 0
        ? partial.maxConcurrentSessions
        : 5,
    sessionTtlSec:
      typeof partial?.sessionTtlSec === "number" && partial.sessionTtlSec > 0
        ? partial.sessionTtlSec
        : 3600,
    sandboxEnabled: Boolean(partial?.sandboxEnabled),
    sandboxImage: partial?.sandboxImage?.trim() || undefined,
    networkPolicy: partial?.networkPolicy === "bridge" ? "bridge" : "none",
  };
}

function parseVersionNumber(version: string): number {
  const m = version.match(/^v(\d+)$/i);
  return m ? Number(m[1]) : 1;
}

export class AgentRuntime {
  readonly config: RuntimeConfig;
  readonly store: StateStore;
  readonly artifacts: ArtifactStore;
  readonly sandbox: SandboxManager;
  readonly skills: SkillRegistry;
  readonly mcps: McpRegistry;
  readonly events: RuntimeEventBus;
  readonly triggers: TriggerRegistry;
  readonly channels: ChannelManager;
  private readonly executor: RunExecutor;
  private readonly cronScheduler: CronScheduler;
  private readonly hostTools = new Map<string, HostTool>();
  private unsubscribeClusterSignals: (() => void) | undefined;
  private zombieReclaimTimer: NodeJS.Timeout | undefined;
  private sessionTtlSweeperTimer: NodeJS.Timeout | undefined;

  constructor(config: RuntimeConfig, customStore?: StateStore) {
    this.config = config;
    this.store =
      customStore ?? createStateStore(config.store, config.encryptionKey);
    this.artifacts = createArtifactStore(config.artifactStore);
    this.sandbox = new SandboxManager(
      config.sandbox,
      this.store,
      this.artifacts,
    );
    this.skills = new SkillRegistry(config.skillsDirs, this.store);
    this.mcps = new McpRegistry(this.store, config.mcpConfigPath);
    this.events = new RuntimeEventBus();
    this.executor = new RunExecutor(
      this.config,
      this.store,
      this.skills,
      this.mcps,
      this.events,
      () => [...this.hostTools.values()],
      this.sandbox,
      this.artifacts,
    );
    this.triggers = new TriggerRegistry(
      this.store,
      (input) =>
        input.agentId
          ? this.startAgentRun(input.agentId, input)
          : this.startRun(input),
      (trigger, run) => {
        void this.watchTriggerRunForDelivery(trigger, run).catch(() => {});
      },
    );
    this.channels = new ChannelManager(
      this.store,
      this.events,
      {
        startAgentRun: (agentId, input) => this.startAgentRun(agentId, input),
        compactSession: (sessionId, instructions) =>
          this.compactSession(sessionId, instructions),
      },
      this.config.instanceId,
    );
    this.cronScheduler = new CronScheduler(this.triggers, this.store);
  }

  async init(): Promise<void> {
    await this.store.init();
    await this.ensureDefaultSpace();
    this.events.attachStore(this.store);
    await this.skills.reloadAsync();
    await this.mcps.init();
    this.sandbox.start();

    // Listen to cross-instance cancel and skills_reload signals
    this.unsubscribeClusterSignals = this.store.subscribeSignals((signal) => {
      if (signal.type === "run_cancel") {
        this.executor.abortLocalRun(signal.runId);
      } else if (signal.type === "skills_reload") {
        void this.skills.reloadAsync().catch(() => {});
      }
    });

    // Periodic sweep to reclaim runs whose worker pod crashed/restarted
    await this.executor.reclaimExpiredRuns().catch(() => {});
    this.zombieReclaimTimer = setInterval(() => {
      void this.executor.reclaimExpiredRuns().catch(() => {});
    }, Math.max(10_000, Math.floor(this.config.runLeaseMs / 2)));
    this.zombieReclaimTimer.unref?.();

    // Periodic sweep to archive sessions exceeding their Agent's sessionTtlSec
    this.sessionTtlSweeperTimer = setInterval(() => {
      void this.reclaimExpiredSessions().catch(() => {});
    }, 5 * 60_000);
    this.sessionTtlSweeperTimer.unref?.();

    if (this.config.enableCronScheduler) {
      this.cronScheduler.start();
    }
    await this.channels.init().catch(() => {});
  }

  async close(): Promise<void> {
    await this.channels.close().catch(() => {});
    this.cronScheduler.stop();
    if (this.zombieReclaimTimer) {
      clearInterval(this.zombieReclaimTimer);
      this.zombieReclaimTimer = undefined;
    }
    if (this.sessionTtlSweeperTimer) {
      clearInterval(this.sessionTtlSweeperTimer);
      this.sessionTtlSweeperTimer = undefined;
    }
    this.unsubscribeClusterSignals?.();
    this.unsubscribeClusterSignals = undefined;
    this.events.detachStore();
    await this.sandbox.close();
    await this.store.close();
  }

  /** Register a custom host-provided tool when embedding agent-runtime as an SDK. */
  registerTool(tool: HostTool): void {
    this.hostTools.set(tool.name, tool);
  }

  unregisterTool(name: string): boolean {
    return this.hostTools.delete(name);
  }

  // ===== Spaces =====

  private async ensureDefaultSpace(): Promise<void> {
    const spaces = await this.store.listSpaces();
    if (spaces.length === 0) {
      const now = new Date().toISOString();
      await this.store.saveSpace({
        id: DEFAULT_SPACE_ID,
        slug: "demo-space",
        name: "demo-space",
        description: "默认工作空间",
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  async listSpaces(): Promise<SpaceRecord[]> {
    return this.store.listSpaces();
  }

  async getSpace(spaceId: string): Promise<SpaceRecord | undefined> {
    return this.store.getSpace(spaceId);
  }

  async createSpace(input: CreateSpaceInput): Promise<SpaceRecord> {
    const name = input.name?.trim();
    if (!name) throw new Error("Space name is required.");
    const slug = (
      input.slug?.trim() ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, "-")
        .replace(/^-+|-+$/g, "") ||
      `space-${randomBytes(3).toString("hex")}`
    ).slice(0, 48);
    const now = new Date().toISOString();
    const record: SpaceRecord = {
      id: `space_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      slug,
      name,
      description: input.description?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };
    await this.store.saveSpace(record);
    return record;
  }

  async deleteSpace(spaceId: string): Promise<boolean> {
    if (spaceId === DEFAULT_SPACE_ID) {
      throw new Error("Default space cannot be deleted.");
    }
    const agents = await this.store.listAgents({ spaceId });
    if (agents.length > 0) {
      throw new Error(
        `Space "${spaceId}" still contains ${agents.length} agent(s). Delete or move them first.`,
      );
    }
    return this.store.deleteSpace(spaceId);
  }

  // ===== Agent Harnesses =====

  async listAgents(opts?: {
    spaceId?: string;
    status?: AgentHarnessStatus;
    search?: string;
  }): Promise<{
    items: SanitizedAgentHarnessRecord[];
    stats: { total: number; healthy: number; error: number; stopped: number };
  }> {
    const allInSpace = await this.store.listAgents({ spaceId: opts?.spaceId });
    const stats = {
      total: allInSpace.length,
      healthy: allInSpace.filter((a) => a.status === "healthy").length,
      error: allInSpace.filter((a) => a.status === "error").length,
      stopped: allInSpace.filter((a) => a.status === "stopped").length,
    };
    const filtered =
      opts?.status || opts?.search
        ? await this.store.listAgents(opts)
        : allInSpace;
    return {
      items: filtered.map(sanitizeAgentRecord),
      stats,
    };
  }

  async getAgent(agentId: string): Promise<AgentHarnessRecord | undefined> {
    return this.store.getAgent(agentId);
  }

  async getSanitizedAgent(
    agentId: string,
  ): Promise<SanitizedAgentHarnessRecord | undefined> {
    const agent = await this.store.getAgent(agentId);
    return agent ? sanitizeAgentRecord(agent) : undefined;
  }

  async createAgent(
    input: CreateAgentInput,
  ): Promise<{ agent: SanitizedAgentHarnessRecord; apiKey: string }> {
    const name = input.name?.trim();
    if (!name) throw new Error("Agent name is required.");

    let spaceId = input.spaceId?.trim() || DEFAULT_SPACE_ID;
    const space = await this.store.getSpace(spaceId);
    if (!space) {
      const spaces = await this.store.listSpaces();
      spaceId = spaces[0]?.id ?? DEFAULT_SPACE_ID;
    }

    const modelSettings = await this.getModelSettings();
    const now = new Date().toISOString();
    const agentId = `agent-${randomBytes(12).toString("hex")}`;
    const keyInfo = generateAgentApiKey();

    const config: AgentHarnessConfigSnapshot = {
      modelProvider:
        input.modelProvider?.trim() || modelSettings.defaultProvider,
      modelId: input.modelId?.trim() || modelSettings.defaultModelId,
      thinkingLevel: input.thinkingLevel ?? "medium",
      systemPrompt: input.systemPrompt ?? "",
      skillNames: Array.isArray(input.skillNames) ? input.skillNames : [],
      mcpServerIds: Array.isArray(input.mcpServerIds) ? input.mcpServerIds : [],
      customToolIds: Array.isArray(input.customToolIds) ? input.customToolIds : [],
      builtinTools:
        Array.isArray(input.builtinTools) && input.builtinTools.length > 0
          ? input.builtinTools
          : DEFAULT_BUILTIN_TOOLS,
      toolPolicy: input.toolPolicy ?? { default: "allow" },
      envVars: input.envVars ? { ...input.envVars } : {},
      resources: defaultAgentResources(input.resources),
      contextPolicy: input.contextPolicy ?? { autoCompact: true },
    };

    const record: AgentHarnessRecord = {
      id: agentId,
      spaceId,
      name,
      description: input.description?.trim() || "",
      status: "healthy",
      deploymentMode: "managed",
      harnessType: "pi-harness",
      harnessVersion: DEFAULT_HARNESS_VERSION,
      activeVersion: "v1",
      config,
      apiKeyHash: keyInfo.hash,
      apiKeyPreview: keyInfo.preview,
      createdAt: now,
      updatedAt: now,
    };

    const v1: AgentVersionRecord = {
      id: `ver_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      agentId,
      version: "v1",
      config,
      changeNote: "Initial version",
      createdAt: now,
    };

    await this.store.saveAgent(record);
    await this.store.saveAgentVersion(v1);

    return {
      agent: sanitizeAgentRecord(record),
      apiKey: keyInfo.rawKey,
    };
  }

  async updateAgent(
    agentId: string,
    input: UpdateAgentInput,
  ): Promise<SanitizedAgentHarnessRecord> {
    const existing = await this.store.getAgent(agentId);
    if (!existing) throw new Error(`Agent "${agentId}" not found.`);

    const mergedEnvVars: Record<string, string> = {
      ...(existing.config.envVars ?? {}),
    };
    if (Array.isArray(input.clearEnvVarKeys)) {
      for (const k of input.clearEnvVarKeys) {
        delete mergedEnvVars[k];
      }
    }
    if (input.envVars) {
      for (const [k, v] of Object.entries(input.envVars)) {
        if (!k.trim()) continue;
        // Skip masked placeholder values coming back untouched from UI
        if (v.includes("••••")) continue;
        mergedEnvVars[k.trim()] = v;
      }
    }

    const nextConfig: AgentHarnessConfigSnapshot = {
      modelProvider:
        input.modelProvider !== undefined
          ? input.modelProvider.trim() || undefined
          : existing.config.modelProvider,
      modelId:
        input.modelId !== undefined
          ? input.modelId.trim() || undefined
          : existing.config.modelId,
      thinkingLevel: input.thinkingLevel ?? existing.config.thinkingLevel,
      systemPrompt:
        input.systemPrompt !== undefined
          ? input.systemPrompt
          : existing.config.systemPrompt,
      skillNames:
        input.skillNames !== undefined
          ? input.skillNames
          : existing.config.skillNames,
      mcpServerIds:
        input.mcpServerIds !== undefined
          ? input.mcpServerIds
          : existing.config.mcpServerIds,
      customToolIds:
        input.customToolIds !== undefined
          ? input.customToolIds
          : existing.config.customToolIds ?? [],
      builtinTools:
        input.builtinTools !== undefined
          ? input.builtinTools
          : existing.config.builtinTools,
      toolPolicy: input.toolPolicy ?? existing.config.toolPolicy,
      envVars: mergedEnvVars,
      resources: input.resources
        ? defaultAgentResources({
            ...existing.config.resources,
            ...input.resources,
          })
        : existing.config.resources,
      contextPolicy: input.contextPolicy ?? existing.config.contextPolicy,
    };

    const now = new Date().toISOString();
    let nextVersion = existing.activeVersion;

    if (input.publishNewVersion !== false) {
      const versions = await this.store.listAgentVersions(agentId);
      const maxVer = versions.reduce(
        (acc, v) => Math.max(acc, parseVersionNumber(v.version)),
        parseVersionNumber(existing.activeVersion),
      );
      nextVersion = `v${maxVer + 1}`;
      await this.store.saveAgentVersion({
        id: `ver_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        agentId,
        version: nextVersion,
        config: nextConfig,
        changeNote: input.changeNote?.trim() || "Updated configuration",
        createdAt: now,
      });
    }

    const updated: AgentHarnessRecord = {
      ...existing,
      name: input.name !== undefined ? input.name.trim() || existing.name : existing.name,
      description:
        input.description !== undefined
          ? input.description.trim()
          : existing.description,
      status: input.status ?? existing.status,
      activeVersion: nextVersion,
      config: nextConfig,
      updatedAt: now,
    };

    await this.store.saveAgent(updated);
    return sanitizeAgentRecord(updated);
  }

  async deleteAgent(agentId: string): Promise<boolean> {
    // Unbind any message channels currently bound to this agent
    const allChannels = await this.store.listChannels();
    for (const ch of allChannels) {
      if (ch.boundAgentId === agentId) {
        ch.boundAgentId = undefined;
        ch.updatedAt = new Date().toISOString();
        await this.store.saveChannel(ch);
        await this.channels.stopChannel(ch.id);
      }
    }
    await this.store.deleteAgentVersions(agentId);
    return this.store.deleteAgent(agentId);
  }

  async listAgentVersions(agentId: string): Promise<
    Array<{
      id: string;
      agentId: string;
      version: string;
      config: SanitizedAgentHarnessConfigSnapshot;
      changeNote?: string;
      createdAt: string;
    }>
  > {
    const versions = await this.store.listAgentVersions(agentId);
    return versions.map((v) => ({
      ...v,
      config: sanitizeAgentConfig(v.config),
    }));
  }

  async activateAgentVersion(
    agentId: string,
    version: string,
  ): Promise<SanitizedAgentHarnessRecord> {
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);
    const target = await this.store.getAgentVersion(agentId, version);
    if (!target) {
      throw new Error(`Version "${version}" not found for agent "${agentId}".`);
    }
    const updated: AgentHarnessRecord = {
      ...agent,
      activeVersion: target.version,
      config: target.config,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveAgent(updated);
    return sanitizeAgentRecord(updated);
  }

  async rotateAgentApiKey(
    agentId: string,
  ): Promise<{ agent: SanitizedAgentHarnessRecord; apiKey: string }> {
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);
    const keyInfo = generateAgentApiKey();
    const updated: AgentHarnessRecord = {
      ...agent,
      apiKeyHash: keyInfo.hash,
      apiKeyPreview: keyInfo.preview,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveAgent(updated);
    return {
      agent: sanitizeAgentRecord(updated),
      apiKey: keyInfo.rawKey,
    };
  }

  async authenticateAgentApiKey(
    rawKey: string,
  ): Promise<AgentHarnessRecord | undefined> {
    if (!rawKey) return undefined;
    return this.store.getAgentByApiKeyHash(hashApiKey(rawKey));
  }

  async startAgentRun(
    agentId: string,
    input: StartRunInput,
  ): Promise<RunRecord> {
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);
    if (agent.status === "stopped") {
      throw new Error(`Agent "${agent.name}" is currently stopped.`);
    }

    const cfg = agent.config;
    const res = cfg.resources;

    // Enforce maxConcurrentSessions when creating a brand-new session
    if (!input.sessionId && res.maxConcurrentSessions > 0) {
      const activeRuns = await this.store.listRuns({
        agentId: agent.id,
        limit: 200,
      });
      const runningSessions = new Set(
        activeRuns
          .filter(
            (r) =>
              r.status === "queued" ||
              r.status === "running" ||
              r.status === "waiting_approval" ||
              r.status === "waiting_external",
          )
          .map((r) => r.sessionId),
      );
      if (runningSessions.size >= res.maxConcurrentSessions) {
        throw new Error(
          `Agent "${agent.name}" reached max concurrent sessions (${res.maxConcurrentSessions}).`,
        );
      }
    }

    const mergedRunInput: StartRunInput = {
      ...input,
      spaceId: agent.spaceId,
      agentId: agent.id,
      agentVersion: agent.activeVersion,
      agent: {
        provider: cfg.modelProvider,
        model: cfg.modelId,
        thinkingLevel: cfg.thinkingLevel,
        systemPrompt: cfg.systemPrompt,
        ...(input.agent ?? {}),
      },
      skills: input.skills ?? cfg.skillNames,
      mcpServers: input.mcpServers ?? cfg.mcpServerIds,
      customTools: input.customTools ?? cfg.customToolIds ?? [],
      builtinTools: input.builtinTools ?? cfg.builtinTools,
      toolPolicy: input.toolPolicy ?? cfg.toolPolicy,
      contextPolicy: input.contextPolicy ?? cfg.contextPolicy,
      sandbox: input.sandbox ?? {
        enabled: res.sandboxEnabled,
        image: res.sandboxImage,
        network: res.networkPolicy,
        env: cfg.envVars,
      },
      metadata: {
        ...(input.metadata ?? {}),
        agentName: agent.name,
        agentVersion: agent.activeVersion,
      },
    };

    return this.startRun(mergedRunInput);
  }

  // ===== Sessions =====

  async createSession(input: CreateSessionInput = {}): Promise<SessionRecord> {
    const now = new Date().toISOString();
    const session: SessionRecord = {
      id: input.sessionId ?? `sess_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
      spaceId: input.spaceId,
      agentId: input.agentId,
      agentVersion: input.agentVersion,
      createdAt: now,
      updatedAt: now,
      archived: false,
      agent: input.agent ?? {},
      contextPolicy: input.contextPolicy ?? { autoCompact: true },
      sandbox: input.sandbox,
      skills: input.skills ?? [],
      mcpServers: input.mcpServers ?? [],
      customTools: input.customTools ?? [],
      builtinTools: input.builtinTools ?? DEFAULT_BUILTIN_TOOLS,
      toolPolicy: input.toolPolicy ?? { default: "allow" },
      metadata: input.metadata,
      stats: {
        runCount: 0,
        compactionCount: 0,
        totalInputTokens: 0,
        totalOutputTokens: 0,
      },
    };
    await this.store.saveSession(session);
    return session;
  }

  async getSession(sessionId: string): Promise<SessionRecord | undefined> {
    return this.store.getSession(sessionId);
  }

  async listSessions(opts?: {
    includeArchived?: boolean;
    limit?: number;
    spaceId?: string;
    agentId?: string;
  }): Promise<SessionRecord[]> {
    return this.store.listSessions(opts);
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    return this.store.deleteSession(sessionId);
  }

  async inspectSessionContext(sessionId: string): Promise<ContextBudgetEstimate> {
    return this.executor.inspectSessionContext(sessionId);
  }

  async compactSession(
    sessionId: string,
    instructions?: string,
  ): Promise<CompactionSummary> {
    return this.executor.compactSession(sessionId, instructions);
  }

  // ===== Runs =====

  async startRun(input: StartRunInput): Promise<RunRecord> {
    return this.executor.startRun(input);
  }

  async getRun(runId: string): Promise<RunRecord | undefined> {
    return this.store.getRun(runId);
  }

  async listRuns(opts?: {
    sessionId?: string;
    spaceId?: string;
    agentId?: string;
    limit?: number;
  }): Promise<RunRecord[]> {
    return this.store.listRuns(opts);
  }

  async approveRun(runId: string, decision: ApproveRunInput): Promise<RunRecord> {
    return this.executor.approveRun(runId, decision);
  }

  async resumeRun(runId: string, payload: ResumeRunInput): Promise<RunRecord> {
    return this.executor.resumeRun(runId, payload);
  }

  async cancelRun(runId: string): Promise<RunRecord> {
    return this.executor.cancelRun(runId);
  }

  async reclaimExpiredSessions(): Promise<number> {
    const agents = await this.store.listAgents();
    const nowMs = Date.now();
    let archivedCount = 0;
    for (const agent of agents) {
      const ttlSec = agent.config.resources.sessionTtlSec;
      if (!ttlSec || ttlSec <= 0) continue;
      const sessions = await this.store.listSessions({
        agentId: agent.id,
        includeArchived: false,
        limit: 500,
      });
      for (const sess of sessions) {
        const updatedMs = Date.parse(sess.updatedAt);
        if (Number.isFinite(updatedMs) && nowMs - updatedMs >= ttlSec * 1000) {
          sess.archived = true;
          sess.updatedAt = new Date(nowMs).toISOString();
          await this.store.saveSession(sess);
          await this.sandbox.destroySandbox(sess.id).catch(() => {});
          archivedCount++;
        }
      }
    }
    return archivedCount;
  }

  // ===== MCP Health =====

  async listSanitizedMcpServers(spaceId?: string) {
    const servers = await this.mcps.list();
    return servers
      .filter((s) => !spaceId || !s.spaceId || s.spaceId === spaceId)
      .map(sanitizeMcpServer);
  }

  async upsertMcpServer(server: McpServerConfig): Promise<void> {
    await this.mcps.upsert(server);
  }

  async probeMcpServer(mcpId: string) {
    const server = await this.mcps.get(mcpId);
    if (!server) throw new Error(`MCP server "${mcpId}" not found.`);
    return probeMcpServer(server, {
      stdioEnabled: this.config.mcpStdioEnabled,
      stdioAllowedCommands: this.config.mcpStdioAllowedCommands,
    });
  }

  async listBuiltinMcps(): Promise<BuiltinMcpStatusItem[]> {
    const ids = Object.keys(BUILTIN_MCP_CATALOG) as BuiltinMcpId[];
    const results: BuiltinMcpStatusItem[] = [];
    for (const id of ids) {
      const existing = await this.mcps.get(id);
      results.push(buildBuiltinMcpStatus(id, existing));
    }
    return results;
  }

  async configureBuiltinMcp(
    id: BuiltinMcpId,
    values: Record<string, unknown>,
  ): Promise<BuiltinMcpStatusItem> {
    if (!Object.prototype.hasOwnProperty.call(BUILTIN_MCP_CATALOG, id)) {
      throw new Error(`Unknown built-in MCP "${id}".`);
    }
    const existing = await this.mcps.get(id);
    const server = buildBuiltinMcpServerConfig(id, values, existing);
    await this.mcps.upsert(server);
    return buildBuiltinMcpStatus(id, server);
  }

  // ===== Model Settings =====

  async getModelSettings(): Promise<ModelSettings> {
    const saved = await this.store.getModelSettings();
    if (saved) return saved;
    return {
      defaultProvider: this.config.defaultModel.provider,
      defaultModelId: this.config.defaultModel.modelId,
      providers: {},
      updatedAt: new Date(0).toISOString(),
    };
  }

  async getSanitizedModelSettings(spaceId?: string): Promise<
    SanitizedModelSettings & { presets: typeof BUILTIN_MODEL_PRESETS }
  > {
    const raw = await this.getModelSettings();
    const providers: Record<string, SanitizedModelProviderSetting> = {};
    for (const [key, item] of Object.entries(raw.providers)) {
      if (spaceId && item.spaceId && item.spaceId !== spaceId) continue;
      const { apiKey, ...rest } = item;
      providers[key] = { ...rest, hasApiKey: Boolean(apiKey) };
    }
    return {
      defaultProvider: raw.defaultProvider,
      defaultModelId: raw.defaultModelId,
      providers,
      presets: BUILTIN_MODEL_PRESETS,
      updatedAt: raw.updatedAt,
    };
  }

  async updateModelSettings(
    input: UpdateModelSettingsInput,
  ): Promise<SanitizedModelSettings> {
    const current = await this.getModelSettings();
    const nextProviders: ModelSettings["providers"] = { ...current.providers };

    if (input.providers) {
      for (const [key, incoming] of Object.entries(input.providers)) {
        const prev = current.providers[key];
        const { clearApiKey, apiKey, ...rest } = incoming;
        const resolvedApiKey = clearApiKey
          ? undefined
          : apiKey !== undefined && apiKey !== ""
          ? apiKey
          : prev?.apiKey;
        nextProviders[key] = {
          ...prev,
          ...rest,
          provider: rest.provider || key,
          ...(resolvedApiKey ? { apiKey: resolvedApiKey } : {}),
        };
      }
    }

    const updated: ModelSettings = {
      defaultProvider: input.defaultProvider?.trim() || current.defaultProvider,
      defaultModelId: input.defaultModelId?.trim() || current.defaultModelId,
      providers: nextProviders,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveModelSettings(updated);
    return this.getSanitizedModelSettings();
  }

  async fetchModelCatalog(input: {
    provider: string;
    baseUrl?: string;
    apiKey?: string;
    persist?: boolean;
  }): Promise<{ provider: string; models: CatalogModelItem[]; sourceUrl: string }> {
    const provider = input.provider?.trim();
    if (!provider) throw new Error("provider is required.");
    const current = await this.getModelSettings();
    const saved = current.providers[provider];

    const envKey =
      provider === "anthropic"
        ? this.config.providerKeys.anthropicApiKey
        : provider === "deepseek"
        ? this.config.providerKeys.deepseekApiKey
        : provider === "openai"
        ? this.config.providerKeys.openaiApiKey
        : undefined;

    const resolvedApiKey = input.apiKey?.trim() || saved?.apiKey || envKey;
    const resolvedBaseUrl = input.baseUrl?.trim() || saved?.baseUrl;

    const result = await fetchProviderModelCatalog({
      provider,
      baseUrl: resolvedBaseUrl,
      apiKey: resolvedApiKey,
    });

    if (input.persist && result.models.length > 0) {
      const modelIds = result.models.map((m) => m.id);
      await this.updateModelSettings({
        providers: {
          [provider]: {
            provider,
            baseUrl: resolvedBaseUrl,
            defaultModel: saved?.defaultModel || modelIds[0],
            models: modelIds,
            contextWindow: saved?.contextWindow,
            maxOutputTokens: saved?.maxOutputTokens,
            ...(input.apiKey?.trim() ? { apiKey: input.apiKey.trim() } : {}),
          },
        },
      });
    }

    return result;
  }

  // ===== Skill Packages, Artifacts & Sandboxes =====

  async installSkillPackage(
    name: string,
    input: InstallSkillPackageInput,
  ): Promise<SkillDocument> {
    return this.skills.installPackageAsync(name, input, this.artifacts);
  }

  async getArtifactDownload(
    artifactId: string,
  ): Promise<{ record: ArtifactRecord; data: Buffer } | undefined> {
    const record = await this.store.getArtifactRecord(artifactId);
    if (!record) return undefined;
    const data = await this.artifacts.get(record.storageKey);
    if (!data) return undefined;
    return { record, data };
  }

  async listSandboxes() {
    return this.sandbox.listSandboxes();
  }

  async destroySandbox(sessionId: string): Promise<void> {
    await this.sandbox.destroySandbox(sessionId);
  }

  // ===== Message Channels & Group Management =====

  private async sanitizeChannel(
    channel: ChannelRecord,
  ): Promise<SanitizedChannelRecord> {
    const { credentials, ...rest } = channel;
    const live = this.channels.getStatus(channel.id);
    const groups = await this.store.listChannelGroups(channel.id);
    let boundAgentName: string | undefined;
    if (channel.boundAgentId) {
      const ag = await this.store.getAgent(channel.boundAgentId);
      boundAgentName = ag?.name;
    }
    return {
      ...rest,
      credentials: {
        clientId: credentials.clientId,
        hasSecret: Boolean(credentials.clientSecret),
      },
      connectionStatus: live.status,
      lastError: live.lastError,
      boundAgentName,
      groupCount: groups.length,
    };
  }

  async listChannels(spaceId?: string): Promise<SanitizedChannelRecord[]> {
    const raw = await this.store.listChannels();
    const filtered = raw.filter(
      (c) => !spaceId || !c.spaceId || c.spaceId === spaceId,
    );
    return Promise.all(filtered.map((c) => this.sanitizeChannel(c)));
  }

  async createChannel(
    input: CreateChannelInput,
  ): Promise<SanitizedChannelRecord> {
    const name = input.name?.trim();
    if (!name) throw new Error("请填写消息通道名称");
    const clientId = input.credentials?.clientId?.trim();
    const clientSecret = input.credentials?.clientSecret?.trim();
    if (!clientId || !clientSecret) {
      throw new Error("请填写钉钉 App Key 和 App Secret");
    }
    const now = new Date().toISOString();
    const record: ChannelRecord = {
      id: `ch_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      spaceId: input.spaceId?.trim() || undefined,
      type: input.type ?? "dingtalk",
      name,
      description: input.description?.trim() || undefined,
      enabled: input.enabled !== false,
      credentials: { clientId, clientSecret },
      config: {
        cardTemplateId: input.config?.cardTemplateId?.trim() || undefined,
        cardContentKey: input.config?.cardContentKey?.trim() || "content",
        allowedConversationIds: input.config?.allowedConversationIds?.filter(Boolean),
        allowedSenderIds: input.config?.allowedSenderIds?.filter(Boolean),
        autoReplyGroups: input.config?.autoReplyGroups !== false,
      },
      createdAt: now,
      updatedAt: now,
    };
    await this.store.saveChannel(record);
    return this.sanitizeChannel(record);
  }

  async updateChannel(
    channelId: string,
    input: UpdateChannelInput,
  ): Promise<SanitizedChannelRecord> {
    const existing = await this.store.getChannel(channelId);
    if (!existing) throw new Error(`Channel "${channelId}" not found.`);
    const nextClientId =
      input.credentials?.clientId !== undefined
        ? input.credentials.clientId.trim() || existing.credentials.clientId
        : existing.credentials.clientId;
    const nextClientSecret =
      input.credentials?.clientSecret !== undefined &&
      input.credentials.clientSecret.trim() !== ""
        ? input.credentials.clientSecret.trim()
        : existing.credentials.clientSecret;

    const updated: ChannelRecord = {
      ...existing,
      spaceId:
        input.spaceId !== undefined
          ? input.spaceId.trim() || undefined
          : existing.spaceId,
      name:
        input.name !== undefined
          ? input.name.trim() || existing.name
          : existing.name,
      description:
        input.description !== undefined
          ? input.description.trim() || undefined
          : existing.description,
      enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
      credentials: {
        clientId: nextClientId,
        clientSecret: nextClientSecret,
      },
      config: input.config
        ? {
            ...existing.config,
            ...input.config,
            cardTemplateId:
              input.config.cardTemplateId !== undefined
                ? input.config.cardTemplateId.trim() || undefined
                : existing.config.cardTemplateId,
            cardContentKey:
              input.config.cardContentKey !== undefined
                ? input.config.cardContentKey.trim() || "content"
                : existing.config.cardContentKey,
          }
        : existing.config,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveChannel(updated);
    await this.channels.syncChannel(channelId).catch(() => {});
    return this.sanitizeChannel(updated);
  }

  async deleteChannel(channelId: string): Promise<boolean> {
    await this.channels.stopChannel(channelId);
    return this.store.deleteChannel(channelId);
  }

  async bindChannelToAgent(
    channelId: string,
    agentId: string,
  ): Promise<SanitizedChannelRecord> {
    const channel = await this.store.getChannel(channelId);
    if (!channel) throw new Error(`Channel "${channelId}" not found.`);
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);

    // Strict exclusive 1-to-1 binding: cannot bind a channel already bound to another agent
    if (channel.boundAgentId && channel.boundAgentId !== agentId) {
      const boundAgent = await this.store.getAgent(channel.boundAgentId);
      const boundLabel = boundAgent?.name ?? channel.boundAgentId;
      throw new Error(
        `CHANNEL_ALREADY_BOUND: 消息通道「${channel.name}」已绑定至 Agent「${boundLabel}」，不能再绑定其他 Agent，请先解绑。`,
      );
    }

    channel.boundAgentId = agentId;
    channel.updatedAt = new Date().toISOString();
    await this.store.saveChannel(channel);
    await this.channels.syncChannel(channelId).catch(() => {});
    return this.sanitizeChannel(channel);
  }

  async unbindChannel(channelId: string): Promise<SanitizedChannelRecord> {
    const channel = await this.store.getChannel(channelId);
    if (!channel) throw new Error(`Channel "${channelId}" not found.`);
    channel.boundAgentId = undefined;
    channel.updatedAt = new Date().toISOString();
    await this.store.saveChannel(channel);
    await this.channels.stopChannel(channelId);
    return this.sanitizeChannel(channel);
  }

  async reconnectChannel(channelId: string): Promise<SanitizedChannelRecord> {
    const channel = await this.store.getChannel(channelId);
    if (!channel) throw new Error(`Channel "${channelId}" not found.`);
    await this.channels.syncChannel(channelId);
    return this.sanitizeChannel(channel);
  }

  async listChannelGroups(channelId: string): Promise<ChannelGroupRecord[]> {
    return this.store.listChannelGroups(channelId);
  }

  async updateChannelGroup(
    channelId: string,
    groupId: string,
    input: UpdateChannelGroupInput,
  ): Promise<ChannelGroupRecord> {
    const group = await this.store.getChannelGroup(groupId);
    if (!group || group.channelId !== channelId) {
      throw new Error(`Channel group "${groupId}" not found.`);
    }
    const updated: ChannelGroupRecord = {
      ...group,
      alias:
        input.alias !== undefined
          ? input.alias.trim() || undefined
          : group.alias,
      enabled: input.enabled !== undefined ? input.enabled : group.enabled,
      responsePrompt:
        input.responsePrompt !== undefined
          ? input.responsePrompt.trim() || undefined
          : group.responsePrompt,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveChannelGroup(updated);
    return updated;
  }

  async resetChannelGroupSession(
    channelId: string,
    groupId: string,
  ): Promise<ChannelGroupRecord> {
    const group = await this.store.getChannelGroup(groupId);
    if (!group || group.channelId !== channelId) {
      throw new Error(`Channel group "${groupId}" not found.`);
    }
    group.sessionId = `sess_ch_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
    group.updatedAt = new Date().toISOString();
    await this.store.saveChannelGroup(group);
    return group;
  }

  async compactChannelGroupSession(
    channelId: string,
    groupId: string,
    instructions?: string,
  ): Promise<CompactionSummary> {
    const group = await this.store.getChannelGroup(groupId);
    if (!group || group.channelId !== channelId) {
      throw new Error(`Channel group "${groupId}" not found.`);
    }
    return this.compactSession(group.sessionId, instructions);
  }

  async deleteChannelGroup(
    channelId: string,
    groupId: string,
  ): Promise<boolean> {
    const group = await this.store.getChannelGroup(groupId);
    if (!group || group.channelId !== channelId) return false;
    return this.store.deleteChannelGroup(groupId);
  }

  // ===== Online Custom Tools =====

  private sanitizeCustomTool(tool: CustomToolRecord): SanitizedCustomToolRecord {
    if (!tool.http) return { ...tool, http: undefined };
    const { headers, ...restHttp } = tool.http;
    return {
      ...tool,
      http: {
        ...restHttp,
        headerKeys: Object.keys(headers ?? {}),
      },
    };
  }

  async listCustomTools(spaceId?: string): Promise<SanitizedCustomToolRecord[]> {
    const all = await this.store.listCustomTools();
    return all
      .filter((t) => !spaceId || !t.spaceId || t.spaceId === spaceId)
      .map((t) => this.sanitizeCustomTool(t));
  }

  async getSanitizedCustomTool(
    toolId: string,
  ): Promise<SanitizedCustomToolRecord | undefined> {
    const found = await this.store.getCustomTool(toolId);
    return found ? this.sanitizeCustomTool(found) : undefined;
  }

  async createCustomTool(
    input: CreateCustomToolInput,
  ): Promise<SanitizedCustomToolRecord> {
    const name = input.name?.trim();
    if (!name || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(name)) {
      throw new Error("工具名称必须以字母开头，仅包含字母、数字、下划线或连字符（最长 64 字符）");
    }
    const kind = input.kind === "script" ? "script" : "http";
    if (kind === "http" && !input.http?.url?.trim()) {
      throw new Error("HTTP 工具必须填写请求 URL");
    }
    if (kind === "script" && !input.script?.code?.trim()) {
      throw new Error("脚本工具必须填写 JavaScript 执行代码");
    }
    const now = new Date().toISOString();
    const record: CustomToolRecord = {
      id: `tool_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      spaceId: input.spaceId?.trim() || undefined,
      name,
      description: input.description?.trim() || "",
      kind,
      enabled: input.enabled !== false,
      parameters: Array.isArray(input.parameters) ? input.parameters : [],
      ...(kind === "http" && input.http
        ? {
            http: {
              method: input.http.method || "GET",
              url: input.http.url.trim(),
              headers: input.http.headers,
              bodyTemplate: input.http.bodyTemplate,
            },
          }
        : {}),
      ...(kind === "script" && input.script
        ? {
            script: {
              runtime: "javascript" as const,
              code: input.script.code,
            },
          }
        : {}),
      timeoutMs: input.timeoutMs,
      exposure: input.exposure === "deferred" ? "deferred" : "immediate",
      createdAt: now,
      updatedAt: now,
    };
    await this.store.saveCustomTool(record);
    return this.sanitizeCustomTool(record);
  }

  async updateCustomTool(
    toolId: string,
    input: UpdateCustomToolInput,
  ): Promise<SanitizedCustomToolRecord> {
    const existing = await this.store.getCustomTool(toolId);
    if (!existing) throw new Error(`Custom tool "${toolId}" not found.`);
    const nextName =
      input.name !== undefined ? input.name.trim() : existing.name;
    if (!nextName || !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(nextName)) {
      throw new Error("工具名称格式不合法");
    }
    const nextKind = input.kind ?? existing.kind;
    const mergedHeaders =
      input.http?.headers !== undefined
        ? input.http.headers
        : existing.http?.headers;

    const updated: CustomToolRecord = {
      ...existing,
      spaceId:
        input.spaceId !== undefined
          ? input.spaceId.trim() || undefined
          : existing.spaceId,
      name: nextName,
      description:
        input.description !== undefined
          ? input.description.trim()
          : existing.description,
      kind: nextKind,
      enabled: input.enabled !== undefined ? input.enabled : existing.enabled,
      parameters: input.parameters ?? existing.parameters,
      http:
        nextKind === "http"
          ? {
              method: input.http?.method ?? existing.http?.method ?? "GET",
              url: input.http?.url?.trim() ?? existing.http?.url ?? "",
              ...(mergedHeaders ? { headers: mergedHeaders } : {}),
              bodyTemplate:
                input.http?.bodyTemplate !== undefined
                  ? input.http.bodyTemplate
                  : existing.http?.bodyTemplate,
            }
          : undefined,
      script:
        nextKind === "script"
          ? {
              runtime: "javascript",
              code: input.script?.code ?? existing.script?.code ?? "",
            }
          : undefined,
      timeoutMs: input.timeoutMs ?? existing.timeoutMs,
      exposure: input.exposure ?? existing.exposure,
      updatedAt: new Date().toISOString(),
    };
    await this.store.saveCustomTool(updated);
    return this.sanitizeCustomTool(updated);
  }

  async deleteCustomTool(toolId: string): Promise<boolean> {
    return this.store.deleteCustomTool(toolId);
  }

  async listAgentMemories(agentId: string, query?: string, limit = 50) {
    const all = await this.store.listAgentMemories({ agentId, query, limit: Math.max(limit, 100) });
    return all
      .filter((m) => m.category !== SKILL_CANDIDATE_CATEGORY)
      .slice(0, limit);
  }

  async listAgentSkillCandidates(agentId: string) {
    const all = await this.store.listAgentMemories({ agentId, limit: 200 });
    return all
      .filter((m) => m.category === SKILL_CANDIDATE_CATEGORY && m.candidate)
      .sort((a, b) => {
        const rank = (s?: string) => (s === "pending" ? 0 : s === "approved" ? 1 : 2);
        return (
          rank(a.candidate?.status) - rank(b.candidate?.status) ||
          b.updatedAt.localeCompare(a.updatedAt)
        );
      });
  }

  async promoteMemoryToSkillCandidate(agentId: string, memoryId: string) {
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);
    const all = await this.store.listAgentMemories({ agentId, limit: 200 });
    const mem = all.find((m) => m.id === memoryId);
    if (!mem) throw new Error(`Memory "${memoryId}" not found.`);

    const rawSlug = (mem.key || mem.id)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56);
    const slug = rawSlug || `agent-skill-${Date.now().toString(36)}`;
    const candKey = `cand:${slug}`;
    const existing = all.find(
      (m) => m.category === SKILL_CANDIDATE_CATEGORY && m.key?.toLowerCase() === candKey.toLowerCase(),
    );
    const now = new Date().toISOString();
    const description = mem.content.slice(0, 120);
    const body = `# ${slug}\n\n## 适用场景\n${description}\n\n## 经核实的标准排查路径\n${mem.content}`;
    const record = {
      id: existing?.id ?? `cand_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      spaceId: agent.spaceId,
      agentId,
      key: candKey,
      category: SKILL_CANDIDATE_CATEGORY,
      content: description,
      tags: mem.tags ?? [],
      hitCount: mem.hitCount ?? 1,
      sourceSessionIds: mem.sourceSessionIds ?? [],
      candidate: {
        name: slug,
        description,
        body,
        tags: mem.tags ?? [],
        status: "pending" as const,
        trigger: "manual" as const,
        hitCount: mem.hitCount ?? 1,
        sourceSessionIds: mem.sourceSessionIds ?? [],
      },
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await this.store.saveAgentMemory(record);
    return record;
  }

  async approveAgentSkillCandidate(
    agentId: string,
    candidateId: string,
    overrides?: { name?: string; description?: string; body?: string; tags?: string[] },
  ) {
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);
    const all = await this.store.listAgentMemories({ agentId, limit: 200 });
    const record = all.find(
      (m) => m.id === candidateId && m.category === SKILL_CANDIDATE_CATEGORY && m.candidate,
    );
    if (!record || !record.candidate) {
      throw new Error(`Skill candidate "${candidateId}" not found.`);
    }

    const rawName = (overrides?.name?.trim() || record.candidate.name)
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    if (!rawName) throw new Error("技能名称无效，请使用英文/数字/连字符。");

    const description = (overrides?.description ?? record.candidate.description).trim();
    const body = (overrides?.body ?? record.candidate.body).trim();
    const tags = overrides?.tags
      ? overrides.tags.map((t) => t.trim()).filter(Boolean)
      : record.candidate.tags ?? [];

    // Install skill scoped exclusively to this Agent (ownerAgentId = agent.id)
    const savedSkill = await this.skills.upsertSkillAsync(rawName, {
      spaceId: agent.spaceId,
      ownerAgentId: agent.id,
      source: "evolved",
      description,
      tags,
      body,
    });

    // Auto-attach ONLY to this Agent and hot-sync active sessions
    const nextSkillNames = Array.from(
      new Set([...(agent.config.skillNames ?? []), savedSkill.name]),
    );
    await this.updateAgent(agent.id, {
      skillNames: nextSkillNames,
      changeNote: `审核通过专属沉淀技能：${savedSkill.name}`,
    });

    const now = new Date().toISOString();
    record.candidate = {
      ...record.candidate,
      name: savedSkill.name,
      description,
      body,
      tags,
      status: "approved",
      approvedSkillName: savedSkill.name,
      reviewedAt: now,
    };
    record.updatedAt = now;
    await this.store.saveAgentMemory(record);

    return { candidate: record, skill: savedSkill };
  }

  async dismissAgentSkillCandidate(agentId: string, candidateId: string) {
    const all = await this.store.listAgentMemories({ agentId, limit: 200 });
    const record = all.find(
      (m) => m.id === candidateId && m.category === SKILL_CANDIDATE_CATEGORY && m.candidate,
    );
    if (!record || !record.candidate) {
      throw new Error(`Skill candidate "${candidateId}" not found.`);
    }
    const now = new Date().toISOString();
    record.candidate = {
      ...record.candidate,
      status: "dismissed",
      reviewedAt: now,
    };
    record.updatedAt = now;
    await this.store.saveAgentMemory(record);
    return record;
  }

  async upsertAgentMemory(
    agentId: string,
    input: {
      id?: string;
      key?: string;
      category?: string;
      content: string;
      tags?: string[];
    },
  ) {
    const agent = await this.store.getAgent(agentId);
    if (!agent) throw new Error(`Agent "${agentId}" not found.`);
    const content = (input.content ?? "").trim();
    if (!content) throw new Error("记忆内容不能为空。");
    const key = input.key?.trim() || undefined;
    const existing = await this.store.listAgentMemories({ agentId, limit: 100 });
    const matched = input.id
      ? existing.find((m) => m.id === input.id)
      : key
        ? existing.find((m) => m.key?.toLowerCase() === key.toLowerCase())
        : undefined;
    const now = new Date().toISOString();
    const record = {
      id: matched?.id ?? `mem_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      spaceId: agent.spaceId,
      agentId,
      key,
      category: input.category?.trim() || matched?.category || "manual",
      content,
      tags: Array.isArray(input.tags)
        ? input.tags.map((t) => String(t).trim()).filter(Boolean)
        : matched?.tags ?? [],
      createdAt: matched?.createdAt ?? now,
      updatedAt: now,
    };
    await this.store.saveAgentMemory(record);
    return record;
  }

  async deleteAgentMemory(memoryId: string): Promise<boolean> {
    return this.store.deleteAgentMemory(memoryId);
  }

  async testCustomTool(
    toolId: string,
    params: Record<string, unknown> = {},
  ): Promise<{ ok: boolean; output?: string; durationMs: number; error?: string }> {
    const tool = await this.store.getCustomTool(toolId);
    if (!tool) throw new Error(`Custom tool "${toolId}" not found.`);
    const started = Date.now();
    try {
      const res = await executeCustomTool(tool, params);
      return { ok: true, output: res.output, durationMs: res.durationMs };
    } catch (err) {
      return {
        ok: false,
        durationMs: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private async watchTriggerRunForDelivery(
    trigger: import("../types.ts").TriggerConfig,
    run: RunRecord,
  ): Promise<void> {
    let unsub: (() => void) | undefined;
    const finish = async (status: string, outputText?: string, errMsg?: string) => {
      unsub?.();
      unsub = undefined;
      const latest = await this.store.getTrigger(trigger.id);
      if (latest) {
        latest.lastRunId = run.id;
        latest.lastStatus = status;
        latest.lastError = errMsg;
        latest.updatedAt = new Date().toISOString();
        await this.store.saveTrigger(latest).catch(() => {});
      }

      const delivery = latest?.delivery ?? trigger.delivery;
      if (!delivery || delivery.type === "none") return;

      const title = trigger.name || `定时任务 ${trigger.id}`;
      const bodyText =
        status === "completed"
          ? outputText || "(执行完成，无文本输出)"
          : `定时任务「${title}」执行失败：${errMsg || status}`;

      try {
        if (delivery.type === "dingtalk_group" && delivery.channelId) {
          await this.channels.deliverProactiveMarkdown({
            channelId: delivery.channelId,
            groupId: delivery.groupId,
            conversationId: delivery.conversationId,
            title,
            text: `### ${title}\n\n${bodyText}`,
          });
        } else if (delivery.type === "webhook" && delivery.webhookUrl) {
          const isDingTalkWebhook = delivery.webhookUrl.includes("oapi.dingtalk.com/robot/send");
          const payload = isDingTalkWebhook
            ? {
                msgtype: "markdown",
                markdown: { title, text: `### ${title}\n\n${bodyText}` },
              }
            : {
                event: `trigger.${status}`,
                triggerId: trigger.id,
                triggerName: title,
                runId: run.id,
                status,
                outputText: bodyText,
                error: errMsg,
                timestamp: new Date().toISOString(),
              };
          await fetch(delivery.webhookUrl, {
            method: "POST",
            headers: { "content-type": "application/json" },
            signal: AbortSignal.timeout(15_000),
            body: JSON.stringify(payload),
          });
        }
      } catch (err) {
        const deliverErr = err instanceof Error ? err.message : String(err);
        const cur = await this.store.getTrigger(trigger.id);
        if (cur) {
          cur.lastError = `推送失败: ${deliverErr}`;
          cur.updatedAt = new Date().toISOString();
          await this.store.saveTrigger(cur).catch(() => {});
        }
      }
    };

    if (
      run.status === "completed" ||
      run.status === "failed" ||
      run.status === "cancelled"
    ) {
      await finish(run.status, run.outputText, run.error?.message);
      return;
    }

    unsub = await this.events.subscribeWithStoreReplay(run.id, (evt) => {
      if (evt.type === "run.completed") {
        void finish(
          "completed",
          typeof evt.data?.outputText === "string" ? evt.data.outputText : undefined,
        );
      } else if (evt.type === "run.failed") {
        const msg =
          typeof (evt.data?.error as any)?.message === "string"
            ? (evt.data.error as any).message
            : "运行失败";
        void finish("failed", undefined, msg);
      } else if (evt.type === "run.cancelled") {
        void finish("cancelled", undefined, "运行已取消");
      }
    });
  }
}

export async function createAgentRuntime(
  overrides: Partial<RuntimeConfig> = {},
  customStore?: StateStore,
): Promise<AgentRuntime> {
  const config = loadConfig(overrides);
  const runtime = new AgentRuntime(config, customStore);
  await runtime.init();
  return runtime;
}
