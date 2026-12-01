import { test } from "vitest";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity } from "#workspace";
import { ChannelId, ContentPlanTemplateId } from "@trendpublish/contracts";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

test("content identities use optimistic revisions", async () => {
  const app = createHttpApp(buildTestDeps());
  const createResponse = await app.request("/api/identities", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "技术编辑",
      enabled: true,
      positioning: "解释技术趋势",
      audience: "软件工程师",
      tone: "清晰克制",
      forbiddenTopics: [],
    }),
  });
  assertEquals(createResponse.status, 201);
  const created = (await createResponse.json()) as { identity: { id: string } };

  const staleResponse = await app.request(`/api/identities/${created.identity.id}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: 99,
      name: "技术编辑",
      enabled: true,
      positioning: "解释技术趋势",
      audience: "软件工程师",
      tone: "清晰克制",
      forbiddenTopics: [],
    }),
  });
  assertEquals(staleResponse.status, 409);
});

test("source collections store URL and query inputs without connector routing", async () => {
  const app = createHttpApp(buildTestDeps());
  const accepted = await app.request("/api/source-collections", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Search and fetch sources",
      enabled: true,
      sources: [
        {
          kind: "query",
          query: "AI release",
          enabled: true,
        },
        {
          kind: "url",
          url: "https://example.com",
          enabled: true,
        },
      ],
    }),
  });
  assertEquals(accepted.status, 201);
  const body = (await accepted.json()) as {
    sourceCollection: { sources: Array<{ kind: string }> };
  };
  assertEquals(
    body.sourceCollection.sources.map((source) => source.kind),
    ["query", "url"],
  );
});

test("Weixin content plans preserve channel-owned publication configuration", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    "identity",
    createWorkspaceEntity({
      id: "identity-weixin-plan",
      name: "编辑",
      enabled: true,
      positioning: "解释技术变化",
      audience: "工程师",
      tone: "克制",
      forbiddenTopics: [],
    }),
  );
  await runtime.workspace.save(
    "channel-account",
    createWorkspaceEntity({
      id: "account-weixin-plan",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "weixin-main",
      settings: {},
    }),
  );
  await runtime.connectionManager.save({
    id: "chat-plan",
    connectorId: "openai-compatible",
    name: "Chat",
    enabled: true,
    settings: { baseUrl: "https://api.example.com/v1", model: "test" },
    credentials: { apiKey: "test-key" },
  });
  const app = createHttpApp(deps);
  const base = {
    name: "微信方案",
    enabled: true,
    templateId: ContentPlanTemplateId.DailyBrief,
    identityId: "identity-weixin-plan",
    knowledgeBaseIds: [],
    sourceCollectionIds: [],
    connections: { chat: "chat-plan" },
    agent: {
      modelConnectionId: "chat-plan",
      strategyId: ContentPlanTemplateId.DailyBrief,
      toolConnectionIds: [],
      enhancementToolIds: ["remove-ai-tone"],
      budget: { maxTurns: 20 },
    },
    publishing: {
      destinations: [{ accountId: "account-weixin-plan", publicationType: "article" }],
    },
  };
  const save = (body: unknown) =>
    app.request("/api/content-plans", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  const valid = await save({ ...base, plugins: [{ pluginId: "legacy", enabled: false }] });
  assertEquals(valid.status, 201);
  const validBody = (await valid.json()) as {
    contentPlan?: {
      id: string;
      name: string;
      revision: number;
      templateId: string;
      plugins?: unknown;
      agent?: { modelConnectionId: string; enhancementToolIds: string[] };
    };
    plan?: unknown;
  };
  assert(validBody.contentPlan);
  assertEquals(validBody.contentPlan.name, "微信方案");
  assertEquals(validBody.contentPlan.templateId, ContentPlanTemplateId.DailyBrief);
  assertEquals(validBody.contentPlan.plugins, undefined);
  assertEquals(validBody.contentPlan.agent?.modelConnectionId, "chat-plan");
  assertEquals(validBody.contentPlan.agent?.enhancementToolIds, ["remove-ai-tone"]);
  assertEquals(validBody.plan, undefined);

  const deletingAgentModel = await app.request("/api/connections/chat-plan", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(deletingAgentModel.status, 409);

  const updated = await app.request(`/api/content-plans/${validBody.contentPlan.id}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      ...base,
      name: "微信方案 2",
      revision: validBody.contentPlan.revision,
      templateId: ContentPlanTemplateId.DeepAnalysis,
      agent: { ...base.agent, strategyId: ContentPlanTemplateId.DeepAnalysis },
    }),
  });
  assertEquals(updated.status, 200);
  const updatedBody = (await updated.json()) as {
    contentPlan?: { name: string; revision: number; templateId: string };
    plan?: unknown;
  };
  assert(updatedBody.contentPlan);
  assertEquals(updatedBody.contentPlan.name, "微信方案 2");
  assertEquals(updatedBody.contentPlan.templateId, ContentPlanTemplateId.DeepAnalysis);
  assertEquals(updatedBody.contentPlan.revision, validBody.contentPlan.revision + 1);
  assertEquals(updatedBody.plan, undefined);
});

test("unknown routes return the current REST error envelope", async () => {
  const response = await createHttpApp(buildTestDeps()).request("/unknown", {
    headers: auth,
  });
  assertEquals(response.status, 404);
  const body = (await response.json()) as { error: string };
  assertEquals(body.error, "无效的 API 路径");
});

test("request ids are returned for correlation", async () => {
  const response = await createHttpApp(buildTestDeps()).request("/api/health", {
    headers: { ...auth, "X-Request-Id": "trace-xyz" },
  });
  assertEquals(response.headers.get("X-Request-Id"), "trace-xyz");
});
