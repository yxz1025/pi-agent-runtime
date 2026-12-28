import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  createAgentSession,
  createCodemodeExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type ExtensionAPI,
  type InlineExtension,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { RuntimeConfig } from "../config.ts";
import type {
  AgentModelConfig,
  ContextBudgetEstimate,
  ContextPolicy,
  ModelSettings,
  ToolAuditEntry,
} from "../types.ts";
import {
  compactHistoryForBudget,
  estimateContextBudget,
  formatContextCapacityMessage,
} from "./context-budget.ts";
import { projectContextMessages } from "./context-projector.ts";
import { getBuiltinModelPreset } from "./model-presets.ts";
import type { PolicyGuard } from "./policy-guard.ts";

export class ApprovalRequiredSignal extends Error {
  constructor(
    public readonly toolCallId: string,
    public readonly toolName: string,
    public readonly toolInput: unknown,
    public readonly reason: string,
  ) {
    super(reason);
    this.name = "ApprovalRequiredSignal";
  }
}

export interface ManagedPiSessionOptions {
  sessionId: string;
  config: RuntimeConfig;
  modelSettings?: ModelSettings;
  agentConfig: AgentModelConfig;
  contextPolicy: ContextPolicy;
  systemPrompt: string;
  tools: Array<AgentTool<any> & { exposure?: "immediate" | "deferred" }>;
  policyGuard: PolicyGuard;
  approvedToolCallIds?: Set<string>;
  transcriptEntries?: unknown[];
  onTextDelta?: (delta: string) => void;
  onToolStart?: (entry: ToolAuditEntry) => void;
  onToolEnd?: (entry: ToolAuditEntry) => void;
  onCompactionStart?: () => void;
  onCompactionEnd?: () => void;
  onTurnEnd?: (turnIndex: number) => void;
  onMaxTurnsExceeded?: (turnIndex: number, maxTurns: number) => void;
  onApprovalRequired?: (signal: ApprovalRequiredSignal) => void;
}

export interface ManagedPiSession {
  session: AgentSession;
  sessionManager: SessionManager;
  modelName: string;
  contextWindow: number;
  maxOutputTokens: number;
  estimateBudget(userPrompt: string): ContextBudgetEstimate;
  compactIfNeeded(userPrompt: string): Promise<"compacted" | "skipped" | "unavailable">;
  compactNow(instructions?: string): Promise<{ beforeTokens: number; afterTokens: number; summary?: string }>;
  exportTranscript(): unknown[];
  dispose(): Promise<void>;
}

function asToolDefinition(
  tool: AgentTool<any> & { exposure?: "immediate" | "deferred" },
): ToolDefinition<any> {
  return {
    ...tool,
    execute: (
      id: string,
      params: unknown,
      signal: AbortSignal | undefined,
      onUpdate: Parameters<AgentTool<any>["execute"]>[3],
    ) => tool.execute(id, params, signal, onUpdate),
  } as ToolDefinition<any>;
}

function exportSessionEntries(sessionManager: SessionManager): unknown[] {
  const header = sessionManager.getHeader();
  const entries = sessionManager.getEntries();
  return header ? [header, ...entries] : [...entries];
}

