import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, relative, resolve } from "node:path";
import type { ArtifactStore } from "./artifact-store.ts";

export class LocalArtifactStore implements ArtifactStore {
  private readonly root: string;

  constructor(rootDir: string) {
    this.root = resolve(rootDir);
  }

  private resolveSafePath(key: string): string {
    const clean = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!clean || clean.includes("..")) {
      throw new Error(`Invalid artifact storage key: ${key}`);
    }
    const target = resolve(this.root, clean);
    const rel = relative(this.root, target);
    if (!rel || rel.startsWith("..") || rel.includes("..\\") || rel.includes("../")) {
      throw new Error(`Artifact path escapes root: ${key}`);
    }
    return target;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const target = this.resolveSafePath(key);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, data);
  }

  async get(key: string): Promise<Buffer | undefined> {
    const target = this.resolveSafePath(key);
    if (!existsSync(target)) return undefined;
    return readFileSync(target);
  }

  async delete(key: string): Promise<boolean> {
    const target = this.resolveSafePath(key);
    if (!existsSync(target)) return false;
    rmSync(target, { force: true });
    return true;
  }

  async exists(key: string): Promise<boolean> {
    const target = this.resolveSafePath(key);
    return existsSync(target);
  }
}
