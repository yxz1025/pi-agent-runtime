import { randomUUID } from "node:crypto";
import {
  createArtifactStore,
  type ArtifactStore,
} from "../artifacts/artifact-store.ts";
import { loadConfig, type RuntimeConfig } from "../config.ts";
import { RuntimeEventBus } from "../events/event-bus.ts";
import { probeMcpServer } from "../mcp/mcp-client.ts";
import { McpRegistry, sanitizeMcpServer } from "../mcp/mcp-registry.ts";
import { SandboxManager } from "../sandbox/sandbox-manager.ts";
import { SkillRegistry } from "../skills/skill-registry.ts";
import { createStateStore, type StateStore } from "../store/store.ts";
import { CronScheduler } from "../triggers/cron-scheduler.ts";
import { TriggerRegistry } from "../triggers/trigger-registry.ts";
import type {
  ApproveRunInput,
  ArtifactRecord,
  BuiltinToolName,
  CompactionSummary,
  ContextBudgetEstimate,
  CreateSessionInput,
  HostTool,
  InstallSkillPackageInput,
  McpServerConfig,
  ModelSettings,
  ResumeRunInput,
  RunRecord,
  SanitizedModelProviderSetting,
  SanitizedModelSettings,
  SessionRecord,
  SkillDocument,
  StartRunInput,
  UpdateModelSettingsInput,
} from "../types.ts";
import { RunExecutor } from "./executor.ts";
import { BUILTIN_MODEL_PRESETS } from "./model-presets.ts";

const DEFAULT_BUILTIN_TOOLS: BuiltinToolName[] = [
  "http_request",
  "dispatch_webhook",
  "wait_external_task",
  "read_skill",
];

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
      this.startRun(input),
    );
    this.cronScheduler = new CronScheduler(this.triggers, this.store);
  }

  async init(): Promise<void> {
    await this.store.init();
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

  // ===== Sessions =====

  async createSession(input: CreateSessionInput = {}): Promise<SessionRecord> {
    const now = new Date().toISOString();
    const session: SessionRecord = {
      id: input.sessionId ?? `sess_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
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
