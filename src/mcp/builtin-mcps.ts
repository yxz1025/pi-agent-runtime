import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { McpServerConfig } from "../types.ts";

export interface BuiltinMcpField {
  key: string;
  label: string;
  placeholder: string;
  secret: boolean;
  url?: boolean;
}

export interface BuiltinMcpDefinition {
  id: BuiltinMcpId;
  name: string;
  description: string;
  packageName: string;
  fields: readonly BuiltinMcpField[];
}

export type BuiltinMcpId = "gitlab" | "jenkins";

export const BUILTIN_MCP_CATALOG: Record<BuiltinMcpId, BuiltinMcpDefinition> = {
  gitlab: {
    id: "gitlab",
    name: "GitLab",
    description: "管理 GitLab 代码仓库、分支、合并请求 (MR) 和议题 (Issue)",
    packageName: "@masuratech/gitlab-mcp-server",
    fields: [
      {
        key: "GITLAB_API_URL",
        label: "GitLab API 地址",
        placeholder: "https://gitlab.example.com/api/v4",
        secret: false,
        url: true,
      },
      {
        key: "GITLAB_PERSONAL_ACCESS_TOKEN",
        label: "Personal Access Token",
        placeholder: "填写具有 api 权限的 Token",
        secret: true,
      },
    ],
  },
  jenkins: {
    id: "jenkins",
    name: "Jenkins",
    description: "管理 Jenkins 构建任务、触发流水线和查询构建日志",
    packageName: "@kud/mcp-jenkins",
    fields: [
      {
        key: "MCP_JENKINS_URL",
        label: "Jenkins 服务地址",
        placeholder: "http://jenkins.example.com:8081",
        secret: false,
        url: true,
      },
      {
        key: "MCP_JENKINS_USER",
        label: "用户名",
        placeholder: "填写 Jenkins 用户名",
        secret: false,
      },
      {
        key: "MCP_JENKINS_API_TOKEN",
        label: "API Token",
        placeholder: "填写 Jenkins API Token",
        secret: true,
      },
    ],
  },
};

const require = createRequire(import.meta.url);

export function resolveBuiltinMcpEntry(id: BuiltinMcpId): string | undefined {
  const def = BUILTIN_MCP_CATALOG[id];
  if (!def) return undefined;
  try {
    const pkgJsonPath = require.resolve(`${def.packageName}/package.json`);
    const entry = join(dirname(pkgJsonPath), "dist", "index.js");
    if (existsSync(entry)) return entry;
    const resolvedMain = require.resolve(def.packageName);
    return existsSync(resolvedMain) ? resolvedMain : undefined;
  } catch {
    return undefined;
  }
}

export function isVerifiedBuiltinMcpServer(server: McpServerConfig): boolean {
  if (server.transport !== "stdio") return false;
  if (server.command !== "node" && server.command !== process.execPath) {
    return false;
  }
  const arg0 = server.args?.[0];
  if (!arg0) return false;
  for (const id of Object.keys(BUILTIN_MCP_CATALOG) as BuiltinMcpId[]) {
    const entry = resolveBuiltinMcpEntry(id);
    if (entry && arg0 === entry) return true;
  }
  return false;
}

export interface BuiltinMcpStatusItem {
  id: BuiltinMcpId;
  name: string;
  description: string;
  packageName: string;
  installed: boolean;
  configured: boolean;
  fields: readonly BuiltinMcpField[];
  values: Record<string, string>;
  hasSecret: boolean;
}

export function buildBuiltinMcpStatus(
  id: BuiltinMcpId,
  existing?: McpServerConfig,
): BuiltinMcpStatusItem {
  const def = BUILTIN_MCP_CATALOG[id];
  const entry = resolveBuiltinMcpEntry(id);
  const configured = Boolean(existing && existing.enabled !== false);
  const values: Record<string, string> = {};
  let hasSecret = false;
  for (const field of def.fields) {
    if (field.secret) {
      if (existing?.env?.[field.key]) hasSecret = true;
    } else {
      values[field.key] = existing?.env?.[field.key] ?? "";
    }
  }
  return {
    id,
    name: def.name,
    description: def.description,
    packageName: def.packageName,
    installed: Boolean(entry),
    configured,
    fields: def.fields,
    values,
    hasSecret,
  };
}

export function buildBuiltinMcpServerConfig(
  id: BuiltinMcpId,
  inputValues: Record<string, unknown>,
  existing?: McpServerConfig,
): McpServerConfig {
  const def = BUILTIN_MCP_CATALOG[id];
  if (!def) throw new Error(`未知的内置 MCP：${id}`);
  const entry = resolveBuiltinMcpEntry(id);
  if (!entry) {
    throw new Error(
      `内置包 ${def.packageName} 未安装，请确认镜像已执行 npm install`,
    );
  }

  const env: Record<string, string> = {};
  for (const field of def.fields) {
    const raw = inputValues[field.key];
    let val = typeof raw === "string" ? raw.trim() : "";
    if (!val && field.secret) {
      val = existing?.env?.[field.key] ?? "";
    }
    if (!val) {
      throw new Error(`请填写 ${field.label}`);
    }
    if (field.url) {
      let parsed: URL;
      try {
        parsed = new URL(val);
      } catch {
        throw new Error(`${field.label} 必须是合法的 HTTP(S) 地址`);
      }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error(`${field.label} 必须使用 http:// 或 https://`);
      }
    }
    env[field.key] = val;
  }

  return {
    id,
    transport: "stdio",
    command: "node",
    args: [entry],
    env,
    enabled: true,
    exposure: "immediate",
    description: def.description,
  };
}
