import { randomUUID } from "node:crypto";
import type { RuntimeConfig } from "../config.ts";
import type { StateStore } from "../store/store.ts";
import type {
  AgentMemoryRecord,
  AgentModelConfig,
  ModelSettings,
  RunRecord,
  SkillCandidateDraft,
  ToolAuditEntry,
} from "../types.ts";
import { getBuiltinModelPreset } from "./model-presets.ts";

const IGNORED_TOOLS_FOR_DISTILL = new Set([
  "tool_search",
  "memory_recall",
  "memory_write",
]);

export const SKILL_CANDIDATE_CATEGORY = "skill_candidate";

function sanitizeSkillSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return cleaned || `evolved-skill-${Date.now().toString(36)}`;
}

function extractSearchTokens(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  for (const m of lower.matchAll(/[a-z0-9_]{2,}/g)) {
    tokens.add(m[0]);
    const prefixMatch = m[0].match(/^([a-z]{2,4})\d{4,}$/);
    if (prefixMatch) tokens.add(prefixMatch[1]);
  }
  const cjk = lower.replace(/[^\u4e00-\u9fa5]/g, "");
  for (let i = 0; i < cjk.length - 1; i++) {
    tokens.add(cjk.slice(i, i + 2));
  }
  return [...tokens];
}

/**
 * Ranks an Agent's long-term memories by relevance to the current user prompt
 * (excluding pending/dismissed skill candidates) and trims to a safe character budget.
 */
