import type { RuntimeConfig } from "../config.ts";
import { LocalArtifactStore } from "./local-artifact-store.ts";
import { S3ArtifactStore } from "./s3-artifact-store.ts";

export interface ArtifactStore {
  put(key: string, data: Buffer, contentType?: string): Promise<void>;
  get(key: string): Promise<Buffer | undefined>;
  delete(key: string): Promise<boolean>;
  exists(key: string): Promise<boolean>;
}

export function createArtifactStore(
  config: RuntimeConfig["artifactStore"],
): ArtifactStore {
  if (config.type === "s3") {
    if (!config.s3Bucket || !config.s3AccessKeyId || !config.s3SecretAccessKey) {
      throw new Error(
        "S3_BUCKET, S3_ACCESS_KEY_ID, and S3_SECRET_ACCESS_KEY are required when ARTIFACT_STORE_TYPE=s3.",
      );
    }
    return new S3ArtifactStore({
      endpoint: config.s3Endpoint,
      bucket: config.s3Bucket,
      region: config.s3Region,
      accessKeyId: config.s3AccessKeyId,
      secretAccessKey: config.s3SecretAccessKey,
    });
  }
  return new LocalArtifactStore(config.localDir);
}
