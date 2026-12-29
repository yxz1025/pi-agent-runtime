import { randomUUID } from "node:crypto";
import type { RuntimeConfig } from "../config.ts";
import type { StateStore } from "../store/store.ts";
import type {
  AgentMemoryRecord,
  AgentModelConfig,
  ModelSettings,
  RunRecord,
  ToolAuditEntry,
} from "../types.ts";
import { getBuiltinModelPreset } from "./model-presets.ts";

const IGNORED_TOOLS_FOR_DISTILL = new Set([
  "tool_search",
  "memory_recall",
  "memory_write",
]);

function extractSearchTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  // English / alphanumeric tokens (including prefixes like "sh", "wx", table names)
  for (const m of lower.matchAll(/[a-z0-9_]{2,}/g)) {
    tokens.add(m[0]);
    // Also add 2-char letter prefix for order numbers like SH261225... -> "sh"
    const prefixMatch = m[0].match(/^([a-z]{2,4})\d{4,}$/);
    if (prefixMatch) tokens.add(prefixMatch[1]);
  }
  // Chinese 2-char bigrams for semantic matching
  const cjk = lower.replace(/[^\u4e00-\u9fa5]/g, "");
  for (let i = 0; i < cjk.length - 1; i++) {
    tokens.add(cjk.slice(i, i + 2));
  }
  return [...tokens];
}

/**
 * Ranks an Agent's long-term memories by relevance to the current user prompt
 * (with recency tie-breaking) and trims to a safe character budget.
 */
export function selectRelevantMemories(
  memories: AgentMemoryRecord[],
  userPrompt: string,
  maxItems = 15,
  maxChars = 4000,
): AgentMemoryRecord[] {
  if (!memories.length) return [];
  const tokens = extractSearchTokens(userPrompt);

  const scored = memories.map((mem, idx) => {
    const haystack = [
      mem.key ?? "",
      mem.category ?? "",
      (mem.tags ?? []).join(" "),
      mem.content,
    ]
      .join(" ")
      .toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) {
        score += tok.length >= 3 ? 2 : 1;
      }
    }
    // Slight recency preference (listAgentMemories is already ordered by updated_at DESC)
    return { mem, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);

  const selected: AgentMemoryRecord[] = [];
  let totalChars = 0;
  for (const item of scored) {
    if (selected.length >= maxItems) break;
    const len = (item.mem.key?.length ?? 0) + item.mem.content.length + 32;
    if (selected.length > 0 && totalChars + len > maxChars) break;
    selected.push(item.mem);
    totalChars += len;
  }
  return selected;
}

function resolveDistillerLlm(
  config: RuntimeConfig,
  modelSettings: ModelSettings | undefined,
  agentConfig: AgentModelConfig,
): { provider: string; modelId: string; apiKey: string; baseUrl: string } | null {
  const provider =
    agentConfig.provider ??
    modelSettings?.defaultProvider ??
    config.defaultModel.provider;
  const providerSetting = modelSettings?.providers?.[provider];
  const preset = getBuiltinModelPreset(provider);
  const modelId =
    agentConfig.model ??
    providerSetting?.defaultModel ??
    modelSettings?.defaultModelId ??
    preset?.defaultModel ??
    config.defaultModel.modelId;

  const apiKey =
    agentConfig.apiKey ||
    providerSetting?.apiKey ||
    (provider === "anthropic"
      ? config.providerKeys.anthropicApiKey
      : provider === "deepseek"
        ? config.providerKeys.deepseekApiKey
        : provider === "openrouter"
          ? config.providerKeys.openrouterApiKey
          : provider === "openai"
            ? config.providerKeys.openaiApiKey
            : "");

  if (!apiKey) return null;

  const baseUrl = (
    agentConfig.baseUrl ||
    providerSetting?.baseUrl ||
    preset?.baseUrl ||
    (provider === "openai"
      ? "https://api.openai.com/v1"
      : provider === "openai-compatible"
        ? config.providerKeys.openaiBaseUrl || "https://api.openai.com/v1"
        : "")
  ).replace(/\/+$/, "");

  if (!baseUrl) return null;
  return { provider, modelId, apiKey, baseUrl };
}

