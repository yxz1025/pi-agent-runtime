import type { AgentTool } from "@earendil-works/pi-agent-core";

export type StoreType = "memory" | "sqlite" | "postgres";

export type ArtifactStoreType = "local" | "s3";

export type SandboxProviderType = "none" | "docker" | "kubernetes";

export interface SandboxConfig {
  enabled?: boolean;
  image?: string;
  network?: "none" | "bridge";
  env?: Record<string, string>;
}

export interface SandboxInstanceInfo {
  sessionId: string;
  provider: SandboxProviderType;
  containerId: string;
  image: string;
  createdAt: string;
  lastActiveAt: string;
  syncedSkills: Record<string, string>;
}

export interface SandboxExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export interface ArtifactRecord {
  id: string;
  runId: string;
  sessionId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  createdAt: string;
}

export interface SkillPackageFile {
  /** Relative path inside the skill directory, e.g. "SKILL.md" or "scripts/analyze.py". */
  path: string;
  content?: string;
  contentBase64?: string;
}

export interface InstallSkillPackageInput {
  spaceId?: string;
  description?: string;
  tags?: string[];
  disabled?: boolean;
  files: SkillPackageFile[];
}

export type RunMode = "sync" | "async" | "stream";

export type RunStatus =
  | "queued"
  | "running"
  | "compacting"
  | "waiting_approval"
  | "waiting_external"
  | "completed"
  | "failed"
  | "cancelled";

export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high";

export interface CallerContext {
  tenantId?: string;
  userId?: string;
  roles?: string[];
  traceId?: string;
  /** Headers forwarded to remote MCP servers and built-in http_request tool for RLS / downstream auth. */
  forwardHeaders?: Record<string, string>;
  metadata?: Record<string, unknown>;
}

export interface AgentProfileOverlay {
  id: string;
  name?: string;
  instructions: string;
  preferredTools?: string[];
  guidelines?: string[];
}

export interface AgentModelConfig {
  provider?: string;
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt?: string;
  profile?: AgentProfileOverlay;
  maxTurns?: number;
  maxOutputTokens?: number;
  contextWindow?: number;
}

export interface ContextPolicy {
  /** Enable automatic pre-turn and overflow compaction. Default: true. */
  autoCompact?: boolean;
  /** Fraction of safe input window to trigger pre-turn compaction. Default: 0.3. */
  preTurnCompactThreshold?: number;
  /** Absolute token ceiling for triggering pre-turn compaction (prevents drift on 256K/1M models). Default: 64000. */
  preTurnCompactMaxTokens?: number;
  /** Max characters retained inline for a single tool result before projection. Default: 16000. */
  maxToolResultChars?: number;
  /** Enable Pi tool_search deferred discovery when many tools are attached. Default: true. */
  enableToolSearch?: boolean;
  /** Enable Pi codemode extension for multi-tool scripting. Default: false. */
  enableCodemode?: boolean;
}

export interface ToolPolicy {
  default?: "allow" | "deny";
  allow?: string[];
  deny?: string[];
  requireApproval?: string[];
  /** Optional host allowlist overriding global HTTP_TOOL_ALLOWED_HOSTS for http_request. */
  httpAllowedHosts?: string[];
}

export type BuiltinToolName =
  | "http_request"
  | "dispatch_webhook"
  | "wait_external_task"
  | "read_skill"
  | "web_search"
  | "web_fetch"
  | "memory_write"
  | "memory_recall"
  | "consult_agent"
  | "subagent"
  | "show_widget"
  | "sandbox_exec"
  | "sandbox_read_file"
  | "sandbox_write_file"
  | "sandbox_export_artifact";

export interface SessionRecord {
  id: string;
  spaceId?: string;
  agentId?: string;
  agentVersion?: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  agent: AgentModelConfig;
  contextPolicy: ContextPolicy;
  sandbox?: SandboxConfig;
  skills: string[];
  mcpServers: string[];
  customTools?: string[];
  builtinTools: BuiltinToolName[];
  toolPolicy: ToolPolicy;
  metadata?: Record<string, unknown>;
  stats: {
    runCount: number;
    compactionCount: number;
    totalInputTokens: number;
    totalOutputTokens: number;
  };
}

