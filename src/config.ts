import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import type {
  ArtifactStoreType,
  SandboxProviderType,
  StoreType,
} from "./types.ts";

const envSchema = z.object({
  RUNTIME_HOST: z.string().default("0.0.0.0"),
  RUNTIME_PORT: z.coerce.number().int().min(0).max(65535).default(8787),
  RUNTIME_API_KEY: z.string().optional().default(""),
  RUNTIME_WEBHOOK_SECRET: z.string().optional().default(""),
  RUNTIME_ENCRYPTION_KEY: z.string().optional().default(""),
  INSTANCE_ID: z.string().optional().default(""),
  STORE_TYPE: z.enum(["memory", "sqlite", "postgres"]).default("sqlite"),
  RUNTIME_DATA_DIR: z.string().default("./data"),
  DATABASE_URL: z.string().optional().default(""),
  DEFAULT_MODEL_PROVIDER: z.string().default("openai"),
  DEFAULT_MODEL_ID: z.string().default("gpt-4o-mini"),
  OPENAI_API_KEY: z.string().optional().default(""),
  OPENAI_BASE_URL: z.string().optional().default(""),
  ANTHROPIC_API_KEY: z.string().optional().default(""),
  DEEPSEEK_API_KEY: z.string().optional().default(""),
  OPENROUTER_API_KEY: z.string().optional().default(""),
  SKILLS_DIRS: z.string().default("./skills"),
  MCP_CONFIG_PATH: z.string().optional().default(""),
  MCP_STDIO_ENABLED: z.string().optional().default("false"),
  MCP_STDIO_ALLOWED_COMMANDS: z.string().optional().default(""),
  HTTP_TOOL_ALLOWED_HOSTS: z.string().optional().default(""),
  HTTP_TOOL_ALLOW_PRIVATE_NETWORK: z.string().optional().default("false"),
  HTTP_TOOL_TIMEOUT_MS: z.coerce.number().int().min(1000).default(30_000),
  ENABLE_CRON_SCHEDULER: z.string().optional().default("true"),
  ENABLE_ADMIN_UI: z.string().optional().default("true"),
  MAX_CONCURRENT_RUNS: z.coerce.number().int().min(1).default(16),
  DEFAULT_RUN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(180_000),
  RUN_LEASE_MS: z.coerce.number().int().min(5000).default(30_000),
  SESSION_LOCK_TTL_MS: z.coerce.number().int().min(5000).default(60_000),
  // Artifact Store: local | s3
  ARTIFACT_STORE_TYPE: z.enum(["local", "s3"]).default("local"),
  S3_ENDPOINT: z.string().optional().default(""),
  S3_BUCKET: z.string().optional().default(""),
  S3_REGION: z.string().optional().default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().optional().default(""),
  S3_SECRET_ACCESS_KEY: z.string().optional().default(""),
  // Sandbox Provider: none | docker | kubernetes
  SANDBOX_PROVIDER: z.enum(["none", "docker", "kubernetes"]).default("none"),
  SANDBOX_IMAGE: z.string().default("python:3.12-slim"),
  SANDBOX_CPU_LIMIT: z.string().default("1"),
  SANDBOX_MEMORY_LIMIT: z.string().default("1g"),
  SANDBOX_PIDS_LIMIT: z.coerce.number().int().min(32).default(256),
  SANDBOX_IDLE_MS: z.coerce.number().int().min(0).default(600_000),
  SANDBOX_NETWORK: z.enum(["none", "bridge"]).default("none"),
  SANDBOX_SUPERVISOR_URL: z.string().optional().default(""),
  SANDBOX_SUPERVISOR_TOKEN: z.string().optional().default(""),
  K8S_NAMESPACE: z.string().default("agent-sandboxes"),
  K8S_API_SERVER: z.string().optional().default(""),
  K8S_TOKEN: z.string().optional().default(""),
});

export interface RuntimeConfig {
  host: string;
  port: number;
  apiKey: string;
  webhookSecret: string;
  encryptionKey: string;
  instanceId: string;
  store: {
    type: StoreType;
    dataDir: string;
    databaseUrl: string;
  };
  defaultModel: {
    provider: string;
    modelId: string;
  };
  providerKeys: {
    openaiApiKey: string;
    openaiBaseUrl: string;
    anthropicApiKey: string;
    deepseekApiKey: string;
    openrouterApiKey: string;
  };
  skillsDirs: string[];
  mcpConfigPath: string;
  mcpStdioEnabled: boolean;
  mcpStdioAllowedCommands: string[];
  httpTool: {
    allowedHosts: string[];
    allowPrivateNetwork: boolean;
    timeoutMs: number;
  };
  enableCronScheduler: boolean;
  enableAdminUi: boolean;
  maxConcurrentRuns: number;
  defaultRunTimeoutMs: number;
  runLeaseMs: number;
  sessionLockTtlMs: number;
  artifactStore: {
    type: ArtifactStoreType;
    localDir: string;
    s3Endpoint: string;
    s3Bucket: string;
    s3Region: string;
    s3AccessKeyId: string;
    s3SecretAccessKey: string;
  };
  sandbox: {
    provider: SandboxProviderType;
    image: string;
    cpuLimit: string;
    memoryLimit: string;
    pidsLimit: number;
    idleMs: number;
    network: "none" | "bridge";
    supervisorUrl: string;
    supervisorToken: string;
    k8sNamespace: string;
    k8sApiServer: string;
    k8sToken: string;
  };
}

