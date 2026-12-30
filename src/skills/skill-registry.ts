import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, relative, resolve } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import type { ArtifactStore } from "../artifacts/artifact-store.ts";
import type { StateStore } from "../store/store.ts";
import type {
  InstallSkillPackageInput,
  SkillDocument,
  SkillMetadata,
  UpsertSkillInput,
} from "../types.ts";

const VALID_SKILL_SLUG = /^[a-zA-Z0-9._-]+$/;

function foldName(name: string): string {
  return name.trim().toUpperCase().toLowerCase();
}

function assertSafeSkillName(name: string): string {
  const trimmed = name.trim();
  if (
    !trimmed ||
    trimmed === "." ||
    trimmed === ".." ||
    !VALID_SKILL_SLUG.test(trimmed)
  ) {
    throw new Error(
      `Invalid skill name "${name}". Only alphanumeric, ".", "_", and "-" are allowed.`,
    );
  }
  return trimmed;
}

function assertInsideRoot(rootDir: string, targetPath: string): void {
  const rel = relative(resolve(rootDir), resolve(targetPath));
  if (!rel || rel.startsWith("..") || rel.includes("..\\") || rel.includes("../")) {
    throw new Error(`Refusing to access path outside skills root: ${targetPath}`);
  }
}

function parseSkillFile(filePath: string): SkillDocument | undefined {
  const raw = readFileSync(filePath, "utf-8").replace(/\r\n/g, "\n");
  const match = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/u);
  let frontmatter: Record<string, unknown> = {};
  let body = raw;
  if (match) {
    try {
      const parsed = parseYaml(match[1]);
      if (parsed && typeof parsed === "object") {
        frontmatter = parsed as Record<string, unknown>;
      }
    } catch {
      return undefined;
    }
    body = match[2] ?? "";
  }

  const parentDirName = basename(resolve(filePath, ".."));
  const name =
    typeof frontmatter.name === "string" && frontmatter.name.trim()
      ? frontmatter.name.trim()
      : parentDirName;
  const description =
    typeof frontmatter.description === "string"
      ? frontmatter.description.trim()
      : "";
  const disabled = frontmatter.disabled === true;
  const tags = Array.isArray(frontmatter.tags)
    ? frontmatter.tags.map((item) => String(item).trim()).filter(Boolean)
    : [];

  return {
    name,
    description,
    filePath,
    tags,
    disabled,
    body: body.trim(),
  };
}

function collectSkillFiles(rootDir: string, out: string[]): void {
  if (!existsSync(rootDir)) return;
  const entries = readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      const directSkill = join(fullPath, "SKILL.md");
      if (existsSync(directSkill) && statSync(directSkill).isFile()) {
        out.push(directSkill);
      } else {
        collectSkillFiles(fullPath, out);
      }
    } else if (entry.isFile() && entry.name.toLowerCase() === "skill.md") {
      out.push(fullPath);
    }
  }
}

export class SkillRegistry {
  private readonly skillsByKey = new Map<string, SkillDocument>();
  private readonly allSkillsByKey = new Map<string, SkillDocument>();
  private diagnostics: string[] = [];

  constructor(
    private readonly roots: string[],
    private readonly store?: StateStore,
  ) {}

  reload(): { count: number; diagnostics: string[] } {
    this.skillsByKey.clear();
    this.allSkillsByKey.clear();
    this.diagnostics = [];

    for (const root of this.roots) {
      const files: string[] = [];
      collectSkillFiles(root, files);
      for (const filePath of files) {
        const doc = parseSkillFile(filePath);
        if (!doc) {
          this.diagnostics.push(`Invalid skill frontmatter: ${filePath}`);
          continue;
        }
        const key = foldName(doc.name);
        if (this.allSkillsByKey.has(key)) {
          this.diagnostics.push(
            `Skill name collision ignored: ${doc.name} (${filePath})`,
          );
          continue;
        }
        this.allSkillsByKey.set(key, doc);
        if (!doc.disabled) {
          this.skillsByKey.set(key, doc);
        }
      }
    }

    return { count: this.skillsByKey.size, diagnostics: [...this.diagnostics] };
  }

