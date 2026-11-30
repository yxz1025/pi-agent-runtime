export interface BuiltinModelPreset {
  provider: string;
  label: string;
  description: string;
  baseUrl?: string;
  models: string[];
  defaultModel: string;
  contextWindow: number;
  maxOutputTokens: number;
  requiresApiKey: boolean;
}

export const BUILTIN_MODEL_PRESETS: readonly BuiltinModelPreset[] = [
  {
    provider: "deepseek",
    label: "DeepSeek",
    description: "高性价比通用与深度推理模型",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
    defaultModel: "deepseek-chat",
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    requiresApiKey: true,
  },
  {
    provider: "openai",
    label: "OpenAI",
    description: "GPT-4o 与 o3 系列模型",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o-mini", "gpt-4o", "o3-mini"],
    defaultModel: "gpt-4o-mini",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    requiresApiKey: true,
  },
  {
    provider: "anthropic",
    label: "Anthropic Claude",
    description: "长上下文编码与复杂工具调用模型",
    models: ["claude-sonnet-4-5", "claude-3-7-sonnet-latest"],
    defaultModel: "claude-sonnet-4-5",
    contextWindow: 200_000,
    maxOutputTokens: 8_192,
    requiresApiKey: true,
  },
  {
    provider: "qwen",
    label: "通义千问 Qwen",
    description: "阿里云百炼 DashScope 兼容接口",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen-plus", "qwen-max", "qwen-turbo"],
    defaultModel: "qwen-plus",
    contextWindow: 131_072,
    maxOutputTokens: 8_192,
    requiresApiKey: true,
  },
  {
    provider: "zhipu",
    label: "智谱 GLM",
    description: "智谱开放平台 GLM-4 系列",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    models: ["glm-4-plus", "glm-4-flash"],
    defaultModel: "glm-4-plus",
    contextWindow: 128_000,
    maxOutputTokens: 4_096,
    requiresApiKey: true,
  },
  {
    provider: "moonshot",
    label: "Kimi / Moonshot",
    description: "月之暗面长文本模型",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["kimi-k2-0711-preview", "moonshot-v1-auto"],
    defaultModel: "kimi-k2-0711-preview",
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
    requiresApiKey: true,
  },
  {
    provider: "openrouter",
    label: "OpenRouter",
    description: "单一密钥聚合多厂商模型路由",
    baseUrl: "https://openrouter.ai/api/v1",
    models: [
      "anthropic/claude-sonnet-4.5",
      "openai/gpt-4o",
      "google/gemini-2.5-pro",
    ],
    defaultModel: "anthropic/claude-sonnet-4.5",
    contextWindow: 200_000,
    maxOutputTokens: 8_192,
    requiresApiKey: true,
  },
  {
    provider: "ollama",
    label: "Ollama（本地）",
    description: "本机或内网私有化开源模型，无需密钥",
    baseUrl: "http://127.0.0.1:11434/v1",
    models: ["qwen2.5:14b", "llama3.3", "deepseek-r1:14b"],
    defaultModel: "qwen2.5:14b",
    contextWindow: 32_768,
    maxOutputTokens: 4_096,
    requiresApiKey: false,
  },
];

export function getBuiltinModelPreset(
  provider: string,
): BuiltinModelPreset | undefined {
  return BUILTIN_MODEL_PRESETS.find((item) => item.provider === provider);
}
