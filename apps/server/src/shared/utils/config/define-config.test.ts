import { expect, test } from "vitest";
import { assertEquals } from "../../test/assert.ts";
import { resolveTrendPublishConfig } from "./define-config.ts";

test("resolveTrendPublishConfig only resolves deployment concerns", () => {
  const config = resolveTrendPublishConfig({
    server: { apiKey: "server-key", port: 9000 },
    database: { sqlitePath: "data/test.sqlite3" },
    observability: { enabled: false, environment: "test" },
  });

  assertEquals(config.server, { apiKey: "server-key", port: 9000, previewReceiptSecret: "" });
  assertEquals(config.database.sqlitePath, "data/test.sqlite3");
  assertEquals(config.objectStorage.mode, "local");
  assertEquals(config.observability.enabled, false);
  assertEquals(config.observability.environment, "test");
});

test("resolveTrendPublishConfig provides infrastructure defaults", () => {
  const config = resolveTrendPublishConfig({});

  assertEquals(config.server, { apiKey: "", port: 8000, previewReceiptSecret: "" });
  assertEquals(config.database.sqlitePath, "data/trendpublish.sqlite3");
  assertEquals(config.objectStorage.local.path, "data/objects");
  assertEquals(config.observability.serviceName, "trendpublish");
  assertEquals(config.weixinImages, { contentTargetKb: 800, coverTargetKb: 500, quality: 85 });
});

test.each([
  { contentTargetKb: 801 },
  { coverTargetKb: 10_241 },
  { quality: 101 },
  { quality: Number.NaN },
])("rejects invalid Weixin image settings %o", (weixinImages) => {
  expect(() => resolveTrendPublishConfig({ weixinImages })).toThrow(/TRENDPUBLISH_WEIXIN/);
});

test("resolveTrendPublishConfig resolves a generic S3 deployment", () => {
  const config = resolveTrendPublishConfig({
    objectStorage: {
      mode: "s3",
      s3: {
        endpoint: "https://s3.example.com",
        region: "auto",
        bucket: "trendpublish",
        accessKeyId: "access",
        secretAccessKey: "secret",
        forcePathStyle: true,
        prefix: "objects",
      },
    },
  });
  assertEquals(config.objectStorage.mode, "s3");
  assertEquals(config.objectStorage.s3.bucket, "trendpublish");
  assertEquals(config.objectStorage.s3.forcePathStyle, true);
});

test("resolveTrendPublishConfig rejects incomplete S3 configuration", () => {
  expect(() =>
    resolveTrendPublishConfig({ objectStorage: { mode: "s3", s3: { region: "auto" } } }),
  ).toThrow(/bucket/);
  expect(() =>
    resolveTrendPublishConfig({
      objectStorage: {
        mode: "s3",
        s3: { region: "auto", bucket: "bucket", accessKeyId: "access" },
      },
    }),
  ).toThrow(/必须同时配置/);
  expect(() =>
    resolveTrendPublishConfig({
      objectStorage: { mode: "unsupported" as "local" },
    }),
  ).toThrow(/不支持的对象存储模式/);
});
