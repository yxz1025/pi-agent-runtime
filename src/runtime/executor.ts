import { randomUUID } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { ArtifactStore } from "../artifacts/artifact-store.ts";
import type { RuntimeConfig } from "../config.ts";
import type { RuntimeEventBus } from "../events/event-bus.ts";
import { dispatchSignedWebhook } from "../events/webhook-dispatcher.ts";
import { connectMcpServer, type ConnectedMcpSession } from "../mcp/mcp-client.ts";
import type { McpRegistry } from "../mcp/mcp-registry.ts";
import type { SkillRegistry } from "../skills/skill-registry.ts";
import type { StateStore } from "../store/store.ts";
import {
  createBuiltinTools,
  ExternalTaskWaitSignal,
} from "../tools/builtin-tools.ts";
import { buildCustomAgentTools } from "../tools/custom-tool-runner.ts";
import { createSandboxTools } from "../tools/sandbox-tools.ts";
import type { SandboxManager } from "../sandbox/sandbox-manager.ts";
import type {
  ApproveRunInput,
  ArtifactRecord,
  BuiltinToolName,
  CompactionSummary,
  ContextBudgetEstimate,
  HostTool,
  ResumeRunInput,
  RunRecord,
  SessionRecord,
  StartRunInput,
  WidgetRecord,
} from "../types.ts";
import {
  distillRunMemories,
  selectRelevantMemories,
} from "./memory-distiller.ts";
import {
  ApprovalRequiredSignal,
  createManagedPiSession,
} from "./pi-session-engine.ts";
import {
  validateStructuredOutput,
  type JsonSchemaLike,
} from "./output-validator.ts";
import { PolicyGuard } from "./policy-guard.ts";
import {
  assembleSystemPrompt,
  buildUserTurnMessage,
} from "./prompt-assembler.ts";

const DEFAULT_BUILTIN_TOOLS: BuiltinToolName[] = [
  "http_request",
  "dispatch_webhook",
  "wait_external_task",
  "read_skill",
];

function extractAssistantText(messages: readonly unknown[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i] as
      | { role?: string; content?: unknown }
      | undefined;
    if (!msg || msg.role !== "assistant") continue;
    if (typeof msg.content === "string") return msg.content;
    if (Array.isArray(msg.content)) {
      const texts = msg.content
        .filter(
          (part): part is { type: string; text: string } =>
            Boolean(part) &&
            typeof part === "object" &&
            (part as { type?: string }).type === "text" &&
            typeof (part as { text?: unknown }).text === "string",
        )
        .map((part) => part.text);
      if (texts.length > 0) return texts.join("\n");
    }
  }
  return "";
}

export class RunExecutor {
  private activeCount = 0;
  private readonly abortControllers = new Map<string, AbortController>();

  constructor(
    private readonly config: RuntimeConfig,
    private readonly store: StateStore,
    private readonly skillRegistry: SkillRegistry,
    private readonly mcpRegistry: McpRegistry,
    private readonly eventBus: RuntimeEventBus,
    private readonly getHostTools: () => HostTool[],
    private readonly sandboxManager?: SandboxManager,
    private readonly artifactStore?: ArtifactStore,
  ) {}

