import { test } from "vitest";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity } from "#workspace";
import { ChannelId, ContentStrategyId } from "@trendpublish/contracts";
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

test("sources support CRUD, industry packs, OPML import, and scoped webhook ingestion", async () => {
  const app = createHttpApp(buildTestDeps());
  const createdRes = await app.request("/api/sources", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "AI 剪藏通道",
      enabled: true,
      kind: "webhook",
      tags: ["AI", "剪藏"],
      priorityWeight: 2,
      config: { description: "测试推流" },
    }),
  });
  assertEquals(createdRes.status, 201);
  const { source } = (await createdRes.json()) as {
    source: { id: string; kind: string; config: { ingestToken?: string } };
  };
  assertEquals(source.kind, "webhook");
  const token = source.config.ingestToken ?? "";
  assertEquals(token.startsWith("whk_"), true);

  // Scoped webhook push works without master API key
  const ingestRes = await app.request(`/api/webhooks/sources/${source.id}`, {
    method: "POST",
    headers: { "X-Source-Token": token, "Content-Type": "application/json" },
    body: JSON.stringify({
      title: "重大模型发布",
      url: "https://example.com/model-release",
      snippet: "核心指标提升 50%",
    }),
  });
  assertEquals(ingestRes.status, 201);

  const signalsRes = await app.request(`/api/sources/${source.id}/signals`, {
    headers: auth,
  });
  assertEquals(signalsRes.status, 200);
  const signalsBody = (await signalsRes.json()) as { items: Array<{ title: string }> };
  assertEquals(signalsBody.items.length, 1);
  assertEquals(signalsBody.items[0]?.title, "重大模型发布");

  // Industry source pack apply + OPML import
  const packRes = await app.request("/api/sources/packs/apply", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ packId: "cn-tech-express" }),
  });
  assertEquals(packRes.status, 201);
  const packBody = (await packRes.json()) as { created: Array<{ id: string }> };
  assertEquals(packBody.created.length >= 4, true);

  const opmlRes = await app.request("/api/sources/import-opml", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      opml: `<opml version="2.0"><body><outline text="工程"><outline text="Blog A" xmlUrl="https://blog-a.example.com/rss.xml"/></outline></body></opml>`,
      tags: ["导入"],
    }),
  });
  assertEquals(opmlRes.status, 201);
  const opmlBody = (await opmlRes.json()) as { created: Array<{ tags: string[] }> };
  assertEquals(opmlBody.created.length, 1);
  assertEquals(opmlBody.created[0]?.tags, ["导入", "工程"]);

  // Consumed-sources dedup memory listing & revocation endpoints
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.consumedSources.record({
    scopes: [{ kind: "plan", id: "plan-1" }],
    urls: [{ url: "https://example.com/covered-story", title: "已报道头条" }],
    jobId: "job-1",
    packageId: "pkg-1",
  });
  const app2 = createHttpApp(deps);
  const consumedListRes = await app2.request("/api/sources/consumed?q=头条", { headers: auth });
  assertEquals(consumedListRes.status, 200);
  const consumedList = (await consumedListRes.json()) as {
    items: Array<{ id: string; title?: string }>;
  };
  assertEquals(consumedList.items.length, 1);
  const revokeRes = await app2.request(`/api/sources/consumed/${consumedList.items[0]!.id}`, {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(revokeRes.status, 200);
  const afterRevoke = (await (
    await app2.request("/api/sources/consumed", { headers: auth })
  ).json()) as { items: unknown[] };
  assertEquals(afterRevoke.items.length, 0);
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
    identityId: "identity-weixin-plan",
    knowledgeBaseIds: [],
    sourceIds: [],
    sourceTags: [],
    connections: { chat: "chat-plan" },
    agent: {
      modelConnectionId: "chat-plan",
      strategyId: ContentStrategyId.DailyBrief,
      toolConnectionIds: [],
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
      plugins?: unknown;
      agent?: { modelConnectionId: string; strategyId: string };
    };
    plan?: unknown;
  };
  assert(validBody.contentPlan);
  assertEquals(validBody.contentPlan.name, "微信方案");
  assertEquals(validBody.contentPlan.plugins, undefined);
  assertEquals(validBody.contentPlan.agent?.modelConnectionId, "chat-plan");
  assertEquals(validBody.contentPlan.agent?.strategyId, ContentStrategyId.DailyBrief);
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
      agent: { ...base.agent, strategyId: ContentStrategyId.DeepAnalysis },
    }),
  });
  assertEquals(updated.status, 200);
  const updatedBody = (await updated.json()) as {
    contentPlan?: { name: string; revision: number; agent?: { strategyId: string } };
    plan?: unknown;
  };
  assert(updatedBody.contentPlan);
  assertEquals(updatedBody.contentPlan.name, "微信方案 2");
  assertEquals(updatedBody.contentPlan.agent?.strategyId, ContentStrategyId.DeepAnalysis);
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
