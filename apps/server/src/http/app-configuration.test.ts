import { test } from "vitest";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity } from "#workspace";
import { ChannelId, WorkspaceKind, type Source } from "@trendpublish/contracts";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

const jsonHeaders = { ...auth, "Content-Type": "application/json" };

test("stale channel account PATCH returns 409 without mutating the managed connection", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const app = createHttpApp(deps);
  const created = await app.request("/api/channel-accounts", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectorId: ChannelId.WeixinOfficialAccount,
      settings: { baseUrl: "https://api.weixin.qq.com" },
      credentials: { appId: "app-1", appSecret: "secret-1" },
    }),
  });
  assertEquals(created.status, 201);
  const { channelAccount } = (await created.json()) as {
    channelAccount: {
      id: string;
      revision: number;
      connectionId: string;
      channel: string;
      connectorId: string;
    };
  };
  const before = await runtime.connectionManager.get(channelAccount.connectionId);
  assert(before);
  const patch = (revision: number | undefined, settings: Record<string, string>) =>
    app.request(`/api/channel-accounts/${channelAccount.id}`, {
      method: "PATCH",
      headers: jsonHeaders,
      body: JSON.stringify({
        ...(revision === undefined ? {} : { revision }),
        name: "公众号改名",
        enabled: true,
        channel: channelAccount.channel,
        connectorId: channelAccount.connectorId,
        settings,
        credentials: { appId: "app-2", appSecret: "secret-2" },
      }),
    });

  const stale = await patch(channelAccount.revision + 5, {
    baseUrl: "https://changed.example.com",
  });
  assertEquals(stale.status, 409);
  const missingRevision = await patch(undefined, { baseUrl: "https://changed.example.com" });
  assertEquals(missingRevision.status, 428);

  const after = await runtime.connectionManager.get(channelAccount.connectionId);
  assert(after);
  assertEquals(after.revision, before.revision);
  assertEquals(after.settings["baseUrl"], "https://api.weixin.qq.com");
  assertEquals(after.name, "公众号");
  const resolved = await runtime.connectors.resolveConnection(channelAccount.connectionId);
  assertEquals(resolved.credentials, { appId: "app-1", appSecret: "secret-1" });
});