  async startRun(input: StartRunInput): Promise<RunRecord> {
    if (input.idempotencyKey) {
      const existing = await this.store.getRunByIdempotencyKey(
        input.idempotencyKey,
      );
      if (existing) return existing;
    }

    const session = await this.resolveOrCreateSession(input);
    const now = new Date().toISOString();
    const persistedInput = input.input.images?.length
      ? {
          ...input.input,
          images: input.input.images.map((img) => ({
            mimeType: img.mimeType,
            name: img.name,
            data: "[omitted]",
          })),
        }
      : input.input;
    const run: RunRecord = {
      id: `run_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
      sessionId: session.id,
      spaceId: input.spaceId ?? session.spaceId,
      agentId: input.agentId ?? session.agentId,
      agentVersion: input.agentVersion ?? session.agentVersion,
      idempotencyKey: input.idempotencyKey,
      status: "queued",
      mode: input.mode ?? "async",
      input: persistedInput,
      outputSchema: input.outputSchema,
      toolAudit: [],
      metrics: {
        inputTokens: 0,
        outputTokens: 0,
        compactionCount: 0,
        toolCalls: 0,
        toolErrors: 0,
      },
      callbackUrl: input.callbackUrl,
      callerContext: input.callerContext,
      metadata: input.metadata,
      createdAt: now,
      updatedAt: now,
    };

    await this.store.saveRun(run);
    this.eventBus.emit(run.id, session.id, "run.status", { status: "queued" });

    const executionPromise = this.executeRun(run, session, input);
    if (run.mode === "sync") {
      await executionPromise;
      return (await this.store.getRun(run.id)) ?? run;
    }

    // Async or stream mode: execute in background, errors are persisted onto RunRecord.
    void executionPromise.catch(() => {});
    return run;
  }

  async approveRun(runId: string, decision: ApproveRunInput): Promise<RunRecord> {
    const run = await this.store.getRun(runId);
    if (!run) throw new Error(`Run "${runId}" not found.`);
    if (run.status !== "waiting_approval" || !run.pendingApproval) {
      throw new Error(`Run "${runId}" is not waiting for approval (status=${run.status}).`);
    }

    const session = await this.store.getSession(run.sessionId);
    if (!session) throw new Error(`Session "${run.sessionId}" not found.`);

    const approval = run.pendingApproval;
    run.pendingApproval = undefined;
    run.updatedAt = new Date().toISOString();
    run.toolAudit.push({
      toolCallId: approval.toolCallId,
      toolName: approval.toolName,
      input: approval.toolInput,
      status: decision.approved ? "approved" : "rejected",
      startedAt: approval.requestedAt,
      endedAt: run.updatedAt,
      summary: decision.comment ?? (decision.approved ? "Approved by operator" : "Rejected by operator"),
    });
    await this.store.saveRun(run);

    const followUpPrompt = decision.approved
      ? `Operator (${decision.approverId ?? "unknown"}) APPROVED tool call "${approval.toolName}" (id=${approval.toolCallId}). Proceed to execute it and finish the task.${decision.comment ? ` Note: ${decision.comment}` : ""}`
      : `Operator (${decision.approverId ?? "unknown"}) REJECTED tool call "${approval.toolName}" (id=${approval.toolCallId}). Do NOT call this tool again. Explain the rejection cleanly.${decision.comment ? ` Reason: ${decision.comment}` : ""}`;

    const approvedIds = decision.approved
      ? new Set([approval.toolCallId])
      : new Set<string>();

    const resumeInput: StartRunInput = {
      sessionId: session.id,
      mode: run.mode,
      input: { prompt: followUpPrompt },
      callerContext: run.callerContext,
      callbackUrl: run.callbackUrl,
    };

    const promise = this.executeRun(run, session, resumeInput, approvedIds);
    if (run.mode === "sync") {
      await promise;
      return (await this.store.getRun(run.id)) ?? run;
    }
    void promise.catch(() => {});
    return run;
  }

  async resumeRun(runId: string, payload: ResumeRunInput): Promise<RunRecord> {
    const run = await this.store.getRun(runId);
    if (!run) throw new Error(`Run "${runId}" not found.`);
    if (run.status !== "waiting_external" || !run.pendingExternal) {
      throw new Error(`Run "${runId}" is not waiting for external task (status=${run.status}).`);
    }
    if (run.pendingExternal.externalJobId !== payload.externalJobId) {
      throw new Error(
        `externalJobId mismatch: expected "${run.pendingExternal.externalJobId}", got "${payload.externalJobId}".`,
      );
    }

    const session = await this.store.getSession(run.sessionId);
    if (!session) throw new Error(`Session "${run.sessionId}" not found.`);

    run.pendingExternal = undefined;
    run.updatedAt = new Date().toISOString();
    await this.store.saveRun(run);

    const continuationPrompt =
      payload.status === "completed"
        ? `External job "${payload.externalJobId}" COMPLETED.\n<external_job_result>\n${JSON.stringify(payload.result ?? {}, null, 2)}\n</external_job_result>\nContinue the workflow using this result.`
        : `External job "${payload.externalJobId}" FAILED with error: ${payload.error ?? "unknown error"}. Handle the failure gracefully and report next steps.`;

    const resumeInput: StartRunInput = {
      sessionId: session.id,
      mode: run.mode,
      input: { prompt: continuationPrompt },
      callerContext: run.callerContext,
      callbackUrl: run.callbackUrl,
    };

    const promise = this.executeRun(run, session, resumeInput);
    if (run.mode === "sync") {
      await promise;
      return (await this.store.getRun(run.id)) ?? run;
    }
    void promise.catch(() => {});
    return run;
  }

  async cancelRun(runId: string): Promise<RunRecord> {
    const run = await this.store.getRun(runId);
    if (!run) throw new Error(`Run "${runId}" not found.`);
    if (
      run.status === "completed" ||
      run.status === "failed" ||
      run.status === "cancelled"
    ) {
      return run;
    }

    const controller = this.abortControllers.get(runId);
    controller?.abort();
    run.status = "cancelled";
    run.pendingApproval = undefined;
    run.pendingExternal = undefined;
    run.completedAt = new Date().toISOString();
    run.updatedAt = run.completedAt;
    await this.store.saveRun(run);
    this.eventBus.emit(run.id, run.sessionId, "run.cancelled", {});
    await this.store
      .publishSignal({ type: "run_cancel", runId: run.id })
      .catch(() => {});
    await this.notifyCallback(run);
    return run;
  }

  /** Invoked when another replica broadcasts a run_cancel signal via StateStore. */
  abortLocalRun(runId: string): void {
    this.abortControllers.get(runId)?.abort();
  }

  /** Reclaims zombie runs whose worker lease expired (e.g. crashed/restarted pod). */
  async reclaimExpiredRuns(): Promise<RunRecord[]> {
    const reclaimed = await this.store.reclaimExpiredRuns(
      new Date().toISOString(),
    );
    for (const run of reclaimed) {
      this.eventBus.emit(run.id, run.sessionId, "run.failed", {
        error: run.error,
      });
      await this.notifyCallback(run);
    }
    return reclaimed;
  }

  private async waitForSessionLock(
    sessionId: string,
    ownerId: string,
    ttlMs: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    const deadline = Date.now() + ttlMs;
    while (Date.now() < deadline) {
      if (signal.aborted) return false;
      const acquired = await this.store.acquireSessionLock(
        sessionId,
        ownerId,
        ttlMs,
      );
      if (acquired) return true;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return false;
  }

  async inspectSessionContext(sessionId: string): Promise<ContextBudgetEstimate> {
    const session = await this.store.getSession(sessionId);
    if (!session) throw new Error(`Session "${sessionId}" not found.`);
    const transcript = await this.store.getSessionTranscript(sessionId);
    const modelSettings = await this.store.getModelSettings();
    const skills = this.skillRegistry.resolveSelection(session.skills);
    const systemPrompt = assembleSystemPrompt({
      baseSystemPrompt: session.agent.systemPrompt,
      profile: session.agent.profile,
      skills,
    });
    const managed = await createManagedPiSession({
      sessionId: session.id,
      config: this.config,
      modelSettings,
      agentConfig: session.agent,
      contextPolicy: session.contextPolicy,
      systemPrompt,
      tools: [],
      policyGuard: new PolicyGuard(session.toolPolicy),
      transcriptEntries: transcript,
    });
    try {
      return managed.estimateBudget("");
    } finally {
      await managed.dispose();
    }
  }

  async compactSession(
    sessionId: string,
    instructions?: string,
  ): Promise<CompactionSummary> {
    const session = await this.store.getSession(sessionId);
    if (!session) throw new Error(`Session "${sessionId}" not found.`);
    const transcript = await this.store.getSessionTranscript(sessionId);
    const modelSettings = await this.store.getModelSettings();
    const skills = this.skillRegistry.resolveSelection(session.skills);
    const systemPrompt = assembleSystemPrompt({
      baseSystemPrompt: session.agent.systemPrompt,
      profile: session.agent.profile,
      skills,
    });

    const managed = await createManagedPiSession({
      sessionId: session.id,
      config: this.config,
      modelSettings,
      agentConfig: session.agent,
      contextPolicy: session.contextPolicy,
      systemPrompt,
      tools: [],
      policyGuard: new PolicyGuard(session.toolPolicy),
      transcriptEntries: transcript,
    });

    try {
      const result = await managed.compactNow(instructions);
      await this.store.saveSessionTranscript(session.id, managed.exportTranscript());
      session.stats.compactionCount += 1;
      session.updatedAt = new Date().toISOString();
      await this.store.saveSession(session);
      return {
        sessionId: session.id,
        outcome: "compacted",
        beforeTokens: result.beforeTokens,
        afterTokens: result.afterTokens,
        summary: result.summary,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.includes("Nothing to compact") || msg.includes("Already compacted")) {
        const current = managed.estimateBudget("");
        return {
          sessionId: session.id,
          outcome: "unavailable",
          beforeTokens: current.inputTokens,
          afterTokens: current.inputTokens,
        };
      }
      throw error;
    } finally {
      await managed.dispose();
    }
  }

  private async resolveOrCreateSession(input: StartRunInput): Promise<SessionRecord> {
    if (input.sessionId) {
      const existing = await this.store.getSession(input.sessionId);
      if (existing) {
        // Hot-sync latest Agent activeVersion config (prompt, model, skills, MCPs, contextPolicy, sandbox)
        // into existing sessions whenever invoked through an Agent Harness
        if (input.agentId) {
          existing.agentVersion = input.agentVersion ?? existing.agentVersion;
          if (input.agent) existing.agent = input.agent;
          if (input.skills !== undefined) existing.skills = input.skills;
          if (input.mcpServers !== undefined) existing.mcpServers = input.mcpServers;
          if (input.customTools !== undefined) existing.customTools = input.customTools;
          if (input.builtinTools !== undefined) existing.builtinTools = input.builtinTools;
          if (input.toolPolicy !== undefined) existing.toolPolicy = input.toolPolicy;
          if (input.contextPolicy !== undefined) existing.contextPolicy = input.contextPolicy;
          if (input.sandbox !== undefined) existing.sandbox = input.sandbox;
          existing.updatedAt = new Date().toISOString();
          await this.store.saveSession(existing);
        }
        return existing;
      }
    }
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

  private async executeRun(
    run: RunRecord,
    session: SessionRecord,
    input: StartRunInput,
    approvedToolCallIds?: Set<string>,
  ): Promise<void> {
    if (this.activeCount >= this.config.maxConcurrentRuns) {
      run.status = "failed";
      run.error = {
        code: "CONCURRENCY_LIMIT",
        message: `Max concurrent runs (${this.config.maxConcurrentRuns}) reached.`,
      };
      run.completedAt = new Date().toISOString();
      run.updatedAt = run.completedAt;
      await this.store.saveRun(run);
      this.eventBus.emit(run.id, session.id, "run.failed", { error: run.error });
      await this.notifyCallback(run);
      return;
    }

    this.activeCount += 1;
    const startedAtMs = Date.now();
    const controller = new AbortController();
    this.abortControllers.set(run.id, controller);

    const timeoutMs = input.timeoutMs ?? this.config.defaultRunTimeoutMs;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const workerId = this.config.instanceId;
    const leaseMs = this.config.runLeaseMs;
    const lockTtlMs = this.config.sessionLockTtlMs;
    const lockOwner = `${workerId}:${run.id}`;

    let lockAcquired = false;
    let leaseHeartbeat: NodeJS.Timeout | undefined;

    const connectedMcps: ConnectedMcpSession[] = [];
    let managedSession: Awaited<ReturnType<typeof createManagedPiSession>> | undefined;
    let capturedApproval: ApprovalRequiredSignal | undefined;
    let capturedExternalWait: ExternalTaskWaitSignal | undefined;
    let maxTurnsBreach: { turn: number; limit: number } | undefined;
    let checkpointChain: Promise<void> = Promise.resolve();

    const enqueueCheckpoint = () => {
      if (!managedSession) return;
      const snapshot = managedSession.exportTranscript();
      run.updatedAt = new Date().toISOString();
      checkpointChain = checkpointChain
        .then(async () => {
          await this.store.saveSessionTranscript(session.id, snapshot);
          await this.store.saveRun(run);
        })
        .catch(() => {});
    };

    try {
      // Acquire distributed per-session lock so concurrent replicas never corrupt transcript
      lockAcquired = await this.waitForSessionLock(
        session.id,
        lockOwner,
        lockTtlMs,
        controller.signal,
      );
      if (!lockAcquired) {
        throw new Error(
          `Timed out waiting for distributed session lock on "${session.id}".`,
        );
      }

      // Claim worker lease and start heartbeat renewal
      const claimed = await this.store.claimRun(run.id, workerId, leaseMs);
      if (!claimed) {
        return;
      }
      run.workerId = workerId;
      run.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();

      const heartbeatIntervalMs = Math.max(3_000, Math.floor(leaseMs / 3));
      leaseHeartbeat = setInterval(() => {
        // Keep in-memory run.leaseExpiresAt in sync so subsequent saveRun() calls never clobber the renewed lease
        run.leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
        void this.store.renewRunLease(run.id, workerId, leaseMs).catch(() => {});
        void this.store
          .renewSessionLock(session.id, lockOwner, lockTtlMs)
          .catch(() => {});
      }, heartbeatIntervalMs);
      leaseHeartbeat.unref?.();

      run.status = "running";
      run.updatedAt = new Date().toISOString();
      await this.store.saveRun(run);
      this.eventBus.emit(run.id, session.id, "run.status", {
        status: "running",
        workerId,
      });

      const effectiveAgent = { ...session.agent, ...(input.agent ?? {}) };
      const effectiveContextPolicy = {
        ...session.contextPolicy,
        ...(input.contextPolicy ?? {}),
      };
      const effectiveSkillNames = input.skills ?? session.skills;
      const effectiveMcpIds = input.mcpServers ?? session.mcpServers;
      const effectiveBuiltinTools = input.builtinTools ?? session.builtinTools;
      const effectiveToolPolicy = {
        ...session.toolPolicy,
        ...(input.toolPolicy ?? {}),
      };

      const effectiveSandbox = {
        ...session.sandbox,
        ...(input.sandbox ?? {}),
      };
      const skills = this.skillRegistry.resolveSelection(effectiveSkillNames);
      const shouldUseSandbox =
        Boolean(this.sandboxManager?.enabled) &&
        (effectiveSandbox.enabled === true ||
          (effectiveSandbox.enabled !== false &&
            skills.some((s) => Boolean(s.packageKey))));

      const exportedArtifacts: ArtifactRecord[] = [];
      const exportedSha256s = new Set<string>();
      const createdWidgets: WidgetRecord[] = [];

      let sandboxTools: AgentTool<any>[] = [];
      if (shouldUseSandbox && this.sandboxManager) {
        await this.sandboxManager.prepareForRun(
          session.id,
          skills,
          effectiveSandbox,
        );
        const sandboxToolNames: BuiltinToolName[] = [
          "sandbox_exec",
          "sandbox_read_file",
          "sandbox_write_file",
          "sandbox_export_artifact",
        ];
        const enabledSandboxTools = effectiveBuiltinTools.some((t) =>
          t.startsWith("sandbox_"),
        )
          ? effectiveBuiltinTools
          : sandboxToolNames;
        sandboxTools = createSandboxTools({
          sessionId: session.id,
          runId: run.id,
          sandboxManager: this.sandboxManager,
          enabledTools: enabledSandboxTools,
          env: effectiveSandbox.env,
          onArtifactExported: (art) => {
            exportedArtifacts.push(art);
            exportedSha256s.add(art.sha256);
          },
        });
      }

      const injectedMemories = session.agentId
        ? selectRelevantMemories(
            await this.store
              .listAgentMemories({ agentId: session.agentId, limit: 40 })
              .catch(() => []),
            input.input.prompt,
          )
        : [];

      const systemPrompt = assembleSystemPrompt({
        baseSystemPrompt: effectiveAgent.systemPrompt,
        profile: effectiveAgent.profile,
        skills,
        memories: injectedMemories,
        envVarKeys: Object.keys(effectiveSandbox.env ?? {}),
        callerContext: input.callerContext,
      });

      // Connect per-run MCP servers with caller header forwarding
      const mcpTools: Array<AgentTool<any> & { exposure?: "immediate" | "deferred" }> = [];
      for (const mcpId of effectiveMcpIds) {
        const cfg = await this.mcpRegistry.get(mcpId);
        if (!cfg || cfg.enabled === false) continue;
        const connected = await connectMcpServer(cfg, {
          stdioEnabled: this.config.mcpStdioEnabled,
          stdioAllowedCommands: this.config.mcpStdioAllowedCommands,
          callerContext: input.callerContext,
        });
        connectedMcps.push(connected);
        mcpTools.push(...connected.tools);
      }

      const effectiveCustomToolIds = input.customTools ?? session.customTools ?? [];
      const delegationDepth = Number(input.metadata?._delegationDepth ?? 0);
      const builtinTools = createBuiltinTools({
        enabledTools: effectiveBuiltinTools,
        skillRegistry: this.skillRegistry,
        selectedSkills: effectiveSkillNames,
        callerContext: input.callerContext,
        httpAllowedHosts:
          effectiveToolPolicy.httpAllowedHosts ?? this.config.httpTool.allowedHosts,
        allowPrivateNetwork: this.config.httpTool.allowPrivateNetwork,
        httpTimeoutMs: this.config.httpTool.timeoutMs,
        dispatchWebhook: (url, payload) =>
          dispatchSignedWebhook(url, payload, {
            secret: this.config.webhookSecret,
          }),
        store: this.store,
        artifactStore: this.artifactStore,
        sandboxEnabled: shouldUseSandbox,
        envVars: effectiveSandbox.env,
        spaceId: session.spaceId,
        agentId: session.agentId,
        sessionId: session.id,
        delegationDepth,
        listPeerAgents: async () => {
          const all = await this.store.listAgents({
            spaceId: session.spaceId,
            status: "healthy",
          });
          return all
            .filter((a) => a.id !== session.agentId)
            .map((a) => ({ id: a.id, name: a.name, description: a.description }));
        },
        consultAgent: async (targetIdOrName, question) => {
          const peers = await this.store.listAgents({
            spaceId: session.spaceId,
            status: "healthy",
          });
          const target = peers.find(
            (a) =>
              a.id !== session.agentId &&
              (a.id === targetIdOrName || a.name === targetIdOrName),
          );
          if (!target) {
            throw new Error(`未在当前空间找到可协同的 Agent「${targetIdOrName}」`);
          }
          const subRun = await this.startRun({
            spaceId: target.spaceId,
            agentId: target.id,
            agentVersion: target.activeVersion,
            mode: "sync",
            agent: {
              provider: target.config.modelProvider,
              model: target.config.modelId,
              thinkingLevel: target.config.thinkingLevel,
              systemPrompt: target.config.systemPrompt,
            },
            skills: target.config.skillNames,
            mcpServers: target.config.mcpServerIds,
            customTools: target.config.customToolIds ?? [],
            builtinTools: target.config.builtinTools,
            toolPolicy: target.config.toolPolicy,
            contextPolicy: target.config.contextPolicy,
            input: { prompt: question },
            callerContext: input.callerContext,
            metadata: {
              _delegationDepth: delegationDepth + 1,
              _consultedBy: session.agentId ?? session.id,
            },
          });
          if (subRun.status === "failed") {
            throw new Error(subRun.error?.message || "协同 Agent 执行失败");
          }
          return {
            agentName: target.name,
            answer: subRun.outputText || "(无回复内容)",
          };
        },
        runSubagent: async (task, subSystemPrompt) => {
          const subRun = await this.startRun({
            spaceId: session.spaceId,
            agentId: session.agentId,
            agentVersion: session.agentVersion,
            mode: "sync",
            agent: {
              ...effectiveAgent,
              ...(subSystemPrompt ? { systemPrompt: subSystemPrompt } : {}),
            },
            skills: effectiveSkillNames,
            mcpServers: effectiveMcpIds,
            customTools: effectiveCustomToolIds,
            builtinTools: effectiveBuiltinTools,
            toolPolicy: effectiveToolPolicy,
            contextPolicy: session.contextPolicy,
            input: { prompt: task },
            callerContext: input.callerContext,
            metadata: {
              _delegationDepth: delegationDepth + 1,
              _parentRunId: run.id,
            },
          });
          if (subRun.status === "failed") {
            throw new Error(subRun.error?.message || "子 Agent 执行失败");
          }
          return { output: subRun.outputText || "(无回复内容)" };
        },
        onWidgetCreated: (widget) => {
          createdWidgets.push(widget);
          this.eventBus.emit(run.id, session.id, "widget.created", { widget });
        },
      });

      // Load online Custom Tools attached to this session/run
      const customToolRecords = [];
      for (const toolId of effectiveCustomToolIds) {
        const rec = await this.store.getCustomTool(toolId);
        if (rec && rec.enabled !== false) customToolRecords.push(rec);
      }
      const customAgentTools = buildCustomAgentTools(
        customToolRecords,
        input.callerContext,
      );

      // Wrap wait_external_task so we capture ExternalTaskWaitSignal cleanly
      const allTools = [
        ...builtinTools,
        ...sandboxTools,
        ...customAgentTools,
        ...mcpTools,
        ...this.getHostTools(),
      ].map(
        (tool) => ({
          ...tool,
          execute: async (
            toolCallId: string,
            params: unknown,
            signal?: AbortSignal,
            onUpdate?: any,
          ) => {
            try {
              return await tool.execute(toolCallId, params, signal, onUpdate);
            } catch (err) {
              if (err instanceof ExternalTaskWaitSignal) {
                capturedExternalWait = err;
              }
              throw err;
            }
          },
        }),
      );

      const transcript = await this.store.getSessionTranscript(session.id);
      const modelSettings = await this.store.getModelSettings();

      managedSession = await createManagedPiSession({
        sessionId: session.id,
        config: this.config,
        modelSettings,
        agentConfig: effectiveAgent,
        contextPolicy: effectiveContextPolicy,
        systemPrompt,
        tools: allTools,
        policyGuard: new PolicyGuard(effectiveToolPolicy),
        approvedToolCallIds,
        transcriptEntries: transcript,
        onTextDelta: (delta) => {
          this.eventBus.emit(run.id, session.id, "message.delta", { delta });
        },
        onToolStart: (entry) => {
          run.metrics.toolCalls += 1;
          run.toolAudit.push(entry);
          const rawInput =
            entry.input && typeof entry.input === "object" && !Array.isArray(entry.input)
              ? (entry.input as Record<string, unknown>)
              : undefined;
          const inputHint = rawInput
            ? {
                action: typeof rawInput.action === "string" ? rawInput.action : undefined,
                target: typeof rawInput.target === "string" ? rawInput.target : undefined,
                name: typeof rawInput.name === "string" ? rawInput.name : undefined,
                query:
                  typeof rawInput.query === "string"
                    ? rawInput.query.slice(0, 80)
                    : undefined,
              }
            : undefined;
          this.eventBus.emit(run.id, session.id, "tool.start", {
            toolCallId: entry.toolCallId,
            toolName: entry.toolName,
            status: entry.status,
            inputHint,
          });
        },
        onToolEnd: (entry) => {
          if (entry.isError) run.metrics.toolErrors += 1;
          const idx = run.toolAudit.findIndex(
            (item) => item.toolCallId === entry.toolCallId,
          );
          if (idx >= 0) run.toolAudit[idx] = entry;
          else run.toolAudit.push(entry);
          this.eventBus.emit(run.id, session.id, "tool.end", {
            toolCallId: entry.toolCallId,
            toolName: entry.toolName,
            isError: entry.isError,
            durationMs: entry.durationMs,
          });
        },
        onCompactionStart: () => {
          run.status = "compacting";
          this.eventBus.emit(run.id, session.id, "context.compacting", {});
        },
        onCompactionEnd: () => {
          run.status = "running";
          run.metrics.compactionCount += 1;
          session.stats.compactionCount += 1;
          this.eventBus.emit(run.id, session.id, "context.compacted", {
            compactionCount: run.metrics.compactionCount,
          });
          enqueueCheckpoint();
        },
        onTurnEnd: () => {
          enqueueCheckpoint();
        },
        onMaxTurnsExceeded: (turn, limit) => {
          maxTurnsBreach = { turn, limit };
        },
        onApprovalRequired: (signal) => {
          capturedApproval = signal;
          void managedSession?.session.abort();
        },
      });

      const baseUserTurn = buildUserTurnMessage(
        input.input.prompt,
        input.input.payload,
      );
      const effectiveSchema = input.outputSchema ?? run.outputSchema;
      const userTurn = effectiveSchema
        ? `${baseUserTurn}\n\n<output_schema>\nYou MUST respond with valid JSON conforming strictly to this JSON Schema:\n${JSON.stringify(effectiveSchema, null, 2)}\n</output_schema>`
        : baseUserTurn;

      // Pre-turn context budget check and automatic compaction
      const compactionOutcome = await managedSession.compactIfNeeded(userTurn);
      if (compactionOutcome === "compacted") {
        run.metrics.compactionCount += 1;
        session.stats.compactionCount += 1;
      }

      const abortHandler = () => {
        void managedSession?.session.abort();
      };
      controller.signal.addEventListener("abort", abortHandler, { once: true });

      try {
        const promptImages = (input.input.images ?? [])
          .filter((img) => img.data && img.data !== "[omitted]" && img.mimeType)
          .map((img) => ({
            type: "image" as const,
            data: img.data,
            mimeType: img.mimeType,
          }));
        await managedSession.session.prompt(
          userTurn,
          promptImages.length > 0 ? { images: promptImages } : undefined,
        );
      } finally {
        controller.signal.removeEventListener("abort", abortHandler);
      }

      // Structured output validation with 1 automatic correction turn if schema mismatches
      if (
        effectiveSchema &&
        !capturedApproval &&
        !capturedExternalWait &&
        !controller.signal.aborted
      ) {
        let candidateText = extractAssistantText(
          managedSession.session.agent.state.messages ?? [],
        );
        let validation = validateStructuredOutput(
          candidateText,
          effectiveSchema as JsonSchemaLike,
        );
        if (!validation.ok) {
          const repairPrompt = `Your previous output did not satisfy the required JSON Schema.\nErrors:\n- ${validation.errors.join("\n- ")}\nRespond ONLY with corrected valid JSON matching the schema.`;
          await managedSession.session.prompt(repairPrompt);
          candidateText = extractAssistantText(
            managedSession.session.agent.state.messages ?? [],
          );
          validation = validateStructuredOutput(
            candidateText,
            effectiveSchema as JsonSchemaLike,
          );
        }
        if (validation.ok) {
          run.outputData = validation.data;
        } else {
          throw new Error(
            `Structured output failed schema validation: ${validation.errors.join("; ")}`,
          );
        }
      }

      // Wait for any in-flight turn checkpoints and persist final transcript snapshot
      await checkpointChain;
      await this.store.saveSessionTranscript(
        session.id,
        managedSession.exportTranscript(),
      );

      const postBudget = managedSession.estimateBudget("");
      run.metrics.inputTokens = postBudget.inputTokens;
      run.metrics.durationMs = Date.now() - startedAtMs;

      if (maxTurnsBreach) {
        run.status = "failed";
        run.error = {
          code: "MAX_TURNS_EXCEEDED",
          message: `Run aborted after exceeding maxTurns limit (${maxTurnsBreach.limit}).`,
        };
        run.completedAt = new Date().toISOString();
        run.updatedAt = run.completedAt;
        await this.store.saveRun(run);
        this.eventBus.emit(run.id, session.id, "run.failed", {
          error: run.error,
        });
        await this.notifyCallback(run);
        return;
      }

      if (capturedApproval) {
        run.status = "waiting_approval";
        run.pendingApproval = {
          approvalId: `apr_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          toolCallId: capturedApproval.toolCallId,
          toolName: capturedApproval.toolName,
          toolInput: capturedApproval.toolInput,
          reason: capturedApproval.reason,
          requestedAt: new Date().toISOString(),
        };
        run.updatedAt = new Date().toISOString();
        await this.store.saveRun(run);
        this.eventBus.emit(run.id, session.id, "approval.required", {
          pendingApproval: run.pendingApproval,
        });
        await this.notifyCallback(run);
        return;
      }

