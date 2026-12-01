import { expect, test } from "vitest";
import {
  publishContentSchema,
  saveChannelAccountSchema,
  saveContentPlanSchema,
  saveSourceCollectionSchema,
} from "./schemas.ts";

test("source collections accept explicit URL and query seeds", () => {
  const parsed = saveSourceCollectionSchema.safeParse({
    name: "主动研究来源",
    enabled: true,
    sources: [
      {
        kind: "url",
        url: "https://example.com/news",
        enabled: true,
      },
      {
        kind: "query",
        query: "AI agent runtime release",
        enabled: true,
      },
    ],
  });

  expect(parsed.success).toBe(true);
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
    templateId: "daily-brief",
    identityId: "identity-1",
    sourceCollectionIds: [],
    connections: { chat: "model-1" },
    agent: {
      modelConnectionId: "model-1",
      strategyId: "daily-brief",
      toolConnectionIds: [],
      enhancementToolIds: [],
      budget: { maxTurns: 12, maxToolCalls: 8, maxContextTokens: 32_000 },
    },
    publishing: { destinations: [] },
  });

  expect(parsed.success).toBe(true);
  if (parsed.success) {
    expect(parsed.data.agent?.budget).toEqual({ maxTurns: 12 });
  }
});
