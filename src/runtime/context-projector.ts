export interface ContextProjectionResult<T> {
  messages: T[];
  truncatedCount: number;
  removedCharacters: number;
}

const DEFAULT_MAX_TOOL_RESULT_CHARS = 16_000;

function truncateText(text: string, maxChars: number): { text: string; removed: number } {
  if (text.length <= maxChars) return { text, removed: 0 };
  const headSize = Math.floor(maxChars * 0.7);
  const tailSize = Math.max(200, maxChars - headSize - 120);
  const omitted = text.length - headSize - tailSize;
  const projected =
    `${text.slice(0, headSize)}\n\n` +
    `[... truncated ${omitted} characters by agent-runtime context projector (original=${text.length} chars) ...]\n\n` +
    `${text.slice(text.length - tailSize)}`;
  return { text: projected, removed: omitted };
}

/**
 * Projects oversized tool results in the message list before each LLM request
 * so a single large external API/MCP payload does not blow the context window.
 */
export function projectContextMessages<T>(
  messages: T[],
  maxToolResultChars = DEFAULT_MAX_TOOL_RESULT_CHARS,
): ContextProjectionResult<T> {
  let truncatedCount = 0;
  let removedCharacters = 0;

  const projected = messages.map((msg) => {
    if (!msg || typeof msg !== "object") return msg;
    const record = msg as Record<string, unknown>;
    if (record.role !== "toolResult") return msg;

    const content = record.content;
    if (typeof content === "string") {
      const cut = truncateText(content, maxToolResultChars);
      if (cut.removed > 0) {
        truncatedCount += 1;
        removedCharacters += cut.removed;
        return { ...record, content: cut.text } as T;
      }
      return msg;
    }

    if (Array.isArray(content)) {
      let changed = false;
      const nextContent = content.map((part) => {
        if (
          part &&
          typeof part === "object" &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string"
        ) {
          const cut = truncateText(
            (part as { text: string }).text,
            maxToolResultChars,
          );
          if (cut.removed > 0) {
            changed = true;
            truncatedCount += 1;
            removedCharacters += cut.removed;
            return { ...part, text: cut.text };
          }
        }
        return part;
      });
      if (changed) {
        return { ...record, content: nextContent } as T;
      }
    }

    return msg;
  });

  return { messages: projected, truncatedCount, removedCharacters };
}