  /**
   * Reloads local read-only skillsDirs and overlays shared skills from StateStore
   * so dynamically edited skills stay synchronized across all instances.
   */
  async reloadAsync(): Promise<{ count: number; diagnostics: string[] }> {
    this.reload();
    if (this.store) {
      const stored = await this.store.listStoredSkills();
      for (const doc of stored) {
        const key = foldName(doc.name);
        this.allSkillsByKey.set(key, doc);
        if (doc.disabled) {
          this.skillsByKey.delete(key);
        } else {
          this.skillsByKey.set(key, doc);
        }
      }
    }
    return { count: this.skillsByKey.size, diagnostics: [...this.diagnostics] };
  }

  list(opts?: { includeDisabled?: boolean; spaceId?: string }): SkillMetadata[] {
    const source = opts?.includeDisabled
      ? this.allSkillsByKey
      : this.skillsByKey;
    return [...source.values()]
      .filter((s) => !opts?.spaceId || !s.spaceId || s.spaceId === opts.spaceId)
      .map(({ body: _body, ...meta }) => meta)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  get(
    name: string,
    opts?: { includeDisabled?: boolean },
  ): SkillDocument | undefined {
    const source = opts?.includeDisabled
      ? this.allSkillsByKey
      : this.skillsByKey;
    return source.get(foldName(name));
  }

  resolveSelection(names?: string[]): SkillDocument[] {
    if (!names || names.length === 0) return [];
    const resolved: SkillDocument[] = [];
    for (const name of names) {
      const found = this.get(name);
      if (found) resolved.push(found);
    }
    return resolved;
  }

  upsertSkill(name: string, input: UpsertSkillInput): SkillDocument {
    const safeName = assertSafeSkillName(name);
    const primaryRoot = this.roots[0];
    if (!primaryRoot) {
      throw new Error("No skills directory configured (SKILLS_DIRS is empty).");
    }

    const existing = this.allSkillsByKey.get(foldName(safeName));
    let targetFile: string;
    if (existing && !existing.filePath.startsWith("store://")) {
      targetFile = existing.filePath;
    } else {
      const skillDir = join(primaryRoot, safeName);
      assertInsideRoot(primaryRoot, skillDir);
      mkdirSync(skillDir, { recursive: true });
      targetFile = join(skillDir, "SKILL.md");
    }

    const frontmatter: Record<string, unknown> = {
      name: safeName,
      description: (input.description ?? "").trim(),
    };
    if (input.tags && input.tags.length > 0) {
      frontmatter.tags = input.tags.map((t) => t.trim()).filter(Boolean);
    }
    if (input.disabled === true) {
      frontmatter.disabled = true;
    }

    const yamlBlock = stringifyYaml(frontmatter).trimEnd();
    const content = `---\n${yamlBlock}\n---\n\n${input.body.trim()}\n`;
    writeFileSync(targetFile, content, "utf-8");
    this.reload();

    const saved = this.get(safeName, { includeDisabled: true });
    if (!saved) {
      throw new Error(`Failed to reload saved skill "${safeName}".`);
    }
    return saved;
  }

  /**
   * Multi-instance safe upsert: persists to shared StateStore and broadcasts
   * a reload signal so every replica immediately sees the updated skill.
   */
  async upsertSkillAsync(
    name: string,
    input: UpsertSkillInput,
  ): Promise<SkillDocument> {
    const safeName = assertSafeSkillName(name);
    if (!this.store) {
      return this.upsertSkill(safeName, input);
    }
    const doc: SkillDocument = {
      name: safeName,
      spaceId: input.spaceId?.trim() || undefined,
      ownerAgentId: input.ownerAgentId?.trim() || undefined,
      source: input.source ?? "local",
      description: (input.description ?? "").trim(),
      tags: (input.tags ?? []).map((t) => t.trim()).filter(Boolean),
      disabled: input.disabled === true,
      filePath: `store://skills/${safeName}`,
      body: input.body.trim(),
    };
    await this.store.saveStoredSkill(doc);
    await this.reloadAsync();
    await this.store.publishSignal({ type: "skills_reload" }).catch(() => {});
    return doc;
  }

  /**
   * Installs a multi-file skill package (SKILL.md + scripts/* + assets) into ArtifactStore
   * and registers its versioned metadata in StateStore so every replica and sandbox can sync it.
   */
  async installPackageAsync(
    name: string,
    input: InstallSkillPackageInput,
    artifactStore: ArtifactStore,
  ): Promise<SkillDocument> {
    const safeName = assertSafeSkillName(name);
    if (!input.files || input.files.length === 0) {
      throw new Error("Skill package must contain at least one file.");
    }

    const normalizedFiles: Array<{ path: string; contentBase64: string }> = [];
    let skillMdText = "";

    for (const file of input.files) {
      const cleanPath = file.path.replace(/\\/g, "/").replace(/^\/+/, "");
      if (!cleanPath || cleanPath.includes("..") || cleanPath.startsWith("/")) {
        throw new Error(`Invalid relative file path in skill package: "${file.path}"`);
      }
      const buf =
        file.contentBase64 !== undefined
          ? Buffer.from(file.contentBase64, "base64")
          : Buffer.from(file.content ?? "", "utf-8");
      normalizedFiles.push({
        path: cleanPath,
        contentBase64: buf.toString("base64"),
      });
      if (cleanPath.toLowerCase() === "skill.md") {
        skillMdText = buf.toString("utf-8").replace(/\r\n/g, "\n");
      }
    }

    const bundleBuf = Buffer.from(
      JSON.stringify({ name: safeName, files: normalizedFiles }),
      "utf-8",
    );
    const packageSha256 = createHash("sha256").update(bundleBuf).digest("hex");
    const packageKey = `skills/${safeName}/${packageSha256}.json`;
    await artifactStore.put(packageKey, bundleBuf, "application/json");

    let description = (input.description ?? "").trim();
    let tags = (input.tags ?? []).map((t) => t.trim()).filter(Boolean);
    let body = skillMdText;
    const fmMatch = skillMdText.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/u);
    if (fmMatch) {
      try {
        const fm = parseYaml(fmMatch[1]) as Record<string, unknown>;
        if (!description && typeof fm?.description === "string") {
          description = fm.description.trim();
        }
        if (tags.length === 0 && Array.isArray(fm?.tags)) {
          tags = fm.tags.map((t) => String(t).trim()).filter(Boolean);
        }
      } catch {
        // Ignore frontmatter parse warnings
      }
      body = (fmMatch[2] ?? "").trim();
    }

    const doc: SkillDocument = {
      name: safeName,
      spaceId: input.spaceId?.trim() || undefined,
      description,
      tags,
      disabled: input.disabled === true,
      filePath: `artifact://${packageKey}`,
      body: body || `Multi-file skill package synced to /workspace/skills/${safeName}/`,
      packageKey,
      packageSha256,
      packageFiles: normalizedFiles.map((f) => f.path),
    };

    if (this.store) {
      await this.store.saveStoredSkill(doc);
      await this.reloadAsync();
      await this.store.publishSignal({ type: "skills_reload" }).catch(() => {});
    } else {
      const key = foldName(safeName);
      this.allSkillsByKey.set(key, doc);
      if (!doc.disabled) this.skillsByKey.set(key, doc);
    }

    return doc;
  }

  deleteSkill(name: string): boolean {
    const safeName = assertSafeSkillName(name);
    const primaryRoot = this.roots[0];
    if (!primaryRoot) return false;
    const existing = this.allSkillsByKey.get(foldName(safeName));
    if (!existing) return false;

    const skillDir = resolve(existing.filePath, "..");
    assertInsideRoot(primaryRoot, skillDir);
    rmSync(skillDir, { recursive: true, force: true });
    this.reload();
    return true;
  }

  async deleteSkillAsync(name: string): Promise<boolean> {
    const safeName = assertSafeSkillName(name);
    if (!this.store) {
      return this.deleteSkill(safeName);
    }
    const deletedFromStore = await this.store.deleteStoredSkill(safeName);
    let deletedLocal = false;
    if (!deletedFromStore) {
      try {
        deletedLocal = this.deleteSkill(safeName);
      } catch {
        deletedLocal = false;
      }
    }
    await this.reloadAsync();
    if (deletedFromStore || deletedLocal) {
      await this.store.publishSignal({ type: "skills_reload" }).catch(() => {});
      return true;
    }
    return false;
  }

  getDiagnostics(): string[] {
    return [...this.diagnostics];
  }
}
