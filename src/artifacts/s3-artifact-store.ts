import { createHash, createHmac } from "node:crypto";
import type { ArtifactStore } from "./artifact-store.ts";

export interface S3ArtifactStoreOptions {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf-8").digest();
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Zero-dependency S3 / Aliyun OSS / MinIO compatible ArtifactStore using AWS Signature V4.
 */
export class S3ArtifactStore implements ArtifactStore {
  constructor(private readonly opts: S3ArtifactStoreOptions) {}

  private buildObjectUrl(key: string): URL {
    const encodedKey = encodeS3Key(key);
    if (this.opts.endpoint) {
      const base = this.opts.endpoint.replace(/\/+$/, "");
      return new URL(`${base}/${encodeURIComponent(this.opts.bucket)}/${encodedKey}`);
    }
    return new URL(
      `https://${this.opts.bucket}.s3.${this.opts.region}.amazonaws.com/${encodedKey}`,
    );
  }

  private signRequest(
    method: string,
    url: URL,
    payload: Buffer | string,
    extraHeaders: Record<string, string> = {},
  ): Record<string, string> {
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(payload);

    const headers: Record<string, string> = {
      host: url.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
      ...extraHeaders,
    };

    const sortedKeys = Object.keys(headers)
      .map((k) => k.toLowerCase())
      .sort();
    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      lowerHeaders[k.toLowerCase()] = v.trim();
    }

    const canonicalHeaders = sortedKeys
      .map((k) => `${k}:${lowerHeaders[k]}\n`)
      .join("");
    const signedHeaders = sortedKeys.join(";");
    const canonicalRequest = [
      method,
      url.pathname,
      url.searchParams.toString(),
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const credentialScope = `${dateStamp}/${this.opts.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      credentialScope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const kDate = hmac(`AWS4${this.opts.secretAccessKey}`, dateStamp);
    const kRegion = hmac(kDate, this.opts.region);
    const kService = hmac(kRegion, "s3");
    const kSigning = hmac(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning)
      .update(stringToSign, "utf-8")
      .digest("hex");

    return {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${this.opts.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
  }

  async put(
    key: string,
    data: Buffer,
    contentType = "application/octet-stream",
  ): Promise<void> {
    const url = this.buildObjectUrl(key);
    const headers = this.signRequest("PUT", url, data, {
      "content-type": contentType,
    });
    const res = await fetch(url.toString(), {
      method: "PUT",
      headers,
      body: new Uint8Array(data),
    });
    if (!res.ok) {
      throw new Error(`S3 PUT ${key} failed (${res.status}): ${await res.text()}`);
    }
  }

  async get(key: string): Promise<Buffer | undefined> {
    const url = this.buildObjectUrl(key);
    const headers = this.signRequest("GET", url, "");
    const res = await fetch(url.toString(), { method: "GET", headers });
    if (res.status === 404) return undefined;
    if (!res.ok) {
      throw new Error(`S3 GET ${key} failed (${res.status}): ${await res.text()}`);
    }
    return Buffer.from(await res.arrayBuffer());
  }

  async delete(key: string): Promise<boolean> {
    const url = this.buildObjectUrl(key);
    const headers = this.signRequest("DELETE", url, "");
    const res = await fetch(url.toString(), { method: "DELETE", headers });
    if (res.status === 404) return false;
    if (!res.ok) {
      throw new Error(`S3 DELETE ${key} failed (${res.status}): ${await res.text()}`);
    }
    return true;
  }

  async exists(key: string): Promise<boolean> {
    const url = this.buildObjectUrl(key);
    const headers = this.signRequest("HEAD", url, "");
    const res = await fetch(url.toString(), { method: "HEAD", headers });
    return res.ok;
  }
}
