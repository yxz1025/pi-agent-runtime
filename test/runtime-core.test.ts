import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assertOutboundUrlAllowed,
  assertWorkspacePath,
  estimateContextBudget,
  LocalArtifactStore,
  MemoryStateStore,
  PolicyGuard,
  projectContextMessages,
  SecretCipher,
  shouldAttemptHistoryCompaction,
  SkillRegistry,
  SqliteStateStore,
  validateStructuredOutput,
} from "../src/index.ts";

test("PolicyGuard enforces deny, require_approval, and http_request method/host rules", () => {
  const guard = new PolicyGuard({
    default: "allow",
    deny: ["*_delete_*"],
    requireApproval: ["http_request:POST:api.erp.internal", "erp_write"],
  });

  assert.equal(guard.evaluate("item_delete_all", {}).action, "deny");
  assert.equal(
    guard.evaluate("http_request", {
      method: "POST",
      url: "https://api.erp.internal/orders",
    }).action,
    "require_approval",
  );
  assert.equal(
    guard.evaluate("http_request", {
      method: "GET",
      url: "https://api.erp.internal/orders",
    }).action,
    "allow",
  );
  assert.equal(guard.evaluate("read_skill", { name: "x" }).action, "allow");
});

test("SsrfGuard blocks private networks by default and honors allowlist", () => {
  assert.throws(() =>
    assertOutboundUrlAllowed("http://127.0.0.1:8080/internal", {}),
  );
  assert.throws(() =>
    assertOutboundUrlAllowed("http://169.254.169.254/latest/meta-data", {}),
  );
  assert.doesNotThrow(() =>
    assertOutboundUrlAllowed("https://api.example.com/v1/data", {
      allowedHosts: ["*.example.com"],
    }),
  );
});

test("SkillRegistry discovers SKILL.md and deduplicates case-insensitively", () => {
  const root = mkdtempSync(join(tmpdir(), "ar-skills-"));
  try {
    mkdirSync(join(root, "alpha"), { recursive: true });
    mkdirSync(join(root, "alpha-dup"), { recursive: true });
    writeFileSync(
      join(root, "alpha", "SKILL.md"),
      "---\nname: AlphaSkill\ndescription: First\n---\nBody 1\n",
      "utf-8",
    );
    writeFileSync(
      join(root, "alpha-dup", "SKILL.md"),
      "---\nname: alphaskill\ndescription: Duplicate\n---\nBody 2\n",
      "utf-8",
    );

    const registry = new SkillRegistry([root]);
    const res = registry.reload();
    assert.equal(res.count, 1);
    assert.equal(registry.get("ALPHASKILL")?.body, "Body 1");
    assert.equal(res.diagnostics.length, 1);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ContextBudget and ContextProjector guard long context windows", () => {
  const bigHistory = Array.from({ length: 40 }, (_, idx) => ({
    role: idx % 2 === 0 ? "user" : "assistant",
    content: "x".repeat(2000),
  }));
  const budget = estimateContextBudget({
    contextWindow: 32_000,
    maxOutputTokens: 4_000,
    systemPrompt: "System",
    userPrompt: "Hello",
    history: bigHistory,
    tools: [],
  });
  assert.equal(shouldAttemptHistoryCompaction(budget, true, 0.3), true);

  const projected = projectContextMessages(
    [{ role: "toolResult", content: "a".repeat(25_000) }],
    4_000,
  );
  assert.equal(projected.truncatedCount, 1);
  assert.ok(projected.removedCharacters > 15_000);
});

test("MemoryStateStore and SqliteStateStore persist sessions, transcripts, and runs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ar-sqlite-"));
  const stores = [new MemoryStateStore(), new SqliteStateStore(dir)];
  try {
    for (const store of stores) {
      await store.init();
      const now = new Date().toISOString();
      await store.saveSession({
        id: "sess_1",
        createdAt: now,
        updatedAt: now,
        archived: false,
        agent: {},
        contextPolicy: { autoCompact: true },
        skills: [],
        mcpServers: [],
        builtinTools: ["http_request"],
        toolPolicy: { default: "allow" },
        stats: {
          runCount: 0,
          compactionCount: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
        },
      });
      await store.saveSessionTranscript("sess_1", [{ type: "session", id: "sess_1" }]);
      assert.equal((await store.getSession("sess_1"))?.id, "sess_1");
      assert.equal((await store.getSessionTranscript("sess_1"))?.length, 1);
      await store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SecretCipher encrypts and decrypts secrets with AES-256-GCM", () => {
  const cipher = new SecretCipher("my-enterprise-master-key");
  const encrypted = cipher.encrypt("sk-live-12345");
  assert.ok(encrypted.startsWith("enc:v1:"));
  assert.notEqual(encrypted, "sk-live-12345");
  assert.equal(cipher.decrypt(encrypted), "sk-live-12345");
});

