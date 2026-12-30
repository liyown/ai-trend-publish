import { expect, test } from "vitest";
import type { ApplicationRuntime } from "../application/runtime.ts";
import { buildRunDiagnostics } from "./run-diagnostics.ts";

test("run diagnostics redacts URL secrets and token fields in connection settings", async () => {
  const connections = [
    {
      id: "conn-1",
      connectorId: "webhook",
      connectorVersion: 1,
      name: "Webhook",
      enabled: true,
      revision: 1,
      credentialState: { signingSecret: true },
      settings: {
        webhookUrl: "https://discord.com/api/webhooks/123/secret-token-value?wait=true",
        slackUrl: "https://hooks.slack.com/services/T111/B222/slack-secret-value",
        feishuUrl: "https://open.feishu.cn/open-apis/bot/v2/hook/feishu-secret-value",
        signedUrl: "https://api.example.com/hook?access_token=query-secret&mode=live",
        pathUrl: "https://api.example.com/v1/items/abcdef0123456789abcdef0123456789",
        refreshTokens: "refresh-secret-value",
        accessTokens: ["access-secret-value"],
        tokens: 123,
        tokenUsage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
        tokenCount: 7,
        contextWindowTokens: 128000,
      },
    },
  ];
  const runtime = {
    runs: {
      getDetail: async () => ({ run: { id: "run-1" }, sessions: [] }),
      store: { listActivities: async () => [] },
    },
    jobs: { list: async () => [] },
    tasks: { list: async () => [] },
    connectionManager: { list: async () => connections },
  } as unknown as ApplicationRuntime;

  const bundle = await buildRunDiagnostics(runtime, "run-1", {
    now: new Date("2026-07-14T00:00:00.000Z"),
  });

  expect(bundle).not.toBeNull();
  const serialized = JSON.stringify(bundle);
  for (const secret of [
    "secret-token-value",
    "slack-secret-value",
    "feishu-secret-value",
    "query-secret",
    "abcdef0123456789abcdef0123456789",
    "refresh-secret-value",
    "access-secret-value",
  ]) {
    expect(serialized).not.toContain(secret);
  }
  const connection = bundle!.connections[0]!;
  expect(connection.credentialState).toEqual({ signingSecret: true });
  const settings = connection.settings as Record<string, unknown>;
  expect(String(settings.webhookUrl)).toContain("discord.com");
  expect(String(settings.feishuUrl)).toContain("open.feishu.cn");
  expect(String(settings.signedUrl)).toContain("access_token=[REDACTED]");
  expect(String(settings.pathUrl)).toContain("api.example.com");
  expect(settings.refreshTokens).toBe("[REDACTED]");
  expect(settings.accessTokens).toBe("[REDACTED]");
  expect(settings.tokens).toBe(123);
  expect(settings.tokenUsage).toEqual({ inputTokens: 10, outputTokens: 20, totalTokens: 30 });
  expect(settings.tokenCount).toBe(7);
  expect(settings.contextWindowTokens).toBe(128000);
});
