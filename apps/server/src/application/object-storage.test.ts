import { expect, test } from "vite-plus/test";
import { LocalFileObjectStorage } from "@trendpublish/storage/local";
import { S3ObjectStorage } from "@trendpublish/storage/s3";
import { resolveTrendPublishConfig } from "@trendpublish/core/config";
import { createConfiguredObjectStorage } from "./object-storage.ts";

test("local runtime selects local file object storage by default", () => {
  const storage = createConfiguredObjectStorage(resolveTrendPublishConfig({}).objectStorage);
  expect(storage).toBeInstanceOf(LocalFileObjectStorage);
});

test("local runtime selects generic S3 storage from deployment config", () => {
  const config = resolveTrendPublishConfig({
    objectStorage: {
      mode: "s3",
      s3: { region: "auto", bucket: "trendpublish" },
    },
  });
  expect(createConfiguredObjectStorage(config.objectStorage)).toBeInstanceOf(S3ObjectStorage);
});