export async function createManagedPiSession(
  opts: ManagedPiSessionOptions,
): Promise<ManagedPiSession> {
  const workDir = join(opts.config.store.dataDir, "pi-agent-home");
  mkdirSync(workDir, { recursive: true });

  const sessionManager =
    opts.transcriptEntries && opts.transcriptEntries.length > 0
      ? SessionManager.inMemory(workDir, undefined, opts.transcriptEntries as any)
      : SessionManager.inMemory(workDir);

  const settingsManager = SettingsManager.create(workDir, workDir, {
    projectTrusted: true,
  });

  const modelRuntime = await ModelRuntime.create({
    authPath: join(workDir, "auth.json"),
    modelsPath: join(workDir, "models.json"),
  });

  const provider =
    opts.agentConfig.provider ??
    opts.modelSettings?.defaultProvider ??
    opts.config.defaultModel.provider;
  const providerSetting = opts.modelSettings?.providers?.[provider];
  const preset = getBuiltinModelPreset(provider);
  const modelId =
    opts.agentConfig.model ??
    providerSetting?.defaultModel ??
    opts.modelSettings?.defaultModelId ??
    preset?.defaultModel ??
    opts.config.defaultModel.modelId;

  // Register custom OpenAI-compatible provider if baseUrl/apiKey supplied
  const effectiveApiKey =
    opts.agentConfig.apiKey ||
    providerSetting?.apiKey ||
    (provider === "anthropic"
      ? opts.config.providerKeys.anthropicApiKey
      : provider === "deepseek"
      ? opts.config.providerKeys.deepseekApiKey
      : provider === "openrouter"
      ? opts.config.providerKeys.openrouterApiKey
      : provider === "openai"
      ? opts.config.providerKeys.openaiApiKey
      : "");

  if (effectiveApiKey) {
    await modelRuntime.setRuntimeApiKey(provider, effectiveApiKey);
  }

  const effectiveBaseUrl =
    opts.agentConfig.baseUrl ||
    providerSetting?.baseUrl ||
    preset?.baseUrl ||
    (provider === "openai-compatible"
      ? opts.config.providerKeys.openaiBaseUrl || "https://api.openai.com/v1"
      : "");

  if (
    effectiveBaseUrl &&
    provider !== "anthropic" &&
    (provider !== "openai" || Boolean(opts.agentConfig.baseUrl || providerSetting?.baseUrl))
  ) {
    modelRuntime.registerProvider(provider, {
      baseUrl: effectiveBaseUrl,
      apiKey: effectiveApiKey || "RUNTIME_KEY",
      api: "openai-completions",
      models: [
        {
          id: modelId,
          name: modelId,
          reasoning: modelId.includes("reasoner") || modelId.includes("r1"),
          input: ["text", "image"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow:
            opts.agentConfig.contextWindow ??
            providerSetting?.contextWindow ??
            preset?.contextWindow ??
            128_000,
          maxTokens:
            opts.agentConfig.maxOutputTokens ??
            providerSetting?.maxOutputTokens ??
            preset?.maxOutputTokens ??
            8_192,
        },
      ],
    });
  }

  const allowedNames = new Set(opts.tools.map((tool) => tool.name));
  const useToolSearch =
    (opts.contextPolicy.enableToolSearch ?? true) && opts.tools.length > 0;
  const useCodemode = Boolean(opts.contextPolicy.enableCodemode);
  if (useToolSearch) allowedNames.add("tool_search");
  if (useCodemode) allowedNames.add("codemode");

  const activeToolAudit = new Map<string, ToolAuditEntry>();
  let pendingApprovalSignal: ApprovalRequiredSignal | undefined;

  const runtimeExtension: InlineExtension = {
    name: "agent-runtime-core",
    hidden: true,
    factory: (pi: ExtensionAPI) => {
      pi.on("context_with_system", (event) => {
        const projected = projectContextMessages(
          event.messages,
          opts.contextPolicy.maxToolResultChars ?? 16_000,
        );
        return { messages: projected.messages };
      });

      pi.on("before_agent_start", () => ({
        systemPrompt: opts.systemPrompt,
      }));

      pi.on("tool_call", async (event) => {
        if (!allowedNames.has(event.toolName)) {
          return {
            block: true,
            reason: `Tool "${event.toolName}" is not attached to this run.`,
          };
        }

        const decision = opts.policyGuard.evaluate(event.toolName, event.input);
        const now = new Date().toISOString();

        if (decision.action === "deny") {
          opts.onToolStart?.({
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            input: event.input,
            status: "denied",
            startedAt: now,
            endedAt: now,
            isError: true,
            summary: decision.reason,
          });
          return { block: true, reason: decision.reason };
        }

        if (
          decision.action === "require_approval" &&
          !opts.approvedToolCallIds?.has(event.toolCallId)
        ) {
          pendingApprovalSignal = new ApprovalRequiredSignal(
            event.toolCallId,
            event.toolName,
            event.input,
            decision.reason,
          );
          opts.onApprovalRequired?.(pendingApprovalSignal);
          return {
            block: true,
            reason: `APPROVAL_REQUIRED:${event.toolCallId}:${decision.reason}`,
          };
        }

        const audit: ToolAuditEntry = {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          input: event.input,
          status:
            decision.action === "require_approval" ? "approved" : "allowed",
          startedAt: now,
        };
        activeToolAudit.set(event.toolCallId, audit);
        opts.onToolStart?.(audit);
      });

      pi.on("tool_result", (event) => {
        const existing = activeToolAudit.get(event.toolCallId);
        const endedAt = new Date().toISOString();
        const startedMs = existing ? Date.parse(existing.startedAt) : Date.now();
        const entry: ToolAuditEntry = {
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          input: existing?.input ?? event.input,
          status: event.isError ? "error" : "completed",
          startedAt: existing?.startedAt ?? endedAt,
          endedAt,
          durationMs: Math.max(0, Date.now() - startedMs),
          isError: event.isError,
        };
        activeToolAudit.delete(event.toolCallId);
        opts.onToolEnd?.(entry);
      });
    },
  };

  const resourceLoader = new DefaultResourceLoader({
    cwd: workDir,
    agentDir: workDir,
    settingsManager,
    extensionFactories: [
      runtimeExtension,
      ...(useToolSearch ? [createToolSearchExtension()] : []),
      ...(useCodemode ? [createCodemodeExtension({ mode: "on", models: false })] : []),
    ],
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    systemPrompt: "",
  });
  await resourceLoader.reload();

  const resolvedModel = modelRuntime.getModel(provider, modelId);
  if (!resolvedModel) {
    throw new Error(
      `Model "${provider}/${modelId}" is not registered. Configure provider credentials or baseUrl.`,
    );
  }

  const contextWindow =
    opts.agentConfig.contextWindow ?? resolvedModel.contextWindow ?? 128_000;
  const maxOutputTokens =
    opts.agentConfig.maxOutputTokens ?? resolvedModel.maxTokens ?? 8_192;

  const { session } = await createAgentSession({
    cwd: workDir,
    agentDir: workDir,
    modelRuntime,
    settingsManager,
    resourceLoader,
    sessionManager,
    model: resolvedModel,
    thinkingLevel: opts.agentConfig.thinkingLevel ?? "off",
    noTools: "all",
    tools: [...allowedNames],
    customTools: opts.tools.map(asToolDefinition),
  });

  await session.bindExtensions({ mode: "rpc" });

  const immediateToolNames = [...allowedNames].filter((name) => {
    const tool = opts.tools.find((t) => t.name === name);
    return tool?.exposure !== "deferred";
  });
  session.setActiveToolsByName(immediateToolNames);

  let turnCount = 0;
  const maxTurns = opts.agentConfig.maxTurns;

  session.subscribe((event: any) => {
    if (event.type === "turn_start") {
      turnCount += 1;
      if (maxTurns && maxTurns > 0 && turnCount > maxTurns) {
        opts.onMaxTurnsExceeded?.(turnCount, maxTurns);
        void session.abort();
      }
    } else if (event.type === "turn_end") {
      opts.onTurnEnd?.(turnCount);
    } else if (event.type === "compaction_start") {
      opts.onCompactionStart?.();
    } else if (event.type === "compaction_end") {
      opts.onCompactionEnd?.();
    } else if (
      event.type === "message_update" &&
      event.assistantMessageEvent?.type === "text_delta" &&
      typeof event.assistantMessageEvent.delta === "string"
    ) {
      opts.onTextDelta?.(event.assistantMessageEvent.delta);
    }
  });

  const estimateBudget = (userPrompt: string): ContextBudgetEstimate => {
    const messages = session.agent.state.messages ?? [];
    return estimateContextBudget({
      contextWindow,
      maxOutputTokens,
      systemPrompt: opts.systemPrompt,
      userPrompt,
      history: messages,
      tools: opts.tools,
    });
  };

  return {
    session,
    sessionManager,
    modelName: `${provider}/${modelId}`,
    contextWindow,
    maxOutputTokens,
    estimateBudget,
    async compactIfNeeded(userPrompt: string) {
      if (opts.contextPolicy.autoCompact === false) return "skipped";
      const budget = estimateBudget(userPrompt);
      const canCompact = (session.agent.state.messages?.length ?? 0) >= 4;
      const outcome = await compactHistoryForBudget({
        budget,
        canCompact,
        threshold: opts.contextPolicy.preTurnCompactThreshold ?? 0.3,
        maxTokens: opts.contextPolicy.preTurnCompactMaxTokens ?? 64_000,
        compact: () => session.compact(),
      });
      const postBudget = estimateBudget(userPrompt);
      if (postBudget.overflowTokens > 0) {
        throw new Error(
          formatContextCapacityMessage(`${provider}/${modelId}`, postBudget),
        );
      }
      return outcome;
    },
    async compactNow(instructions?: string) {
      const before = estimateBudget("");
      const result = await session.compact(instructions);
      const after = estimateBudget("");
      return {
        beforeTokens: before.inputTokens,
        afterTokens: after.inputTokens,
        summary: (result as { summary?: string } | undefined)?.summary,
      };
    },
    exportTranscript() {
      return exportSessionEntries(sessionManager);
    },
    async dispose() {
      try {
        await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      } catch {
        // Best-effort cleanup
      } finally {
        session.dispose();
      }
    },
  };
}