      if (capturedExternalWait) {
        run.status = "waiting_external";
        run.pendingExternal = {
          externalJobId: capturedExternalWait.externalJobId,
          toolCallId: capturedExternalWait.toolCallId,
          toolName: capturedExternalWait.toolName,
          summary: capturedExternalWait.summary,
          metadata: capturedExternalWait.metadata,
          requestedAt: new Date().toISOString(),
        };
        run.updatedAt = new Date().toISOString();
        await this.store.saveRun(run);
        this.eventBus.emit(run.id, session.id, "external.waiting", {
          pendingExternal: run.pendingExternal,
        });
        await this.notifyCallback(run);
        return;
      }

      if (controller.signal.aborted) {
        if (timedOut) {
          run.status = "failed";
          run.error = {
            code: "RUN_TIMEOUT",
            message: `执行超时（已超过 ${Math.round(timeoutMs / 1000)} 秒），可尝试缩小查询范围或拆分问题`,
          };
          run.completedAt = new Date().toISOString();
          run.updatedAt = run.completedAt;
          await this.store.saveRun(run);
          this.eventBus.emit(run.id, session.id, "run.failed", {
            error: run.error,
          });
          await this.notifyCallback(run);
          return;
        }
        run.status = "cancelled";
        run.completedAt = new Date().toISOString();
        run.updatedAt = run.completedAt;
        await this.store.saveRun(run);
        this.eventBus.emit(run.id, session.id, "run.cancelled", {});
        await this.notifyCallback(run);
        return;
      }

