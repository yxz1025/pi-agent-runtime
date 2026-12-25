import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createArtifactStore,
  type ArtifactStore,
} from "../artifacts/artifact-store.ts";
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
import type {
  AgentHarnessConfigSnapshot,
  AgentHarnessRecord,
  AgentHarnessStatus,
  AgentResourceSpec,
  AgentVersionRecord,
  ApproveRunInput,
  ArtifactRecord,
  BuiltinToolName,
  CompactionSummary,
  ContextBudgetEstimate,
  CreateAgentInput,
  CreateSessionInput,
  CreateSpaceInput,
  HostTool,
  InstallSkillPackageInput,
  McpServerConfig,
  ModelSettings,
  ResumeRunInput,
  RunRecord,
  SanitizedAgentHarnessConfigSnapshot,
  SanitizedAgentHarnessRecord,
  SanitizedModelProviderSetting,
  SanitizedModelSettings,
  SessionRecord,
  SkillDocument,
  SpaceRecord,
  StartRunInput,
  UpdateAgentInput,
  UpdateModelSettingsInput,
} from "../types.ts";
import { RunExecutor } from "./executor.ts";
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
  private readonly executor: RunExecutor;
  private readonly cronScheduler: CronScheduler;
  private readonly hostTools = new Map<string, HostTool>();
  private unsubscribeClusterSignals: (() => void) | undefined;
  private zombieReclaimTimer: NodeJS.Timeout | undefined;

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
    );
    this.triggers = new TriggerRegistry(this.store, (input) =>
      input.agentId
        ? this.startAgentRun(input.agentId, input)
        : this.startRun(input),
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

    if (this.config.enableCronScheduler) {
      this.cronScheduler.start();
    }
  }

  async close(): Promise<void> {
    this.cronScheduler.stop();
    if (this.zombieReclaimTimer) {
      clearInterval(this.zombieReclaimTimer);
      this.zombieReclaimTimer = undefined;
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

  // ===== MCP Health =====

  async listSanitizedMcpServers() {
    const servers = await this.mcps.list();
    return servers.map(sanitizeMcpServer);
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

  async getSanitizedModelSettings(): Promise<
    SanitizedModelSettings & { presets: typeof BUILTIN_MODEL_PRESETS }
  > {
    const raw = await this.getModelSettings();
    const providers: Record<string, SanitizedModelProviderSetting> = {};
    for (const [key, item] of Object.entries(raw.providers)) {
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
