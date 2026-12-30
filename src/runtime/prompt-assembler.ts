import type {
  AgentMemoryRecord,
  AgentProfileOverlay,
  CallerContext,
  SkillMetadata,
} from "../types.ts";

export interface PromptAssemblyInput {
  baseSystemPrompt?: string;
  profile?: AgentProfileOverlay;
  skills: SkillMetadata[];
  memories?: AgentMemoryRecord[];
  envVarKeys?: string[];
  callerContext?: CallerContext;
}

const DEFAULT_BASE_SYSTEM_PROMPT = [
  "You are a reliable, domain-agnostic autonomous agent running inside agent-runtime.",
  "Core rules:",
  "1. Never fabricate external data, metrics, or execution results. Always use attached tools when external data or actions are required.",
  "2. When skills are listed below, call `read_skill` on demand before following a skill's procedure.",
  "3. Keep responses concise, structured, and verifiable.",
].join("\n");

/**
 * Layered prompt assembly preserving pi-agent-claw's additive overlay principle:
 * Base system prompt -> Profile overlay (additive, never replaces base) -> Skill index -> Caller context.
 */
export function assembleSystemPrompt(input: PromptAssemblyInput): string {
  const sections: string[] = [];

  sections.push(
    input.baseSystemPrompt?.trim()
      ? `${DEFAULT_BASE_SYSTEM_PROMPT}\n\n## Runtime Instructions\n${input.baseSystemPrompt.trim()}`
      : DEFAULT_BASE_SYSTEM_PROMPT,
  );

  if (input.profile) {
    const profileLines = [
      `## Active Profile Overlay (${input.profile.name ?? input.profile.id})`,
      input.profile.instructions.trim(),
    ];
    if (input.profile.guidelines && input.profile.guidelines.length > 0) {
      profileLines.push(
        "### Guidelines",
        ...input.profile.guidelines.map((line) => `- ${line}`),
      );
    }
    if (input.profile.preferredTools && input.profile.preferredTools.length > 0) {
      profileLines.push(
        `### Preferred Tools\n${input.profile.preferredTools.join(", ")}`,
      );
    }
    sections.push(profileLines.join("\n"));
  }

  if (input.skills.length > 0) {
    const skillLines = input.skills.map(
      (skill) =>
        `- **${skill.name}**: ${skill.description || "No description provided."}`,
    );
    sections.push(
      `## Available Skills (call \`read_skill\` when applicable)\n${skillLines.join("\n")}`,
    );
  }

  if (input.memories && input.memories.length > 0) {
    const memLines = input.memories.map((mem) => {
      const label = [mem.category, mem.key].filter(Boolean).join("/");
      const tagSuffix = mem.tags?.length ? ` [标签: ${mem.tags.join(", ")}]` : "";
      return `- ${label ? `**${label}**: ` : ""}${mem.content}${tagSuffix}`;
    });
    sections.push(
      [
        "## Long-Term Memory & Distilled Playbooks (优先复用，避免重复摸索)",
        "以下是你过去成功排查后沉淀的可复用经验（库表路由、字段口径、日志/代码路径等）。若当前问题匹配其中条目，请直接按经验执行查询，无需重新全库搜表；若实际查询结果与记忆有出入，以最新实查结果为准并用 `memory_write` 更新该条记忆：",
        ...memLines,
      ].join("\n"),
    );
  }

  if (input.envVarKeys && input.envVarKeys.length > 0) {
    sections.push(
      [
        "## Configured Environment Variables (names only; values injected securely at runtime)",
        `Available keys: ${input.envVarKeys.map((k) => `\`${k}\``).join(", ")}`,
        "- In sandbox scripts (`sandbox_exec`), read them directly via `os.environ[\"KEY\"]` or `$KEY`.",
        "- In `http_request`, reference them via `{{env.KEY}}` inside URL, headers, or body without exposing raw secrets.",
      ].join("\n"),
    );
  }

  if (input.callerContext) {
    const meta: Record<string, unknown> = {};
    if (input.callerContext.tenantId) meta.tenantId = input.callerContext.tenantId;
    if (input.callerContext.userId) meta.userId = input.callerContext.userId;
    if (input.callerContext.roles?.length) meta.roles = input.callerContext.roles;
    if (input.callerContext.traceId) meta.traceId = input.callerContext.traceId;
    if (Object.keys(meta).length > 0) {
      sections.push(`## Caller Context\n\`\`\`json\n${JSON.stringify(meta)}\n\`\`\``);
    }
  }

  return sections.join("\n\n");
}

export function buildUserTurnMessage(
  prompt: string,
  payload?: Record<string, unknown>,
): string {
  if (!payload || Object.keys(payload).length === 0) {
    return prompt;
  }
  return `${prompt}\n\n<input_payload>\n${JSON.stringify(payload, null, 2)}\n</input_payload>`;
}
