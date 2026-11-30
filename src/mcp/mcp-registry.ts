import { existsSync, readFileSync } from "node:fs";
import type { McpServerConfig } from "../types.ts";
import type { StateStore } from "../store/store.ts";

export interface SanitizedMcpServerConfig
  extends Omit<McpServerConfig, "headers" | "env"> {
  headerKeys: string[];
  envKeys: string[];
}

export function sanitizeMcpServer(
  server: McpServerConfig,
): SanitizedMcpServerConfig {
  const { headers, env, ...rest } = server;
  return {
    ...rest,
    headerKeys: Object.keys(headers ?? {}),
    envKeys: Object.keys(env ?? {}),
  };
}

export class McpRegistry {
  private readonly staticServers = new Map<string, McpServerConfig>();

  constructor(
    private readonly store: StateStore,
    private readonly staticConfigPath?: string,
  ) {}

  async init(): Promise<void> {
    this.staticServers.clear();
    if (!this.staticConfigPath || !existsSync(this.staticConfigPath)) return;
    const raw = JSON.parse(readFileSync(this.staticConfigPath, "utf-8")) as {
      mcpServers?: Record<string, Omit<McpServerConfig, "id">>;
    };
    const entries = raw.mcpServers ?? {};
    for (const [id, cfg] of Object.entries(entries)) {
      const transport =
        cfg.transport ?? (cfg.url ? "http" : cfg.command ? "stdio" : "http");
      this.staticServers.set(id, {
        ...cfg,
        id,
        transport,
        enabled: cfg.enabled ?? true,
      });
    }
  }

  async list(): Promise<McpServerConfig[]> {
    const merged = new Map<string, McpServerConfig>(this.staticServers);
    for (const dynamic of await this.store.listMcpServers()) {
      merged.set(dynamic.id, dynamic);
    }
    return [...merged.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  async get(id: string): Promise<McpServerConfig | undefined> {
    const dynamic = await this.store.getMcpServer(id);
    return dynamic ?? this.staticServers.get(id);
  }

  async upsert(server: McpServerConfig): Promise<void> {
    await this.store.saveMcpServer({
      ...server,
      enabled: server.enabled ?? true,
    });
  }

  async remove(id: string): Promise<boolean> {
    this.staticServers.delete(id);
    return this.store.deleteMcpServer(id);
  }
}
