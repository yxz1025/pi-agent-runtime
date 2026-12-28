import vm from "node:vm";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { CallerContext, CustomToolRecord } from "../types.ts";

const DEFAULT_HTTP_TIMEOUT_MS = 15_000;
const DEFAULT_SCRIPT_TIMEOUT_MS = 10_000;
const MAX_RESULT_CHARS = 32_000;

function truncateOutput(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  return `${text.slice(0, MAX_RESULT_CHARS)}\n...(truncated ${text.length - MAX_RESULT_CHARS} chars)`;
}

function resolveParamPath(
  params: Record<string, unknown>,
  path: string,
): unknown {
  const parts = path.split(".");
  let cur: unknown = params;
  for (const part of parts) {
    if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function interpolateTemplate(
  template: string,
  params: Record<string, unknown>,
  opts: { urlEncode?: boolean; usedKeys?: Set<string> } = {},
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key) => {
    const k = String(key);
    opts.usedKeys?.add(k.split(".")[0]);
    const val = resolveParamPath(params, k);
    if (val === undefined || val === null) return "";
    const str = typeof val === "string" ? val : JSON.stringify(val);
    return opts.urlEncode ? encodeURIComponent(str) : str;
  });
}

function applyParamDefaults(
  tool: CustomToolRecord,
  rawParams: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(rawParams ?? {}) };
  for (const p of tool.parameters ?? []) {
    if (merged[p.name] === undefined && p.defaultValue !== undefined) {
      merged[p.name] = p.defaultValue;
    }
  }
  return merged;
}

async function runHttpCustomTool(
  tool: CustomToolRecord,
  params: Record<string, unknown>,
  callerContext?: CallerContext,
): Promise<string> {
  const cfg = tool.http;
  if (!cfg?.url) {
    throw new Error(`HTTP 工具 "${tool.name}" 缺少 URL 配置`);
  }
  const usedInUrl = new Set<string>();
  const renderedUrl = interpolateTemplate(cfg.url, params, {
    urlEncode: true,
    usedKeys: usedInUrl,
  });
  const url = new URL(renderedUrl);
  const method = (cfg.method || "GET").toUpperCase();

  // For GET / DELETE, append remaining unused parameters as query string params
  if (method === "GET" || method === "DELETE") {
    for (const [k, v] of Object.entries(params)) {
      if (usedInUrl.has(k) || v === undefined || v === null) continue;
      url.searchParams.set(k, typeof v === "string" ? v : JSON.stringify(v));
    }
  }

  const headers: Record<string, string> = {
    accept: "application/json, text/plain, */*",
    ...(callerContext?.forwardHeaders ?? {}),
    ...(cfg.headers ?? {}),
  };

  let body: string | undefined;
  if (method !== "GET" && method !== "DELETE") {
    if (cfg.bodyTemplate?.trim()) {
      body = interpolateTemplate(cfg.bodyTemplate, params);
    } else {
      body = JSON.stringify(params);
    }
    if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
      headers["content-type"] = "application/json";
    }
  }

  const timeoutMs =
    typeof tool.timeoutMs === "number" && tool.timeoutMs > 0
      ? Math.min(tool.timeoutMs, 60_000)
      : DEFAULT_HTTP_TIMEOUT_MS;

  const res = await fetch(url.toString(), {
    method,
    headers,
    ...(body !== undefined ? { body } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `HTTP ${res.status} ${res.statusText}: ${truncateOutput(text || "(empty)")}`,
    );
  }
  return truncateOutput(text || `HTTP ${res.status} OK`);
}

async function runScriptCustomTool(
  tool: CustomToolRecord,
  params: Record<string, unknown>,
): Promise<string> {
  const code = tool.script?.code?.trim();
  if (!code) {
    throw new Error(`脚本工具 "${tool.name}" 缺少执行代码`);
  }
  const timeoutMs =
    typeof tool.timeoutMs === "number" && tool.timeoutMs > 0
      ? Math.min(tool.timeoutMs, 30_000)
      : DEFAULT_SCRIPT_TIMEOUT_MS;

  const logs: string[] = [];
  const sandbox = {
    params,
    JSON,
    Math,
    Date,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Map,
    Set,
    Promise,
    URL,
    URLSearchParams,
    Buffer,
    TextEncoder,
    TextDecoder,
    fetch,
    console: {
      log: (...args: unknown[]) =>
        logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")),
      warn: (...args: unknown[]) =>
        logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")),
      error: (...args: unknown[]) =>
        logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" ")),
    },
  };

  const context = vm.createContext(sandbox);
  const wrappedSource = `(async (params) => {\n${code}\n})(params)`;
  const script = new vm.Script(wrappedSource, {
    filename: `custom-tool-${tool.name}.js`,
  });

  const execPromise = Promise.resolve(
    script.runInContext(context, { timeout: timeoutMs }),
  );

  let timer: NodeJS.Timeout | undefined;
  try {
    const result = await Promise.race([
      execPromise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`脚本工具 "${tool.name}" 执行超时 (${timeoutMs}ms)`)),
          timeoutMs,
        );
      }),
    ]);

    if (result === undefined) {
      return truncateOutput(logs.join("\n") || "(executed with no return value)");
    }
    const formatted =
      typeof result === "string" ? result : JSON.stringify(result, null, 2);
    return truncateOutput(formatted);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function executeCustomTool(
  tool: CustomToolRecord,
  rawParams: Record<string, unknown>,
  callerContext?: CallerContext,
): Promise<{ output: string; durationMs: number }> {
  const started = Date.now();
  const params = applyParamDefaults(tool, rawParams);
  const output =
    tool.kind === "script"
      ? await runScriptCustomTool(tool, params)
      : await runHttpCustomTool(tool, params, callerContext);
  return {
    output,
    durationMs: Date.now() - started,
  };
}

export function buildCustomToolJsonSchema(tool: CustomToolRecord) {
  const properties: Record<string, Record<string, unknown>> = {};
  const required: string[] = [];
  for (const p of tool.parameters ?? []) {
    if (!p.name?.trim()) continue;
    properties[p.name.trim()] = {
      type: p.type || "string",
      ...(p.description ? { description: p.description } : {}),
    };
    if (p.required) required.push(p.name.trim());
  }
  return {
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
  };
}

export function buildCustomAgentTools(
  tools: CustomToolRecord[],
  callerContext?: CallerContext,
): Array<AgentTool<any> & { exposure?: "immediate" | "deferred" }> {
  return tools
    .filter((t) => t.enabled !== false)
    .map((tool) => ({
      name: tool.name,
      label: `Tool: ${tool.name}`,
      description: tool.description || `Custom ${tool.kind} tool ${tool.name}`,
      parameters: buildCustomToolJsonSchema(tool) as any,
      exposure: tool.exposure ?? "immediate",
      async execute(_toolCallId, params) {
        const argObj = (
          params && typeof params === "object" ? params : {}
        ) as Record<string, unknown>;
        const { output } = await executeCustomTool(tool, argObj, callerContext);
        return {
          content: [{ type: "text", text: output }],
          details: { customToolId: tool.id, kind: tool.kind },
        };
      },
    }));
}
