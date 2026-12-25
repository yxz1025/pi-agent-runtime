import { getBuiltinModelPreset } from "./model-presets.ts";

export interface CatalogModelItem {
  id: string;
  name: string;
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface FetchModelCatalogInput {
  provider: string;
  baseUrl?: string;
  apiKey?: string;
}

function optionalPositiveNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : undefined;
}

function normalizeOpenAiModels(payload: any): CatalogModelItem[] {
  const list = Array.isArray(payload?.data)
    ? payload.data
    : Array.isArray(payload?.models)
    ? payload.models
    : null;
  if (!list) {
    throw new Error("模型目录返回格式不符合预期（缺少 data/models 数组）");
  }
  return list
    .map((m: any) => {
      const id = typeof m?.id === "string"
        ? m.id.trim()
        : typeof m?.name === "string"
        ? m.name.trim()
        : "";
      const name = typeof m?.display_name === "string" && m.display_name.trim()
        ? m.display_name.trim()
        : typeof m?.name === "string" && m.name.trim()
        ? m.name.trim()
        : id;
      const contextWindow = optionalPositiveNumber(
        m?.context_length ?? m?.context_window ?? m?.inputTokenLimit,
      );
      const maxOutputTokens = optionalPositiveNumber(
        m?.max_output_tokens ?? m?.outputTokenLimit,
      );
      return {
        id,
        name,
        ...(contextWindow ? { contextWindow } : {}),
        ...(maxOutputTokens ? { maxOutputTokens } : {}),
      };
    })
    .filter((m: CatalogModelItem) => Boolean(m.id));
}

function normalizeGoogleModels(payload: any): CatalogModelItem[] {
  if (!Array.isArray(payload?.models)) {
    throw new Error("Gemini 模型目录响应格式不正确");
  }
  return payload.models
    .filter(
      (m: any) =>
        !Array.isArray(m?.supportedGenerationMethods) ||
        m.supportedGenerationMethods.includes("generateContent"),
    )
    .map((m: any) => {
      const resourceName = typeof m?.name === "string" ? m.name.trim() : "";
      const id =
        typeof m?.baseModelId === "string" && m.baseModelId.trim()
          ? m.baseModelId.trim()
          : resourceName.replace(/^models\//, "");
      const name =
        typeof m?.displayName === "string" && m.displayName.trim()
          ? m.displayName.trim()
          : id;
      const contextWindow = optionalPositiveNumber(m?.inputTokenLimit);
      const maxOutputTokens = optionalPositiveNumber(m?.outputTokenLimit);
      return {
        id,
        name,
        ...(contextWindow ? { contextWindow } : {}),
        ...(maxOutputTokens ? { maxOutputTokens } : {}),
      };
    })
    .filter((m: CatalogModelItem) => Boolean(m.id));
}

function buildModelsUrl(provider: string, rawBaseUrl: string): URL {
  const base = new URL(rawBaseUrl);
  if (provider === "anthropic") {
    return new URL("/v1/models?limit=1000", base.origin);
  }
  if (provider === "google") {
    return new URL("/v1beta/models?pageSize=1000", base.origin);
  }
  if (provider === "ollama") {
    // Support OpenAI-compatible /v1/models on Ollama
    const path = base.pathname.replace(/\/+$/, "");
    base.pathname = path.endsWith("/v1")
      ? `${path}/models`
      : `${path}/v1/models`.replace(/\/+/g, "/");
    base.search = "";
    base.hash = "";
    return base;
  }
  const path = base.pathname.replace(/\/+$/, "");
  base.pathname = path.endsWith("/models")
    ? path
    : `${path}/models`.replace(/\/+/g, "/");
  base.search = "";
  base.hash = "";
  return base;
}

export async function fetchProviderModelCatalog(
  input: FetchModelCatalogInput,
): Promise<{ provider: string; models: CatalogModelItem[]; sourceUrl: string }> {
  const provider = input.provider.trim();
  if (!provider) throw new Error("provider 不能为空");

  const preset = getBuiltinModelPreset(provider);
  const rawBaseUrl =
    input.baseUrl?.trim() ||
    preset?.baseUrl ||
    (provider === "anthropic"
      ? "https://api.anthropic.com"
      : provider === "google"
      ? "https://generativelanguage.googleapis.com"
      : "");

  if (!rawBaseUrl) {
    throw new Error(`未找到 ${provider} 的 Base URL，请先填写 Base URL`);
  }

  const requiresKey = preset ? preset.requiresApiKey : provider !== "ollama";
  const apiKey = input.apiKey?.trim() || "";
  if (requiresKey && !apiKey) {
    throw new Error(`请先填写或保存 ${provider} 的 API Key 再拉取模型列表`);
  }

  const url = buildModelsUrl(provider, rawBaseUrl);
  const headers: Record<string, string> = {
    accept: "application/json",
  };

  if (provider === "anthropic") {
    headers["x-api-key"] = apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (provider === "google") {
    url.searchParams.set("key", apiKey);
  } else if (apiKey) {
    headers["authorization"] = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(url.toString(), {
      method: "GET",
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    let payload: any;
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = {};
    }

    if (!res.ok) {
      const errMsg =
        payload?.error?.message ||
        payload?.message ||
        `拉取模型目录失败 (HTTP ${res.status})`;
      throw new Error(errMsg);
    }

    const items =
      provider === "google"
        ? normalizeGoogleModels(payload)
        : normalizeOpenAiModels(payload);

    // Deduplicate by id while preserving order
    const seen = new Set<string>();
    const deduped: CatalogModelItem[] = [];
    for (const item of items) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      deduped.push(item);
    }
    deduped.sort((a, b) => a.id.localeCompare(b.id));

    return {
      provider,
      models: deduped,
      sourceUrl: url.origin + url.pathname,
    };
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`拉取 ${provider} 模型列表超时（15s）`);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
