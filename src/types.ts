import type { AgentTool } from "@earendil-works/pi-agent-core";

export type StoreType = "memory" | "sqlite" | "postgres";

export type ArtifactStoreType = "local" | "s3";

export type SandboxProviderType = "none" | "docker" | "kubernetes";

export interface SandboxConfig {
  enabled?: boolean;
  image?: string;
  network?: "none" | "bridge";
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
  | "sandbox_exec"
  | "sandbox_read_file"
  | "sandbox_write_file"
  | "sandbox_export_artifact";

export interface SessionRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  agent: AgentModelConfig;
  contextPolicy: ContextPolicy;
  sandbox?: SandboxConfig;
  skills: string[];
  mcpServers: string[];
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
  agent?: AgentModelConfig;
  contextPolicy?: ContextPolicy;
  sandbox?: SandboxConfig;
  skills?: string[];
  mcpServers?: string[];
  builtinTools?: BuiltinToolName[];
  toolPolicy?: ToolPolicy;
  metadata?: Record<string, unknown>;
}

export interface RunInput {
  prompt: string;
  payload?: Record<string, unknown>;
}

export interface StartRunInput {
  sessionId?: string;
  idempotencyKey?: string;
  mode?: RunMode;
  agent?: AgentModelConfig;
  contextPolicy?: ContextPolicy;
  sandbox?: SandboxConfig;
  input: RunInput;
  skills?: string[];
  mcpServers?: string[];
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

export interface RunRecord {
  id: string;
  sessionId: string;
  idempotencyKey?: string;
  status: RunStatus;
  mode: RunMode;
  input: RunInput;
  outputText?: string;
  outputData?: unknown;
  outputSchema?: Record<string, unknown>;
  artifacts?: ArtifactRecord[];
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

export interface TriggerConfig {
  id: string;
  name?: string;
  enabled: boolean;
  /** Optional cron expression for built-in scheduler. */
  cron?: string;
  /** Optional HMAC-SHA256 secret for webhook firing (falls back to global RUNTIME_WEBHOOK_SECRET). */
  webhookSecret?: string;
  /** Reuse a fixed sessionId across fires if set; otherwise create a fresh session per fire. */
  sessionId?: string;
  agent?: AgentModelConfig;
  contextPolicy?: ContextPolicy;
  promptTemplate: string;
  skills?: string[];
  mcpServers?: string[];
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
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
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
  description?: string;
  tags?: string[];
  disabled?: boolean;
  body: string;
}

export type ClusterSignal =
  | { type: "run_event"; event: RuntimeEvent }
  | { type: "run_cancel"; runId: string }
  | { type: "skills_reload" };
