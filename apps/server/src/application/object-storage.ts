import type { ResolvedTrendPublishConfig } from "@trendpublish/core/config";
import { LocalFileObjectStorage } from "@trendpublish/storage/local";
import { S3ObjectStorage } from "@trendpublish/storage/s3";
import type { ObjectStorage } from "@trendpublish/storage";

export function createConfiguredObjectStorage(
  config: ResolvedTrendPublishConfig["objectStorage"],
): ObjectStorage {
  if (config.mode === "local") return new LocalFileObjectStorage(config.local.path);
  return new S3ObjectStorage({
    bucket: config.s3.bucket,
    region: config.s3.region,
    ...(config.s3.endpoint ? { endpoint: config.s3.endpoint } : {}),
    ...(config.s3.accessKeyId && config.s3.secretAccessKey
      ? {
          accessKeyId: config.s3.accessKeyId,
          secretAccessKey: config.s3.secretAccessKey,
        }
      : {}),
    forcePathStyle: config.s3.forcePathStyle,
    ...(config.s3.prefix ? { prefix: config.s3.prefix } : {}),
  });
}
