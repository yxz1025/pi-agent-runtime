import { posix } from "node:path";
import type {
  SandboxConfig,
  SandboxExecResult,
  SandboxInstanceInfo,
  SandboxProviderType,
} from "../types.ts";

export interface SandboxFileEntry {
  /** Relative path inside /workspace, e.g. "skills/my-skill/scripts/run.py". */
  path: string;
  content: Buffer;
}

export interface SandboxProvider {
  readonly kind: SandboxProviderType;
  ensureSandbox(
    sessionId: string,
    override?: SandboxConfig,
  ): Promise<SandboxInstanceInfo>;
  exec(
    sessionId: string,
    command: string,
    opts?: { cwd?: string; timeoutMs?: number; env?: Record<string, string> },
  ): Promise<SandboxExecResult>;
  readFile(sessionId: string, workspacePath: string): Promise<Buffer>;
  writeFile(
    sessionId: string,
    workspacePath: string,
    content: Buffer,
  ): Promise<void>;
  syncFiles(sessionId: string, files: SandboxFileEntry[]): Promise<void>;
  listOutputFiles(sessionId: string): Promise<string[]>;
  exportWorkspaceArchive(sessionId: string): Promise<Buffer | undefined>;
  importWorkspaceArchive(sessionId: string, archive: Buffer): Promise<void>;
  destroySandbox(sessionId: string): Promise<void>;
  listSandboxes(): Promise<SandboxInstanceInfo[]>;
}

/**
 * Normalizes and validates a path inside the sandbox's /workspace root.
 * Rejects path traversal attempts (.. or outside /workspace).
 */
export function assertWorkspacePath(inputPath: string): string {
  const normalized = inputPath.replace(/\\/g, "/").trim();
  if (!normalized) {
    throw new Error("Workspace path must not be empty.");
  }
  const full = normalized.startsWith("/")
    ? posix.normalize(normalized)
    : posix.normalize(posix.join("/workspace", normalized));

  if (full !== "/workspace" && !full.startsWith("/workspace/")) {
    throw new Error(
      `Sandbox path "${inputPath}" escapes /workspace boundary.`,
    );
  }
  return full;
}

export function sanitizeContainerName(prefix: string, sessionId: string): string {
  const safe = sessionId.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 42);
  return `${prefix}-${safe}`.replace(/-+/g, "-").replace(/-$/, "");
}