test("validateStructuredOutput extracts fenced JSON and validates schema", () => {
  const schema = {
    type: "object",
    required: ["summary", "score"],
    properties: {
      summary: { type: "string" },
      score: { type: "number" },
    },
  };
  const ok = validateStructuredOutput(
    "Here is the result:\n```json\n{\"summary\":\"good\",\"score\":95}\n```",
    schema,
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.data, { summary: "good", score: 95 });

  const bad = validateStructuredOutput("{\"summary\":\"missing score\"}", schema);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.length > 0);
});

test("Distributed session locks, cron dedup, and zombie run reclaim work on SqliteStateStore", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ar-ha-"));
  const store = new SqliteStateStore(dir, new SecretCipher("test-key"));
  try {
    await store.init();
    assert.equal(await store.acquireSessionLock("sess_a", "pod-1", 10_000), true);
    assert.equal(await store.acquireSessionLock("sess_a", "pod-2", 10_000), false);
    await store.releaseSessionLock("sess_a", "pod-1");
    assert.equal(await store.acquireSessionLock("sess_a", "pod-2", 10_000), true);

    assert.equal(await store.tryAcquireCronSlot("trig:2026-11-30T10:00"), true);
    assert.equal(await store.tryAcquireCronSlot("trig:2026-11-30T10:00"), false);

    const past = new Date(Date.now() - 60_000).toISOString();
    await store.saveRun({
      id: "run_zombie",
      sessionId: "sess_a",
      status: "running",
      mode: "async",
      input: { prompt: "test" },
      workerId: "dead-pod",
      leaseExpiresAt: past,
      toolAudit: [],
      metrics: {
        inputTokens: 0,
        outputTokens: 0,
        compactionCount: 0,
        toolCalls: 0,
        toolErrors: 0,
      },
      createdAt: past,
      updatedAt: past,
    });
    const reclaimed = await store.reclaimExpiredRuns(new Date().toISOString());
    assert.equal(reclaimed.length, 1);
    assert.equal(reclaimed[0].status, "failed");
    assert.equal(reclaimed[0].error?.code, "WORKER_LEASE_EXPIRED");
    await store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SkillRegistry upsertSkill and deleteSkill guard against path traversal", () => {
  const root = mkdtempSync(join(tmpdir(), "ar-skills-write-"));
  try {
    const registry = new SkillRegistry([root]);
    registry.reload();

    const saved = registry.upsertSkill("my-skill", {
      description: "Test skill",
      tags: ["ops"],
      body: "# Steps\n1. Do work",
    });
    assert.equal(saved.name, "my-skill");
    assert.equal(registry.get("my-skill")?.description, "Test skill");

    assert.throws(() =>
      registry.upsertSkill("../escape", { body: "bad" }),
    );
    assert.equal(registry.deleteSkill("my-skill"), true);
    assert.equal(registry.get("my-skill"), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ModelSettings persist in SqliteStateStore and sanitize secrets", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ar-model-settings-"));
  const store = new SqliteStateStore(dir);
  try {
    await store.init();
    await store.saveModelSettings({
      defaultProvider: "deepseek",
      defaultModelId: "deepseek-chat",
      providers: {
        deepseek: {
          provider: "deepseek",
          baseUrl: "https://api.deepseek.com/v1",
          apiKey: "sk-secret",
        },
      },
      updatedAt: new Date().toISOString(),
    });
    const loaded = await store.getModelSettings();
    assert.equal(loaded?.defaultProvider, "deepseek");
    assert.equal(loaded?.providers.deepseek.apiKey, "sk-secret");
    await store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("assertWorkspacePath enforces /workspace boundary and LocalArtifactStore + SkillPackage work", async () => {
  assert.equal(assertWorkspacePath("output/report.xlsx"), "/workspace/output/report.xlsx");
  assert.equal(assertWorkspacePath("/workspace/skills/a/run.py"), "/workspace/skills/a/run.py");
  assert.throws(() => assertWorkspacePath("/etc/passwd"));
  assert.throws(() => assertWorkspacePath("../../etc/shadow"));

  const dir = mkdtempSync(join(tmpdir(), "ar-pkg-"));
  try {
    const store = new MemoryStateStore();
    await store.init();
    const artifacts = new LocalArtifactStore(dir);
    const registry = new SkillRegistry([], store);

    const installed = await registry.installPackageAsync(
      "data-script-skill",
      {
        files: [
          {
            path: "SKILL.md",
            content: "---\nname: data-script-skill\ndescription: Runs python analysis\ntags:\n  - data\n---\nRun scripts/run.py",
          },
          {
            path: "scripts/run.py",
            content: "print('hello from sandbox')",
          },
        ],
      },
      artifacts,
    );
    assert.equal(installed.name, "data-script-skill");
    assert.ok(installed.packageKey);
    assert.ok(installed.packageSha256);
    assert.deepEqual(installed.packageFiles, ["SKILL.md", "scripts/run.py"]);
    assert.equal(await artifacts.exists(installed.packageKey!), true);
    await store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
