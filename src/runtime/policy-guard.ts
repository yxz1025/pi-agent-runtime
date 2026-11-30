import type { ToolPolicy } from "../types.ts";

export type PolicyDecision =
  | { action: "allow" }
  | { action: "deny"; reason: string }
  | { action: "require_approval"; reason: string };

function wildcardToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

function buildCandidateKeys(toolName: string, input: unknown): string[] {
  const keys = [toolName];
  if (toolName === "http_request" && input && typeof input === "object") {
    const method = String((input as { method?: unknown }).method ?? "").toUpperCase();
    const rawUrl = String((input as { url?: unknown }).url ?? "");
    let host = "";
    try {
      host = new URL(rawUrl).hostname;
    } catch {
      host = rawUrl;
    }
    if (method) {
      keys.push(`${toolName}:${method}`);
      if (host) keys.push(`${toolName}:${method}:${host}`);
    }
  }
  return keys;
}

function matchesAny(candidates: string[], patterns?: string[]): string | undefined {
  if (!patterns || patterns.length === 0) return undefined;
  for (const pattern of patterns) {
    const regex = wildcardToRegex(pattern);
    if (candidates.some((candidate) => regex.test(candidate))) {
      return pattern;
    }
  }
  return undefined;
}

export class PolicyGuard {
  constructor(private readonly policy: ToolPolicy = {}) {}

  evaluate(toolName: string, input: unknown): PolicyDecision {
    // Internal Pi discovery/read helpers are safe read-only operations.
    if (
      toolName === "tool_search" ||
      toolName === "codemode" ||
      toolName === "read_skill"
    ) {
      return { action: "allow" };
    }

    const candidates = buildCandidateKeys(toolName, input);

    const deniedPattern = matchesAny(candidates, this.policy.deny);
    if (deniedPattern) {
      return {
        action: "deny",
        reason: `Tool "${toolName}" is denied by policy rule "${deniedPattern}".`,
      };
    }

    const approvalPattern = matchesAny(candidates, this.policy.requireApproval);
    if (approvalPattern) {
      return {
        action: "require_approval",
        reason: `Tool "${toolName}" requires manual approval (rule "${approvalPattern}").`,
      };
    }

    const allowedPattern = matchesAny(candidates, this.policy.allow);
    if (allowedPattern) {
      return { action: "allow" };
    }

    if (this.policy.default === "deny") {
      return {
        action: "deny",
        reason: `Tool "${toolName}" is denied by default tool policy.`,
      };
    }

    return { action: "allow" };
  }
}