export function selectRelevantMemories(
  memories: AgentMemoryRecord[],
  userPrompt: string,
  maxItems = 15,
  maxChars = 4000,
): AgentMemoryRecord[] {
  const activeMemories = memories.filter(
    (m) => m.category !== SKILL_CANDIDATE_CATEGORY,
  );
  if (!activeMemories.length) return [];
  const tokens = extractSearchTokens(userPrompt);

  const scored = activeMemories.map((mem, idx) => {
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

/**
 * Positive-evidence heuristic guard: rejects negative/speculative memory contents
 * such as "not found", "lookup failure", or "guess/assume".
 */
function looksLikeNegativeOrSpeculativeMemory(key: string, content: string): boolean {
  const combined = `${key} ${content}`.toLowerCase();
  if (/(not_found|lookup_failure|table_absence|missing_table)/i.test(key)) {
    return true;
  }
  const negativePatterns = [
    /查无此|未查到任何|没有查到|无命中记录|尚无法确认|证据不足|无法确认原因/,
    /推测可能|猜测在|可能位于|待确认表名|未找到对应表/,
    /sql\s*解析失败|工具检索失败|连接超时/,
  ];
  return negativePatterns.some((re) => re.test(combined));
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
 * Post-run asynchronous memory distillation + cross-session Skill Candidate promotion.
 * 1. Hard positive-evidence gate: ONLY distills verified, real data/code/log hits (never misses/guesses).
 * 2. Cross-session recurrence (>= 2 distinct sessions on the same pattern) automatically synthesizes
 *    a pending Skill Candidate scoped to this Agent for human approval.
 */
export async function distillRunMemories(
  opts: DistillRunMemoryOptions,
): Promise<number> {
  const { run, agentId, spaceId, store } = opts;
  const outputText = (run.outputText ?? "").trim();
  if (outputText.length < 40) return 0;

  // Hard pre-filter: if the final answer itself states evidence is insufficient / not found, skip distillation
  if (/^(>?\s*\*?\*?结论\*?\*?[:：]?\s*)?(目前尚无法确认|未查到|未找到|证据不足|无法确认)/m.test(outputText)) {
    return 0;
  }

  const meaningfulSuccessTools = (run.toolAudit ?? []).filter(
    (e) => !e.isError && !IGNORED_TOOLS_FOR_DISTILL.has(e.toolName.toLowerCase()),
  );
  if (meaningfulSuccessTools.length < 2 && (run.toolAudit?.length ?? 0) < 4) {
    return 0;
  }

  const llm = resolveDistillerLlm(opts.config, opts.modelSettings, opts.agentConfig);
  if (!llm || llm.provider === "anthropic") {
    return 0;
  }

  const allExisting = await store.listAgentMemories({ agentId, limit: 60 });
  const existingFacts = allExisting.filter(
    (m) => m.category !== SKILL_CANDIDATE_CATEGORY,
  );
  const existingCandidates = allExisting.filter(
    (m) => m.category === SKILL_CANDIDATE_CATEGORY,
  );

  const existingSummary = existingFacts.length
    ? existingFacts
        .slice(0, 30)
        .map(
          (m) =>
            `- key="${m.key ?? m.id}" [${m.category ?? "general"}] (hits=${m.hitCount ?? 1}): ${m.content.slice(0, 160)}`,
        )
        .join("\n")
    : "（暂无已有记忆）";

  const trace = compactToolTrace(run.toolAudit ?? []);
  const userPromptSnippet = (run.input?.prompt ?? "").slice(0, 400);
  const answerSnippet = outputText.slice(0, 1200);

  const systemInstruction = [
    "你是 Agent 长期经验与技能沉淀器。你的任务是从一次**实查成功**的排查记录中，提取**可跨会话复用的稳定正向经验**。",
    "",
    "硬性门禁（违反任意一条必须返回空数组）：",
    "1. **严禁沉淀负向/未命中/猜测类结论**：如果本次排查是「未查到记录」「查无此表」「ID不存在」「工具失败」「推断可能在某库」「因为A库没有所以归属B库」等负向或推测性结论，**必须返回 `{\"memories\": []}`**，绝对禁止写入记忆！",
    "2. **只沉淀经工具真实命中的正向路径**：只有工具实际返回了真实业务数据、真实存在的库/表/字段、真实命中的日志源或真实读取到的代码仓库与文件路径时，才允许沉淀。",
    "3. **严禁记录一次性实例数据**：禁止写入具体单号/活动ID/用户名/手机号/金额（如 SH26122500000003、3903）；必须抽象为规律（如「SH开头售后单」「抽奖活动ID」）。",
    "4. 如果已有记忆中存在同类 `key`，请沿用完全相同的 `key` 并合并更新为更完整准确的版本。",
    "5. 如果该经验包含完整可复用的多步排查流程，可一并给出 `skillDraft`（含英文 slug `name`、触发 `description`、Markdown 步骤 `body`），系统会在跨会话命中 ≥ 2 次时自动生成待审核的 Agent 专属 Skill 候选。",
    "6. 每次最多返回 2 条高价值正向记忆，每条 `content` 控制在 300 字以内。",
    "7. 只输出严格 JSON，不要输出任何额外解释：",
    '{"memories":[{"key":"英文下划线稳定标识","category":"db_route|log_route|code_route|business_rule","content":"经实查确认的正向经验","tags":["关键词1","关键词2"],"skillDraft":{"name":"english-skill-slug","description":"何时触发此技能","body":"# 排查步骤\\n1. ..."}}]}',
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
      max_tokens: 1200,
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
  const sessionId = run.sessionId;

  for (const item of rawMemories.slice(0, 2)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const content = typeof rec.content === "string" ? rec.content.trim() : "";
    if (content.length < 15) continue;
    const key =
      typeof rec.key === "string" && rec.key.trim()
        ? rec.key.trim().slice(0, 80)
        : undefined;

    if (looksLikeNegativeOrSpeculativeMemory(key ?? "", content)) {
      continue;
    }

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
      ? existingFacts.find((m) => m.key?.toLowerCase() === key.toLowerCase())
      : undefined;
    const prevSessions = existingMatch?.sourceSessionIds ?? [];
    const nextSessions = prevSessions.includes(sessionId)
      ? prevSessions
      : [...prevSessions, sessionId].slice(-20);
    const nextHitCount = Math.max(
      (existingMatch?.hitCount ?? 0) + (prevSessions.includes(sessionId) ? 0 : 1),
      nextSessions.length,
    );

    const now = new Date().toISOString();
    const record: AgentMemoryRecord = {
      id: existingMatch?.id ?? `mem_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      spaceId,
      agentId,
      key,
      category,
      content: content.slice(0, 1200),
      tags,
      hitCount: nextHitCount,
      sourceSessionIds: nextSessions,
      createdAt: existingMatch?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveAgentMemory(record);
    savedCount += 1;

    // Cross-session promotion: once confirmed across >= 2 distinct sessions,
    // automatically synthesize/update a pending Skill Candidate for THIS Agent.
    if (nextSessions.length >= 2) {
      const draftObj =
        rec.skillDraft && typeof rec.skillDraft === "object"
          ? (rec.skillDraft as Record<string, unknown>)
          : undefined;
      const candidateSlug = sanitizeSkillSlug(
        (typeof draftObj?.name === "string" && draftObj.name.trim()) ||
          key ||
          "auto-skill",
      );
      const candKey = `cand:${candidateSlug}`;
      const existingCand = existingCandidates.find(
        (c) => c.key?.toLowerCase() === candKey.toLowerCase(),
      );
      // Respect dismissed or already-approved candidates
      if (
        existingCand?.candidate?.status === "dismissed" ||
        existingCand?.candidate?.status === "approved"
      ) {
        continue;
      }

      const candDescription =
        (typeof draftObj?.description === "string" && draftObj.description.trim()) ||
        content.slice(0, 120);
      const candBody =
        (typeof draftObj?.body === "string" && draftObj.body.trim()) ||
        `# ${candidateSlug}\n\n## 适用场景\n${candDescription}\n\n## 经核实的标准排查路径\n${content}`;

      const candidateDraft: SkillCandidateDraft = {
        name: candidateSlug,
        description: candDescription,
        body: candBody,
        tags,
        status: "pending",
        trigger: "auto",
        hitCount: nextHitCount,
        sourceSessionIds: nextSessions,
      };

      const candRecord: AgentMemoryRecord = {
        id: existingCand?.id ?? `cand_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        spaceId,
        agentId,
        key: candKey,
        category: SKILL_CANDIDATE_CATEGORY,
        content: candDescription,
        tags,
        hitCount: nextHitCount,
        sourceSessionIds: nextSessions,
        candidate: candidateDraft,
        createdAt: existingCand?.createdAt ?? now,
        updatedAt: now,
      };
      await store.saveAgentMemory(candRecord);
    }
  }

  return savedCount;
}
