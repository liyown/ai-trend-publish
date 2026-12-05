import { test, afterEach } from "vitest";
import { assertEquals } from "../../test/assert.ts";
import { initializeAppConfig } from "./app-config.ts";

const testEnv = (globalThis as unknown as { process: { env: Record<string, string | undefined> } })
  .process.env;

// 每条用例后清理注入的 env，避免测试间污染
afterEach(() => {
  for (const key of [
    "TRENDPUBLISH_API_KEY",
    "TRENDPUBLISH_PORT",
    "TRENDPUBLISH_SQLITE_PATH",
    "TRENDPUBLISH_ENV",
    "TRENDPUBLISH_WEIXIN_CONTENT_IMAGE_TARGET_KB",
    "TRENDPUBLISH_WEIXIN_COVER_IMAGE_TARGET_KB",
    "TRENDPUBLISH_WEIXIN_IMAGE_QUALITY",
    "OTEL_ENABLED",
  ]) {
    delete testEnv[key];
  }
});

test("initializeAppConfig reads config from process.env", () => {
  testEnv.TRENDPUBLISH_API_KEY = "server-key";
  testEnv.TRENDPUBLISH_PORT = "9000";
  testEnv.TRENDPUBLISH_SQLITE_PATH = "data/test.sqlite3";
  testEnv.TRENDPUBLISH_WEIXIN_CONTENT_IMAGE_TARGET_KB = "700";
  testEnv.TRENDPUBLISH_WEIXIN_COVER_IMAGE_TARGET_KB = "1000";
  testEnv.TRENDPUBLISH_WEIXIN_IMAGE_QUALITY = "90";

  const config = initializeAppConfig({ envFile: false });

  assertEquals(config.server.apiKey, "server-key");
  assertEquals(config.server.port, 9000);
  assertEquals(config.database.sqlitePath, "data/test.sqlite3");
  assertEquals(config.weixinImages, { contentTargetKb: 700, coverTargetKb: 1000, quality: 90 });
});

test("initializeAppConfig uses defaults when env vars are absent", () => {
  const config = initializeAppConfig({ envFile: false });

  assertEquals(config.server.apiKey, "");
  assertEquals(config.server.port, 8000);
  assertEquals(config.database.sqlitePath, "data/trendpublish.sqlite3");
  assertEquals(config.observability.serviceName, "trendpublish");
});