test("writing style PATCH clears description, samples and channel when omitted or empty", async () => {
  const app = createHttpApp(buildTestDeps());
  const rules = {
    register: "editorial",
    sentenceRhythm: "balanced",
    structure: "narrative",
    emojiDensity: "none",
    lengthTarget: "medium",
    titlePattern: "直击核心变化",
  };
  const created = await app.request("/api/writing-styles", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      name: "工程手记",
      description: "适合技术专栏",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      rules,
      samples: [{ title: "样文", text: "一段参考文本" }],
    }),
  });
  assertEquals(created.status, 201);
  const createdBody = (await created.json()) as {
    writingStyle: { id: string; revision: number };
  };
  assertEquals(createdBody.writingStyle.revision, 1);

  const updated = await app.request(`/api/writing-styles/${createdBody.writingStyle.id}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({
      revision: createdBody.writingStyle.revision,
      name: "工程手记",
      description: "",
      enabled: true,
      rules,
      samples: [],
    }),
  });
  assertEquals(updated.status, 200);
  const updatedBody = (await updated.json()) as {
    writingStyle: {
      description?: string;
      channel?: string;
      samples?: unknown[];
      revision: number;
    };
  };
  assertEquals(updatedBody.writingStyle.description, undefined);
  assertEquals(updatedBody.writingStyle.channel, undefined);
  assertEquals(updatedBody.writingStyle.samples, undefined);
  assertEquals(updatedBody.writingStyle.revision, 2);
});

test("automation PATCH clears explicit empty instructions but preserves omitted fields", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    WorkspaceKind.ContentPlan,
    createWorkspaceEntity({
      id: "plan-automation-clear",
      name: "方案",
      enabled: true,
      identityId: "identity-1",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      connections: { chat: "chat-main" },
      publishing: { destinations: [] },
    }),
  );
  const app = createHttpApp(deps);
  const created = await app.request("/api/automations", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({
      name: "任务",
      enabled: true,
      contentPlanId: "plan-automation-clear",
      instructions: "关注基础设施变化",
      keywords: [],
      trigger: { type: "manual" },
    }),
  });
  assertEquals(created.status, 201);
  const { automation } = (await created.json()) as {
    automation: { id: string; revision: number; instructions?: string };
  };
  assertEquals(automation.instructions, "关注基础设施变化");

  const cleared = await app.request(`/api/automations/${automation.id}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({
      revision: automation.revision,
      name: "任务",
      enabled: true,
      contentPlanId: "plan-automation-clear",
      instructions: "   ",
      keywords: [],
      trigger: { type: "manual" },
    }),
  });
  assertEquals(cleared.status, 200);
  const clearedBody = (await cleared.json()) as {
    automation: { instructions?: string; revision: number };
  };
  assertEquals(clearedBody.automation.instructions, undefined);
  assertEquals(clearedBody.automation.revision, 2);

  // Setting instructions again, then omitting the field on PATCH keeps the stored value.
  const withInstructions = await app.request(`/api/automations/${automation.id}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({
      revision: clearedBody.automation.revision,
      name: "任务",
      enabled: true,
      contentPlanId: "plan-automation-clear",
      instructions: "保留这段说明",
      keywords: [],
      trigger: { type: "manual" },
    }),
  });
  assertEquals(withInstructions.status, 200);
  const withBody = (await withInstructions.json()) as {
    automation: { instructions?: string; revision: number };
  };
  assertEquals(withBody.automation.instructions, "保留这段说明");
  const omitted = await app.request(`/api/automations/${automation.id}`, {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify({
      revision: withBody.automation.revision,
      name: "任务",
      enabled: true,
      contentPlanId: "plan-automation-clear",
      keywords: [],
      trigger: { type: "manual" },
    }),
  });
  assertEquals(omitted.status, 200);
  const omittedBody = (await omitted.json()) as { automation: { instructions?: string } };
  assertEquals(omittedBody.automation.instructions, "保留这段说明");
});

test("deleting a connection referenced by a source config returns 409", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.connectionManager.save({
    id: "conn-referenced",
    connectorId: "openai-compatible",
    name: "被引用连接",
    enabled: true,
    settings: { baseUrl: "https://api.example.com/v1", model: "example" },
    credentials: { apiKey: "secret" },
  });
  const feedSource = createWorkspaceEntity({
    id: "source-feed-ref",
    name: "RSSHub 源",
    enabled: true,
    kind: "feed",
    tags: [],
    priorityWeight: 1,
    config: {
      provider: "rsshub",
      rsshubRoute: "/zhihu/hot",
      rsshubConnectionId: "conn-referenced",
    },
  } satisfies Omit<Source, "revision" | "createdAt" | "updatedAt">);
  const searchSource = createWorkspaceEntity({
    id: "source-search-ref",
    name: "搜索源",
    enabled: true,
    kind: "search",
    tags: [],
    priorityWeight: 1,
    config: { query: "AI", preferredConnectionId: "conn-referenced" },
  } satisfies Omit<Source, "revision" | "createdAt" | "updatedAt">);
  await runtime.workspace.save(WorkspaceKind.Source, feedSource);
  await runtime.workspace.save(WorkspaceKind.Source, searchSource);
  const app = createHttpApp(deps);

  const blocked = await app.request("/api/connections/conn-referenced", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(blocked.status, 409);
  const blockedBody = (await blocked.json()) as { error: string };
  assert(blockedBody.error.includes("数据源"));
  assert(await runtime.connectionManager.get("conn-referenced"));

  const removeFeed = await app.request("/api/sources/source-feed-ref", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(removeFeed.status, 200);
  const stillBlocked = await app.request("/api/connections/conn-referenced", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(stillBlocked.status, 409);

  const removeSearch = await app.request("/api/sources/source-search-ref", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(removeSearch.status, 200);
  const removed = await app.request("/api/connections/conn-referenced", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(removed.status, 200);
  assertEquals(await runtime.connectionManager.get("conn-referenced"), null);
});

test("pair-ticket validates a supplied connectionId instead of silently creating another connection", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const app = createHttpApp(deps);

  const missing = await app.request("/api/connections/browser-extension/pair-ticket", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ connectionId: "missing-connection" }),
  });
  assertEquals(missing.status, 404);

  await runtime.connectionManager.save({
    id: "chat-only",
    connectorId: "openai-compatible",
    name: "模型连接",
    enabled: true,
    settings: { baseUrl: "https://api.example.com/v1", model: "example" },
    credentials: { apiKey: "secret" },
  });
  const wrongCapability = await app.request("/api/connections/browser-extension/pair-ticket", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ connectionId: "chat-only" }),
  });
  assertEquals(wrongCapability.status, 400);
  assertEquals((await runtime.connectionManager.list()).length, 1);

  const browserExtension = await runtime.connectionManager.save({
    id: "ext-node",
    connectorId: "browser-extension",
    name: "扩展节点",
    enabled: true,
    settings: { nodeName: "扩展节点", autoDispatch: true, draftOnly: true },
    credentials: { pairingToken: "tp_ext_existing_token" },
  });
  const reused = await app.request("/api/connections/browser-extension/pair-ticket", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ connectionId: browserExtension.id }),
  });
  assertEquals(reused.status, 201);
  const reusedBody = (await reused.json()) as {
    connectionId: string;
    createdConnection: boolean;
    ticket: string;
  };
  assertEquals(reusedBody.connectionId, "ext-node");
  assertEquals(reusedBody.createdConnection, false);
  assert(reusedBody.ticket.startsWith("tp_pair_"));
  assertEquals((await runtime.connectionManager.list()).length, 2);
});