export interface CreateSessionInput {
  sessionId?: string;
  spaceId?: string;
  agentId?: string;
  agentVersion?: string;
  agent?: AgentModelConfig;
  contextPolicy?: ContextPolicy;
  sandbox?: SandboxConfig;
  skills?: string[];
  mcpServers?: string[];
  customTools?: string[];
  builtinTools?: BuiltinToolName[];
  toolPolicy?: ToolPolicy;
  metadata?: Record<string, unknown>;
}

export interface RunInputImage {
  /** Base64-encoded image bytes (without data: URL prefix). */
  data: string;
  /** MIME type such as image/png, image/jpeg, image/webp, image/gif. */
  mimeType: string;
  name?: string;
}

export interface RunInput {
  prompt: string;
  payload?: Record<string, unknown>;
  images?: RunInputImage[];
}

export interface StartRunInput {
  sessionId?: string;
  spaceId?: string;
  agentId?: string;
  agentVersion?: string;
  idempotencyKey?: string;
  mode?: RunMode;
  agent?: AgentModelConfig;
  contextPolicy?: ContextPolicy;
  sandbox?: SandboxConfig;
  input: RunInput;
  skills?: string[];
  mcpServers?: string[];
  customTools?: string[];
  builtinTools?: BuiltinToolName[];
  toolPolicy?: ToolPolicy;
  callerContext?: CallerContext;
  callbackUrl?: string;
  timeoutMs?: number;
  /** Optional JSON Schema to validate and parse structured output into run.outputData. */
  outputSchema?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface PendingApproval {
  approvalId: string;
  toolCallId: string;
  toolName: string;
  toolInput: unknown;
  reason: string;
  requestedAt: string;
}

export interface PendingExternalWait {
  externalJobId: string;
  toolCallId: string;
  toolName: string;
  summary?: string;
  metadata?: Record<string, unknown>;
  requestedAt: string;
}

export interface ToolAuditEntry {
  toolCallId: string;
  toolName: string;
  input: unknown;
  status: "allowed" | "denied" | "approved" | "rejected" | "pending_external" | "completed" | "error";
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  isError?: boolean;
  summary?: string;
}

export interface RunMetrics {
  inputTokens: number;
  outputTokens: number;
  compactionCount: number;
  toolCalls: number;
  toolErrors: number;
  durationMs?: number;
}

export type WidgetModule = "diagram" | "chart" | "interactive" | "mockup" | "art";

export interface WidgetRecord {
  id: string;
  title: string;
  module: WidgetModule;
  renderMode: "svg" | "html";
  code: string;
  createdAt: string;
}

export interface RunRecord {
  id: string;
  sessionId: string;
  spaceId?: string;
  agentId?: string;
  agentVersion?: string;
  idempotencyKey?: string;
  status: RunStatus;
  mode: RunMode;
  input: RunInput;
  outputText?: string;
  outputData?: unknown;
  outputSchema?: Record<string, unknown>;
  artifacts?: ArtifactRecord[];
  widgets?: WidgetRecord[];
  error?: { code: string; message: string };
  workerId?: string;
  leaseExpiresAt?: string;
  pendingApproval?: PendingApproval;
  pendingExternal?: PendingExternalWait;
  toolAudit: ToolAuditEntry[];
  metrics: RunMetrics;
  callbackUrl?: string;
  callerContext?: CallerContext;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ApproveRunInput {
  approved: boolean;
  approverId?: string;
  comment?: string;
}

export interface ResumeRunInput {
  externalJobId: string;
  status: "completed" | "failed";
  result?: unknown;
  error?: string;
}

export interface SkillMetadata {
  name: string;
  spaceId?: string;
  ownerAgentId?: string;
  source?: "local" | "skillhub" | "evolved";
  description: string;
  filePath: string;
  tags: string[];
  disabled: boolean;
}

export interface SkillDocument extends SkillMetadata {
  body: string;
  /** Optional artifact storage key for multi-file skill packages (SKILL.md + scripts/*). */
  packageKey?: string;
  packageSha256?: string;
  /** List of relative file paths included in the skill package (e.g. scripts/run.py). */
  packageFiles?: string[];
}

export type McpTransportType = "http" | "sse" | "stdio";

export interface McpServerConfig {
  id: string;
  spaceId?: string;
  transport: McpTransportType;
  url?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  headers?: Record<string, string>;
  timeoutMs?: number;
  enabled?: boolean;
  /** Optional tool exposure policy for Pi tool_search ("immediate" | "deferred"). */
  exposure?: "immediate" | "deferred";
  description?: string;
}

export interface TriggerDeliveryConfig {
  type: "none" | "dingtalk_group" | "webhook";
  channelId?: string;
  groupId?: string;
  conversationId?: string;
  webhookUrl?: string;
}

export interface TriggerConfig {
  id: string;
  name?: string;
  spaceId?: string;
  agentId?: string;
  enabled: boolean;
  /** Optional cron expression for built-in scheduler. */
  cron?: string;
  /** IANA timezone for cron evaluation. Default: "Asia/Shanghai". */
  timezone?: string;
  /** Optional HMAC-SHA256 secret for webhook firing (falls back to global RUNTIME_WEBHOOK_SECRET). */
  webhookSecret?: string;
  /** Reuse a fixed sessionId across fires if set; otherwise create a fresh session per fire. */
  sessionId?: string;
  /** Where to deliver the completed run result (e.g. DingTalk group or Webhook). */
  delivery?: TriggerDeliveryConfig;
  lastFiredAt?: string;
  lastRunId?: string;
  lastStatus?: string;
  lastError?: string;
  agent?: AgentModelConfig;
  contextPolicy?: ContextPolicy;
  promptTemplate: string;
  skills?: string[];
  mcpServers?: string[];
  customTools?: string[];
  builtinTools?: BuiltinToolName[];
  toolPolicy?: ToolPolicy;
  callbackUrl?: string;
  timeoutMs?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ContextBudgetEstimate {
  systemTokens: number;
  userTokens: number;
  historyTokens: number;
  toolTokens: number;
  inputTokens: number;
  safeInputTokens: number;
  overflowTokens: number;
  utilization: number;
}

export interface CompactionSummary {
  sessionId: string;
  outcome: "compacted" | "skipped" | "unavailable";
  beforeTokens: number;
  afterTokens: number;
  summary?: string;
}

export interface RuntimeEvent {
  id: string;
  runId: string;
  sessionId: string;
  type:
    | "run.status"
    | "context.compacting"
    | "context.compacted"
    | "message.delta"
    | "message.end"
    | "tool.start"
    | "tool.end"
    | "widget.created"
    | "approval.required"
    | "external.waiting"
    | "run.completed"
    | "run.failed"
    | "run.cancelled";
  timestamp: string;
  data: Record<string, unknown>;
}

/** Custom host-registered tool for SDK embedding. */
export type HostTool = AgentTool<any>;

export interface ModelProviderSetting {
  provider: string;
  spaceId?: string;
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
  models?: string[];
  contextWindow?: number;
  maxOutputTokens?: number;
}

export interface ModelSettings {
  defaultProvider: string;
  defaultModelId: string;
  providers: Record<string, ModelProviderSetting>;
  updatedAt: string;
}

export interface SanitizedModelProviderSetting
  extends Omit<ModelProviderSetting, "apiKey"> {
  hasApiKey: boolean;
}

export interface SanitizedModelSettings {
  defaultProvider: string;
  defaultModelId: string;
  providers: Record<string, SanitizedModelProviderSetting>;
  updatedAt: string;
}

export interface UpdateModelSettingsInput {
  defaultProvider?: string;
  defaultModelId?: string;
  providers?: Record<
    string,
    ModelProviderSetting & { clearApiKey?: boolean }
  >;
}

export interface UpsertSkillInput {
  spaceId?: string;
  ownerAgentId?: string;
  source?: "local" | "skillhub" | "evolved";
  description?: string;
  tags?: string[];
  disabled?: boolean;
  body: string;
}

export type ClusterSignal =
  | { type: "run_event"; event: RuntimeEvent }
  | { type: "run_cancel"; runId: string }
  | { type: "skills_reload" };

// ── Space & Agent Harness Control Plane ──

export interface SpaceRecord {
  id: string;
  slug: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSpaceInput {
  slug?: string;
  name: string;
  description?: string;
}

export type AgentHarnessStatus = "healthy" | "error" | "stopped";

export interface AgentResourceSpec {
  cpu: string;
  memoryMb: number;
  maxConcurrentSessions: number;
  sessionTtlSec: number;
  sandboxEnabled: boolean;
  sandboxImage?: string;
  networkPolicy: "none" | "bridge";
}

export interface AgentHarnessConfigSnapshot {
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt?: string;
  skillNames: string[];
  mcpServerIds: string[];
  customToolIds?: string[];
  builtinTools: BuiltinToolName[];
  toolPolicy: ToolPolicy;
  envVars: Record<string, string>;
  resources: AgentResourceSpec;
  contextPolicy: ContextPolicy;
}

export interface AgentHarnessRecord {
  id: string;
  spaceId: string;
  name: string;
  description: string;
  status: AgentHarnessStatus;
  deploymentMode: "managed";
  harnessType: "pi-harness";
  harnessVersion: string;
  activeVersion: string;
  config: AgentHarnessConfigSnapshot;
  apiKeyHash?: string;
  apiKeyPreview?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SanitizedAgentHarnessConfigSnapshot
  extends Omit<AgentHarnessConfigSnapshot, "envVars"> {
  envVars: Record<string, string>;
  envVarKeys: string[];
}

export interface SanitizedAgentHarnessRecord
  extends Omit<AgentHarnessRecord, "config" | "apiKeyHash"> {
  config: SanitizedAgentHarnessConfigSnapshot;
  hasApiKey: boolean;
}

export interface AgentVersionRecord {
  id: string;
  agentId: string;
  version: string;
  config: AgentHarnessConfigSnapshot;
  changeNote?: string;
  createdAt: string;
}

export interface CreateAgentInput {
  spaceId?: string;
  name: string;
  description?: string;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt?: string;
  skillNames?: string[];
  mcpServerIds?: string[];
  customToolIds?: string[];
  builtinTools?: BuiltinToolName[];
  toolPolicy?: ToolPolicy;
  envVars?: Record<string, string>;
  resources?: Partial<AgentResourceSpec>;
  contextPolicy?: ContextPolicy;
}

export interface UpdateAgentInput {
  name?: string;
  description?: string;
  status?: AgentHarnessStatus;
  modelProvider?: string;
  modelId?: string;
  thinkingLevel?: ThinkingLevel;
  systemPrompt?: string;
  skillNames?: string[];
  mcpServerIds?: string[];
  customToolIds?: string[];
  builtinTools?: BuiltinToolName[];
  toolPolicy?: ToolPolicy;
  envVars?: Record<string, string>;
  clearEnvVarKeys?: string[];
  resources?: Partial<AgentResourceSpec>;
  contextPolicy?: ContextPolicy;
  changeNote?: string;
  publishNewVersion?: boolean;
}

// ── Message Channels & Auto-Discovered Groups ──

export type ChannelType = "dingtalk";

export type ChannelConnectionStatus =
  | "connected"
  | "connecting"
  | "reconnecting"
  | "disconnected"
  | "error";

export interface ChannelCredentials {
  clientId: string;
  clientSecret: string;
}

export interface ChannelSettingsConfig {
  cardTemplateId?: string;
  cardContentKey?: string;
  allowedConversationIds?: string[];
  allowedSenderIds?: string[];
  autoReplyGroups?: boolean;
}

export interface ChannelRecord {
  id: string;
  spaceId?: string;
  type: ChannelType;
  name: string;
  description?: string;
  enabled: boolean;
  /** Exclusive 1-to-1 binding: a channel bound to an agent cannot be bound to another agent until unbound. */
  boundAgentId?: string;
  credentials: ChannelCredentials;
  config: ChannelSettingsConfig;
  createdAt: string;
  updatedAt: string;
}

export interface SanitizedChannelRecord
  extends Omit<ChannelRecord, "credentials"> {
  credentials: {
    clientId: string;
    hasSecret: boolean;
  };
  connectionStatus: ChannelConnectionStatus;
  lastError?: string;
  boundAgentName?: string;
  groupCount: number;
}

export interface CreateChannelInput {
  spaceId?: string;
  type?: ChannelType;
  name: string;
  description?: string;
  enabled?: boolean;
  credentials: {
    clientId: string;
    clientSecret: string;
  };
  config?: ChannelSettingsConfig;
}

export interface UpdateChannelInput {
  spaceId?: string;
  name?: string;
  description?: string;
  enabled?: boolean;
  credentials?: {
    clientId?: string;
    clientSecret?: string;
  };
  config?: ChannelSettingsConfig;
}

export interface ChannelGroupRecord {
  id: string;
  channelId: string;
  conversationId: string;
  conversationType: "group" | "direct";
  title: string;
  alias?: string;
  enabled: boolean;
  sessionId: string;
  responsePrompt?: string;
  messageCount: number;
  lastSenderName?: string;
  lastActiveAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateChannelGroupInput {
  alias?: string;
  enabled?: boolean;
  responsePrompt?: string;
}

// ── Online Custom Tools (HTTP API / Script) ──

export type CustomToolKind = "http" | "script";

export interface CustomToolParam {
  name: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  description?: string;
  required?: boolean;
  defaultValue?: unknown;
}

export interface CustomToolHttpConfig {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: string;
  headers?: Record<string, string>;
  bodyTemplate?: string;
}

export interface CustomToolScriptConfig {
  runtime: "javascript";
  code: string;
}

export interface CustomToolRecord {
  id: string;
  spaceId?: string;
  name: string;
  description: string;
  kind: CustomToolKind;
  enabled: boolean;
  parameters: CustomToolParam[];
  http?: CustomToolHttpConfig;
  script?: CustomToolScriptConfig;
  timeoutMs?: number;
  exposure?: "immediate" | "deferred";
  createdAt: string;
  updatedAt: string;
}

export interface SanitizedCustomToolRecord
  extends Omit<CustomToolRecord, "http"> {
  http?: Omit<CustomToolHttpConfig, "headers"> & {
    headerKeys: string[];
  };
}

export interface CreateCustomToolInput {
  spaceId?: string;
  name: string;
  description: string;
  kind: CustomToolKind;
  enabled?: boolean;
  parameters?: CustomToolParam[];
  http?: CustomToolHttpConfig;
  script?: CustomToolScriptConfig;
  timeoutMs?: number;
  exposure?: "immediate" | "deferred";
}

export interface UpdateCustomToolInput {
  spaceId?: string;
  name?: string;
  description?: string;
  kind?: CustomToolKind;
  enabled?: boolean;
  parameters?: CustomToolParam[];
  http?: CustomToolHttpConfig;
  script?: CustomToolScriptConfig;
  timeoutMs?: number;
  exposure?: "immediate" | "deferred";
}

// ── Agent Long-Term Memory ──

export interface SkillCandidateDraft {
  name: string;
  description: string;
  body: string;
  tags: string[];
  status: "pending" | "approved" | "dismissed";
  trigger: "auto" | "manual";
  hitCount: number;
  sourceSessionIds: string[];
  approvedSkillName?: string;
  reviewedAt?: string;
}

export interface AgentMemoryRecord {
  id: string;
  spaceId?: string;
  agentId: string;
  key?: string;
  category?: string;
  content: string;
  tags: string[];
  hitCount?: number;
  sourceSessionIds?: string[];
  candidate?: SkillCandidateDraft;
  createdAt: string;
  updatedAt: string;
}
