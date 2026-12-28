import type { AgentTool } from "@earendil-works/pi-agent-core";
import { estimateTokens as estimatePiMessageTokens } from "@earendil-works/pi-coding-agent";
import type { ContextBudgetEstimate } from "../types.ts";

const TOKEN_CHARACTERS = 4;
const REQUEST_SAFETY_TOKENS = 2_048;
const MIN_COMPACTABLE_HISTORY_TOKENS = 2_048;
const DEFAULT_PRE_TURN_COMPACTION_THRESHOLD = 0.3;
const DEFAULT_PRE_TURN_COMPACTION_MAX_TOKENS = 64_000;

export type HistoryCompactionOutcome = "skipped" | "compacted" | "unavailable";

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(value);
  }
}

export function estimateTokens(value: unknown): number {
  if (typeof value === "string") {
    return Math.ceil(value.length / TOKEN_CHARACTERS);
  }
  if (
    value &&
    typeof value === "object" &&
    typeof (value as { role?: unknown }).role === "string"
  ) {
    try {
      return estimatePiMessageTokens(
        value as Parameters<typeof estimatePiMessageTokens>[0],
      );
    } catch {
      return Math.ceil(safeJson(value).length / TOKEN_CHARACTERS);
    }
  }
  return Math.ceil(safeJson(value).length / TOKEN_CHARACTERS);
}

export function estimateToolTokens(tool: AgentTool<any>): number {
  return (
    estimateTokens({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }) + 24
  );
}

export function estimateContextBudget(input: {
  contextWindow: number;
  maxOutputTokens: number;
  systemPrompt: string;
  userPrompt: string;
  history: readonly unknown[];
  tools: readonly AgentTool<any>[];
}): ContextBudgetEstimate {
  const systemTokens = estimateTokens(input.systemPrompt);
  const userTokens = estimateTokens(input.userPrompt);
  const historyTokens = input.history.reduce<number>((total, message) => {
    if (
      message &&
      typeof message === "object" &&
      (message as { role?: unknown }).role === "system"
    ) {
      return total;
    }
    return total + estimateTokens(message);
  }, 0);
  const toolTokens = input.tools.reduce<number>(
    (total, tool) => total + estimateToolTokens(tool),
    0,
  );
  const inputTokens = systemTokens + userTokens + historyTokens + toolTokens;
  const outputReserve = Math.max(
    1,
    Math.min(input.maxOutputTokens, Math.floor(input.contextWindow * 0.5)),
  );
  const safeInputTokens = Math.max(
    1,
    input.contextWindow - outputReserve - REQUEST_SAFETY_TOKENS,
  );
  const overflowTokens = Math.max(0, inputTokens - safeInputTokens);
  const utilization = Number((inputTokens / safeInputTokens).toFixed(4));

  return {
    systemTokens,
    userTokens,
    historyTokens,
    toolTokens,
    inputTokens,
    safeInputTokens,
    overflowTokens,
    utilization,
  };
}

export function shouldAttemptHistoryCompaction(
  budget: ContextBudgetEstimate,
  canCompact: boolean,
  threshold = DEFAULT_PRE_TURN_COMPACTION_THRESHOLD,
  maxTokens = DEFAULT_PRE_TURN_COMPACTION_MAX_TOKENS,
): boolean {
  const fixedInputTokens = budget.inputTokens - budget.historyTokens;
  const triggerTokens = Math.min(
    budget.safeInputTokens * threshold,
    maxTokens > 0 ? maxTokens : DEFAULT_PRE_TURN_COMPACTION_MAX_TOKENS,
  );
  return (
    canCompact &&
    budget.inputTokens >= triggerTokens &&
    budget.historyTokens > MIN_COMPACTABLE_HISTORY_TOKENS &&
    fixedInputTokens <= budget.safeInputTokens
  );
}

export function isNoopHistoryCompactionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("Nothing to compact") ||
    message.includes("Already compacted")
  );
}

export async function compactHistoryForBudget(input: {
  budget: ContextBudgetEstimate;
  canCompact: boolean;
  threshold?: number;
  maxTokens?: number;
  compact: () => Promise<unknown>;
}): Promise<HistoryCompactionOutcome> {
  if (
    !shouldAttemptHistoryCompaction(
      input.budget,
      input.canCompact,
      input.threshold,
      input.maxTokens,
    )
  ) {
    return input.canCompact ? "skipped" : "unavailable";
  }
  try {
    await input.compact();
    return "compacted";
  } catch (error) {
    if (isNoopHistoryCompactionError(error)) return "unavailable";
    throw error;
  }
}

export function formatContextCapacityMessage(
  modelName: string,
  budget: ContextBudgetEstimate,
): string {
  const usage =
    `Estimated input (${budget.inputTokens} tokens) exceeds safe input capacity ` +
    `(${budget.safeInputTokens} tokens) for model ${modelName}.`;
  const fixedTokens = budget.inputTokens - budget.historyTokens;
  if (fixedTokens > budget.safeInputTokens) {
    return `${usage} System prompt, skills, or attached tools consume too much context; reduce enabled tools/skills or use a larger-context model.`;
  }
  return `${usage} Compact the session or start a new session.`;
}
