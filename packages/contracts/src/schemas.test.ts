import { expect, test } from "vitest";
import {
  ingestWebhookSignalItemSchema,
  publishContentSchema,
  saveChannelAccountSchema,
  saveContentPlanSchema,
  saveSourceSchema,
} from "./schemas.ts";

test("sources accept structured RSS, feed, site-monitor, and webhook configurations", () => {
  const rss = saveSourceSchema.safeParse({
    name: "OpenAI Blog",
    enabled: true,
    kind: "rss",
    tags: ["AI"],
    priorityWeight: 1.5,
    config: { url: "https://openai.com/blog/rss.xml" },
    filters: { includeKeywords: ["GPT"], minScore: 10, limit: 15 },
  });
  const feed = saveSourceSchema.safeParse({
    name: "GitHub Trending",
    enabled: true,
    kind: "feed",
    tags: ["开源"],
    config: { provider: "github-trending", githubLanguage: "typescript", githubSince: "daily" },
  });
  const webhook = saveSourceSchema.safeParse({
    name: "浏览器剪藏信号源",
    enabled: true,
    kind: "webhook",
    tags: ["剪藏"],
    config: { description: "来自浏览器扩展" },
  });

  expect(rss.success).toBe(true);
  expect(feed.success).toBe(true);
  expect(webhook.success).toBe(true);
});

test("sources and webhook signals reject non-HTTP URL schemes such as javascript: and file:", () => {
  const jsRss = saveSourceSchema.safeParse({
    name: "Bad RSS",
    enabled: true,
    kind: "rss",
    tags: [],
    config: { url: "javascript:alert(1)" },
  });
  const fileMonitor = saveSourceSchema.safeParse({
    name: "Bad Monitor",
    enabled: true,
    kind: "site-monitor",
    tags: [],
    config: { url: "file:///etc/passwd" },
  });
  const jsWebhook = ingestWebhookSignalItemSchema.safeParse({
    title: "XSS payload",
    url: "javascript:alert(document.cookie)",
  });
  const validWebhook = ingestWebhookSignalItemSchema.safeParse({
    title: "Valid signal",
    url: "https://example.com/post/1",
  });

  expect(jsRss.success).toBe(false);
  expect(fileMonitor.success).toBe(false);
  expect(jsWebhook.success).toBe(false);
  expect(validWebhook.success).toBe(true);
});

test("channel accounts retain publisher connector references", () => {
  const parsed = saveChannelAccountSchema.safeParse({
    name: "公众号",
    enabled: true,
    channel: "weixin-official-account",
    connectorId: "weixin-official-account",
    settings: {},
    publisher: { toolConnectionIds: ["image-1"] },
  });

  expect(parsed.success).toBe(true);
  if (parsed.success) {
    expect(parsed.data.publisher).toEqual({ toolConnectionIds: ["image-1"] });
  }
});

test("manual publication rejects duplicate account and publication type destinations", () => {
  const parsed = publishContentSchema.safeParse({
    packageId: "package-1",
    destinations: [
      { accountId: "account-1", publicationType: "article" },
      { accountId: "account-1", publicationType: "article", options: { author: "重复" } },
    ],
  });

  expect(parsed.success).toBe(false);
});

test("content plans retain only the turn budget from payloads", () => {
  const parsed = saveContentPlanSchema.safeParse({
    name: "每日简报",
    enabled: true,
    identityId: "identity-1",
    sourceIds: [],
    sourceTags: ["AI"],
    emptySignalPolicy: "skip",
    connections: { chat: "model-1" },
    agent: {
      modelConnectionId: "model-1",
      strategyId: "daily-brief",
      toolConnectionIds: [],
      budget: { maxTurns: 12, maxToolCalls: 8, maxContextTokens: 32_000 },
    },
    publishing: { destinations: [] },
  });

  expect(parsed.success).toBe(true);
  if (parsed.success) {
    expect(parsed.data.agent?.budget).toEqual({ maxTurns: 12 });
  }
});
