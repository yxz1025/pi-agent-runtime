import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const ENC_PREFIX = "enc:v1:";

export class SecretCipher {
  private readonly key: Buffer | undefined;

  constructor(rawKey?: string) {
    const trimmed = rawKey?.trim();
    if (trimmed) {
      this.key = createHash("sha256").update(trimmed, "utf-8").digest();
    }
  }

  get enabled(): boolean {
    return Boolean(this.key);
  }

  encrypt(plaintext: string): string {
    if (!this.key || !plaintext || plaintext.startsWith(ENC_PREFIX)) {
      return plaintext;
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf-8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `${ENC_PREFIX}${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
  }

  decrypt(value: string): string {
    if (!value.startsWith(ENC_PREFIX)) return value;
    if (!this.key) {
      throw new Error(
        "Encrypted secret encountered but RUNTIME_ENCRYPTION_KEY is not configured.",
      );
    }
    const rest = value.slice(ENC_PREFIX.length);
    const [ivHex, tagHex, dataHex] = rest.split(":");
    if (!ivHex || !tagHex || dataHex === undefined) {
      throw new Error("Malformed encrypted secret format.");
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      Buffer.from(ivHex, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return decrypted.toString("utf-8");
  }

  encryptRecord(
    record?: Record<string, string>,
  ): Record<string, string> | undefined {
    if (!record) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(record)) {
      out[k] = this.encrypt(v);
    }
    return out;
  }

  decryptRecord(
    record?: Record<string, string>,
  ): Record<string, string> | undefined {
    if (!record) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(record)) {
      out[k] = this.decrypt(v);
    }
    return out;
  }
}
