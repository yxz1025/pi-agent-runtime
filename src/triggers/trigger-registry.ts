import type { StateStore } from "../store/store.ts";
import type {
  CallerContext,
  RunMode,
  RunRecord,
  StartRunInput,
  TriggerConfig,
} from "../types.ts";

function renderTemplate(
  template: string,
  payload: Record<string, unknown>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, path) => {
    const segments = String(path).split(".");
    let current: unknown = payload;
    for (const segment of segments) {
      if (current && typeof current === "object" && segment in current) {
        current = (current as Record<string, unknown>)[segment];
      } else {
        return "";
      }
    }
    if (current === undefined || current === null) return "";
    return typeof current === "string" ? current : JSON.stringify(current);
  });
}

export class TriggerRegistry {
  constructor(
    private readonly store: StateStore,
    private readonly startRun: (input: StartRunInput) => Promise<RunRecord>,
    private readonly onFired?: (trigger: TriggerConfig, run: RunRecord) => void,
  ) {}

  async list(): Promise<TriggerConfig[]> {
    return this.store.listTriggers();
  }

  async get(id: string): Promise<TriggerConfig | undefined> {
    return this.store.getTrigger(id);
  }

  async upsert(
    id: string,
    input: Omit<TriggerConfig, "id" | "createdAt" | "updatedAt">,
  ): Promise<TriggerConfig> {
    const existing = await this.store.getTrigger(id);
    const now = new Date().toISOString();
    const record: TriggerConfig = {
      ...input,
      id,
      enabled: input.enabled ?? true,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await this.store.saveTrigger(record);
    return record;
  }

  async remove(id: string): Promise<boolean> {
    return this.store.deleteTrigger(id);
  }

  async fire(
    triggerId: string,
    opts: {
      payload?: Record<string, unknown>;
      idempotencyKey?: string;
      mode?: RunMode;
      callerContext?: CallerContext;
      force?: boolean;
    } = {},
  ): Promise<RunRecord> {
    const trigger = await this.store.getTrigger(triggerId);
    if (!trigger) {
      throw new Error(`Trigger "${triggerId}" not found.`);
    }
    if (!trigger.enabled && !opts.force) {
      throw new Error(`Trigger "${triggerId}" is disabled.`);
    }

    const payload = opts.payload ?? {};
    const renderedPrompt = renderTemplate(trigger.promptTemplate, payload);

    const run = await this.startRun({
      sessionId: trigger.sessionId,
      spaceId: trigger.spaceId,
      agentId: trigger.agentId,
      idempotencyKey: opts.idempotencyKey,
      mode: opts.mode ?? "async",
      agent: trigger.agent,
      contextPolicy: trigger.contextPolicy,
      input: {
        prompt: renderedPrompt,
        payload,
      },
      skills: trigger.skills,
      mcpServers: trigger.mcpServers,
      builtinTools: trigger.builtinTools,
      toolPolicy: trigger.toolPolicy,
      callerContext: opts.callerContext,
      callbackUrl: trigger.callbackUrl,
      timeoutMs: trigger.timeoutMs,
      metadata: { triggerId: trigger.id, triggerName: trigger.name },
    });

    trigger.lastFiredAt = new Date().toISOString();
    trigger.lastRunId = run.id;
    trigger.lastStatus = run.status;
    trigger.updatedAt = trigger.lastFiredAt;
    await this.store.saveTrigger(trigger).catch(() => {});
    this.onFired?.(trigger, run);
    return run;
  }
}