function parseCsv(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (!value) return fallback;
  const lowered = value.trim().toLowerCase();
  if (lowered === "true" || lowered === "1" || lowered === "yes") return true;
  if (lowered === "false" || lowered === "0" || lowered === "no") return false;
  return fallback;
}

export function loadConfig(
  overrides: Partial<RuntimeConfig> = {},
  env: Record<string, string | undefined> = process.env,
): RuntimeConfig {
  const parsed = envSchema.parse(env);
  const dataDir = resolve(overrides.store?.dataDir ?? parsed.RUNTIME_DATA_DIR);
  const skillsDirs =
    overrides.skillsDirs ??
    parseCsv(parsed.SKILLS_DIRS).map((dir) => resolve(dir));

  const base: RuntimeConfig = {
    host: parsed.RUNTIME_HOST,
    port: parsed.RUNTIME_PORT,
    apiKey: parsed.RUNTIME_API_KEY,
    webhookSecret: parsed.RUNTIME_WEBHOOK_SECRET,
    encryptionKey: parsed.RUNTIME_ENCRYPTION_KEY,
    instanceId:
      parsed.INSTANCE_ID || `${hostname()}-${randomUUID().slice(0, 8)}`,
    store: {
      type: parsed.STORE_TYPE,
      dataDir,
      databaseUrl: parsed.DATABASE_URL,
    },
    defaultModel: {
      provider: parsed.DEFAULT_MODEL_PROVIDER,
      modelId: parsed.DEFAULT_MODEL_ID,
    },
    providerKeys: {
      openaiApiKey: parsed.OPENAI_API_KEY,
      openaiBaseUrl: parsed.OPENAI_BASE_URL,
      anthropicApiKey: parsed.ANTHROPIC_API_KEY,
      deepseekApiKey: parsed.DEEPSEEK_API_KEY,
      openrouterApiKey: parsed.OPENROUTER_API_KEY,
    },
    skillsDirs,
    mcpConfigPath: parsed.MCP_CONFIG_PATH ? resolve(parsed.MCP_CONFIG_PATH) : "",
    mcpStdioEnabled: parseBool(parsed.MCP_STDIO_ENABLED, false),
    mcpStdioAllowedCommands: parseCsv(parsed.MCP_STDIO_ALLOWED_COMMANDS),
    httpTool: {
      allowedHosts: parseCsv(parsed.HTTP_TOOL_ALLOWED_HOSTS),
      allowPrivateNetwork: parseBool(parsed.HTTP_TOOL_ALLOW_PRIVATE_NETWORK, false),
      timeoutMs: parsed.HTTP_TOOL_TIMEOUT_MS,
    },
    enableCronScheduler: parseBool(parsed.ENABLE_CRON_SCHEDULER, true),
    enableAdminUi: parseBool(parsed.ENABLE_ADMIN_UI, true),
    maxConcurrentRuns: parsed.MAX_CONCURRENT_RUNS,
    defaultRunTimeoutMs: parsed.DEFAULT_RUN_TIMEOUT_MS,
    runLeaseMs: parsed.RUN_LEASE_MS,
    sessionLockTtlMs: parsed.SESSION_LOCK_TTL_MS,
    artifactStore: {
      type: parsed.ARTIFACT_STORE_TYPE,
      localDir: resolve(dataDir, "artifacts"),
      s3Endpoint: parsed.S3_ENDPOINT,
      s3Bucket: parsed.S3_BUCKET,
      s3Region: parsed.S3_REGION,
      s3AccessKeyId: parsed.S3_ACCESS_KEY_ID,
      s3SecretAccessKey: parsed.S3_SECRET_ACCESS_KEY,
    },
    sandbox: {
      provider: parsed.SANDBOX_PROVIDER,
      image: parsed.SANDBOX_IMAGE,
      cpuLimit: parsed.SANDBOX_CPU_LIMIT,
      memoryLimit: parsed.SANDBOX_MEMORY_LIMIT,
      pidsLimit: parsed.SANDBOX_PIDS_LIMIT,
      idleMs: parsed.SANDBOX_IDLE_MS,
      network: parsed.SANDBOX_NETWORK,
      supervisorUrl: parsed.SANDBOX_SUPERVISOR_URL,
      supervisorToken: parsed.SANDBOX_SUPERVISOR_TOKEN,
      k8sNamespace: parsed.K8S_NAMESPACE,
      k8sApiServer: parsed.K8S_API_SERVER,
      k8sToken: parsed.K8S_TOKEN,
    },
  };

  return {
    ...base,
    ...overrides,
    store: { ...base.store, ...overrides.store },
    defaultModel: { ...base.defaultModel, ...overrides.defaultModel },
    providerKeys: { ...base.providerKeys, ...overrides.providerKeys },
    httpTool: { ...base.httpTool, ...overrides.httpTool },
    artifactStore: { ...base.artifactStore, ...overrides.artifactStore },
    sandbox: { ...base.sandbox, ...overrides.sandbox },
    skillsDirs,
  };
}