      if (shouldUseSandbox && this.sandboxManager) {
        const autoCollected = await this.sandboxManager.finalizeRun(
          session.id,
          run.id,
          exportedSha256s,
        );
        exportedArtifacts.push(...autoCollected);
      }
      if (exportedArtifacts.length > 0) {
        run.artifacts = exportedArtifacts;
      }
      if (createdWidgets.length > 0) {
        run.widgets = createdWidgets;
      }

      const messages = managedSession.session.agent.state.messages ?? [];
      run.outputText = extractAssistantText(messages);
      run.status = "completed";
      run.completedAt = new Date().toISOString();
      run.updatedAt = run.completedAt;
      session.stats.runCount += 1;
      session.stats.totalInputTokens += run.metrics.inputTokens;
      session.updatedAt = run.updatedAt;
      await this.store.saveSession(session);
      await this.store.saveRun(run);

      this.eventBus.emit(run.id, session.id, "run.completed", {
        outputText: run.outputText,
        outputData: run.outputData,
        widgets: run.widgets,
        metrics: run.metrics,
      });
      await this.notifyCallback(run);

      // Async post-run memory distillation (fire-and-forget; never delays user response)
      if (session.agentId) {
        const agentIdForDistill = session.agentId;
        const runSnapshot = { ...run };
        void distillRunMemories({
          config: this.config,
          store: this.store,
          modelSettings,
          agentConfig: effectiveAgent,
          spaceId: session.spaceId,
          agentId: agentIdForDistill,
          run: runSnapshot,
        }).catch(() => {});
      }
    } catch (error) {
      if (capturedApproval) {
        run.status = "waiting_approval";
        run.pendingApproval = {
          approvalId: `apr_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          toolCallId: capturedApproval.toolCallId,
          toolName: capturedApproval.toolName,
          toolInput: capturedApproval.toolInput,
          reason: capturedApproval.reason,
          requestedAt: new Date().toISOString(),
        };
        run.updatedAt = new Date().toISOString();
        await this.store.saveRun(run);
        this.eventBus.emit(run.id, session.id, "approval.required", {
          pendingApproval: run.pendingApproval,
        });
        await this.notifyCallback(run);
        return;
      }

      if (capturedExternalWait) {
        run.status = "waiting_external";
        run.pendingExternal = {
          externalJobId: capturedExternalWait.externalJobId,
          toolCallId: capturedExternalWait.toolCallId,
          toolName: capturedExternalWait.toolName,
          summary: capturedExternalWait.summary,
          metadata: capturedExternalWait.metadata,
          requestedAt: new Date().toISOString(),
        };
        run.updatedAt = new Date().toISOString();
        await this.store.saveRun(run);
        this.eventBus.emit(run.id, session.id, "external.waiting", {
          pendingExternal: run.pendingExternal,
        });
        await this.notifyCallback(run);
        return;
      }

      const isTimeoutAbort = controller.signal.aborted && timedOut;
      run.status = isTimeoutAbort
        ? "failed"
        : controller.signal.aborted
          ? "cancelled"
          : "failed";
      run.error = {
        code: isTimeoutAbort
          ? "RUN_TIMEOUT"
          : controller.signal.aborted
            ? "RUN_CANCELLED"
            : "RUN_EXECUTION_ERROR",
        message: isTimeoutAbort
          ? `执行超时（已超过 ${Math.round(timeoutMs / 1000)} 秒），可尝试缩小查询范围或拆分问题`
          : error instanceof Error
            ? error.message
            : String(error),
      };
      run.metrics.durationMs = Date.now() - startedAtMs;
      run.completedAt = new Date().toISOString();
      run.updatedAt = run.completedAt;
      await this.store.saveRun(run);
      this.eventBus.emit(
        run.id,
        session.id,
        run.status === "cancelled" ? "run.cancelled" : "run.failed",
        { error: run.error },
      );
      await this.notifyCallback(run);
    } finally {
      clearTimeout(timer);
      if (leaseHeartbeat) clearInterval(leaseHeartbeat);
      this.abortControllers.delete(run.id);
      this.activeCount = Math.max(0, this.activeCount - 1);
      if (managedSession) {
        await managedSession.dispose().catch(() => {});
      }
      await Promise.all(connectedMcps.map((mcp) => mcp.close()));
      if (lockAcquired) {
        await this.store.releaseSessionLock(session.id, lockOwner).catch(() => {});
      }
    }
  }

  private async notifyCallback(run: RunRecord): Promise<void> {
    if (!run.callbackUrl) return;
    await dispatchSignedWebhook(
      run.callbackUrl,
      {
        event: `run.${run.status}`,
        runId: run.id,
        sessionId: run.sessionId,
        status: run.status,
        outputText: run.outputText,
        outputData: run.outputData,
        artifacts: run.artifacts,
        error: run.error,
        pendingApproval: run.pendingApproval,
        pendingExternal: run.pendingExternal,
        metrics: run.metrics,
        timestamp: new Date().toISOString(),
      },
      { secret: this.config.webhookSecret },
    ).catch(() => {});
  }
}