function compactToolTrace(audit: ToolAuditEntry[]): string {
  const meaningful = audit.filter(
    (e) => !e.isError && !IGNORED_TOOLS_FOR_DISTILL.has(e.toolName.toLowerCase()),
  );
  // Prefer the last 25 meaningful calls (where actual hits usually happen)
  const slice = meaningful.slice(-25);
  return slice
    .map((e, i) => {
      let inputStr = "";
      try {
        inputStr = typeof e.input === "string" ? e.input : JSON.stringify(e.input ?? {});
      } catch {
        inputStr = "";
      }
      if (inputStr.length > 260) inputStr = `${inputStr.slice(0, 260)}...`;
      return `${i + 1}. ${e.toolName}(${inputStr})`;
    })
    .join("\n");
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export interface DistillRunMemoryOptions {
  config: RuntimeConfig;
  store: StateStore;
  modelSettings?: ModelSettings;
  agentConfig: AgentModelConfig;
  spaceId?: string;
  agentId: string;
  run: RunRecord;
}

/**
 * Post-run asynchronous memory distillation.
 * After a complex, multi-tool run succeeds, extracts reusable domain patterns
 * (DB/table/column routes, log sources, code repo paths, business rules)
 * and persists them into ar_agent_memories so subsequent runs skip blind exploration.
 */
export async function distillRunMemories(
  opts: DistillRunMemoryOptions,
): Promise<number> {
  const { run, agentId, spaceId, store } = opts;
  const outputText = (run.outputText ?? "").trim();
  if (outputText.length < 40) return 0;

  const meaningfulSuccessTools = (run.toolAudit ?? []).filter(
    (e) => !e.isError && !IGNORED_TOOLS_FOR_DISTILL.has(e.toolName.toLowerCase()),
  );
  // Trigger only when real multi-step investigation happened
  if (meaningfulSuccessTools.length < 2 && (run.toolAudit?.length ?? 0) < 4) {
    return 0;
  }

  const llm = resolveDistillerLlm(opts.config, opts.modelSettings, opts.agentConfig);
  if (!llm || llm.provider === "anthropic") {
    return 0;
  }

  const existing = await store.listAgentMemories({ agentId, limit: 30 });
  const existingSummary = existing.length
    ? existing
        .map((m) => `- key="${m.key ?? m.id}" [${m.category ?? "general"}]: ${m.content.slice(0, 160)}`)
        .join("\n")
    : "（暂无已有记忆）";

  const trace = compactToolTrace(run.toolAudit ?? []);
  const userPromptSnippet = (run.input?.prompt ?? "").slice(0, 400);
  const answerSnippet = outputText.slice(0, 1200);

  const systemInstruction = [
    "你是 Agent 长期经验提炼器。你的任务是从一次成功的复杂排查记录中，提取**可跨会话复用的稳定经验**，帮助该 Agent 下次遇到同类问题时一步直达，不再盲目搜表或重复试错。",
    "",
    "严格规则：",
    "1. 只提取可复用的结构化规律，例如：单号/卡号前缀对应哪个数据源（MCP 名）、哪几张核心表、关键字段名、表关联键、字典表/状态码口径、AIOps 日志源、GitLab 仓库名/核心文件路径、稳定业务规则。",
    "2. **严禁记录一次性实例数据**：禁止写入具体单号（如 SH26122500000003）、具体用户名/手机号/金额/某天具体报错值；单号必须抽象为前缀规律（如「SH 开头售后单」）。",
    "3. 如果已有记忆中存在同类 `key`，请沿用该 `key` 并输出合并更新后的更完整版本，避免重复建条目。",
    "4. 如果本次对话没有值得复用的新路径/表结构/规则（例如只是闲聊、简单问答、或未查到有效结果），必须返回 `{\"memories\": []}`。",
    "5. 每次最多返回 2 条高价值记忆，每条 `content` 控制在 300 字以内、信息密度高。",
    "6. 只输出严格 JSON，不要输出任何额外解释：",
    '{"memories":[{"key":"英文下划线稳定标识","category":"db_route|log_route|code_route|business_rule","content":"具体可复用经验","tags":["关键词1","关键词2"]}]}',
  ].join("\n");

  const userContent = [
    `## 本次用户提问\n${userPromptSnippet}`,
    `## 成功执行的工具轨迹\n${trace}`,
    `## 最终答复摘要\n${answerSnippet}`,
    `## 该 Agent 已有长期记忆\n${existingSummary}`,
  ].join("\n\n");

  const response = await fetch(`${llm.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${llm.apiKey}`,
    },
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify({
      model: llm.modelId,
      temperature: 0.1,
      max_tokens: 800,
      messages: [
        { role: "system", content: systemInstruction },
        { role: "user", content: userContent },
      ],
    }),
  });

  if (!response.ok) return 0;
  const payload = (await response.json().catch(() => ({}))) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const rawText = payload.choices?.[0]?.message?.content ?? "";
  const parsed = extractJsonObject(rawText);
  const rawMemories = Array.isArray(parsed?.memories) ? parsed.memories : [];
  if (rawMemories.length === 0) return 0;

  let savedCount = 0;
  for (const item of rawMemories.slice(0, 2)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const content = typeof rec.content === "string" ? rec.content.trim() : "";
    if (content.length < 15) continue;
    const key =
      typeof rec.key === "string" && rec.key.trim()
        ? rec.key.trim().slice(0, 80)
        : undefined;
    const category =
      typeof rec.category === "string" && rec.category.trim()
        ? rec.category.trim().slice(0, 40)
        : "auto_distilled";
    const tags = Array.isArray(rec.tags)
      ? rec.tags
          .map((t) => String(t).trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];

    const existingMatch = key
      ? existing.find((m) => m.key?.toLowerCase() === key.toLowerCase())
      : undefined;
    const now = new Date().toISOString();
    const record: AgentMemoryRecord = {
      id: existingMatch?.id ?? `mem_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      spaceId,
      agentId,
      key,
      category,
      content: content.slice(0, 1200),
      tags,
      createdAt: existingMatch?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveAgentMemory(record);
    savedCount += 1;
  }

  return savedCount;
}
