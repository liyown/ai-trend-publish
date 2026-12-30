import { expect, test } from "vitest";
import { redactSensitiveText, redactUrlSecrets } from "./redact.ts";

test("redactSensitiveText redacts URL query values and webhook/path tokens", () => {
  const redacted = redactSensitiveText(
    [
      "callback https://hooks.slack.com/services/T111/B222/slack-secret-value?sign=query-secret&x=1",
      "feishu https://open.feishu.cn/open-apis/bot/v2/hook/feishu-secret-value",
      "discord https://discord.com/api/webhooks/123/discord-secret-value",
      "path https://api.example.com/v1/items/abcdef0123456789abcdef0123456789",
    ].join(" | "),
  );
  expect(redacted).not.toContain("slack-secret-value");
  expect(redacted).not.toContain("query-secret");
  expect(redacted).not.toContain("feishu-secret-value");
  expect(redacted).not.toContain("discord-secret-value");
  expect(redacted).not.toContain("abcdef0123456789abcdef0123456789");
  expect(redacted).toContain("hooks.slack.com");
  expect(redacted).toContain("open.feishu.cn");
  expect(redacted).toContain("discord.com");
  expect(redacted).toContain("api.example.com");
});

test("redactUrlSecrets strips credentials and keeps host info", () => {
  const redacted = redactUrlSecrets(
    "https://user:pass@api.example.com/v1/hook?api_key=secret&mode=live",
  );
  expect(redacted).toBe("https://api.example.com/v1/hook?api_key=[REDACTED]&mode=[REDACTED]");
});
