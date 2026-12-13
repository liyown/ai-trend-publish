import { test } from "vitest";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity } from "#workspace";
import {
  ChannelId,
  ChatEventType,
  ChatSessionStatus,
  WorkspaceKind,
} from "@trendpublish/contracts";
import { RuntimeEventHub } from "#runtime";
import { parseObjectStorageUri } from "#storage";
import { ChatbotApplication, ChatbotProfileRegistry, MemoryChatStore } from "#chatbot";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps, httpChatbotProfile } from "./app-test-support.ts";

test("connections are web-managed and never return credentials", async () => {
  const app = createHttpApp(buildTestDeps());
  const response = await app.request("/api/connections", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      connectorId: "openai-compatible",
      name: "Default model",
      enabled: true,
      settings: { baseUrl: "https://api.example.com/v1", model: "example-chat" },
      credentials: { apiKey: "super-secret" },
      overrides: { body: { temperature: 0.7 } },
    }),
  });
  assertEquals(response.status, 201);
  const body = (await response.json()) as { connection: Record<string, unknown> };
  assertEquals(body.connection.connectorId, "openai-compatible");
  assertEquals("credentials" in body.connection, false);
  assertEquals((body.connection.credentialState as Record<string, boolean>).apiKey, true);
});

test("connections paginate while keeping the safe connector catalog complete", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  for (let index = 0; index < 105; index++) {
    await runtime.connectionManager.save({
      id: `connection-page-${index}`,
      connectorId: "openai-compatible",
      name: `模型连接 ${index}`,
      enabled: true,
      settings: { baseUrl: "https://api.example.com/v1", model: "example-chat" },
      credentials: { apiKey: `secret-${index}` },
    });
  }

  const response = await createHttpApp(deps).request("/api/connections?page=1&pageSize=500", {
    headers: auth,
  });
  const body = (await response.json()) as {
    definitions: Array<{ id: string }>;
    items: Array<Record<string, unknown>>;
    total: number;
    page: number;
    pageSize: number;
  };

  assertEquals(response.status, 200);
  assertEquals(body.items.length, 100);
  assertEquals(body.total, 105);
  assertEquals(body.page, 1);
  assertEquals(body.pageSize, 100);
  assert(body.definitions.some((definition) => definition.id === "openai-compatible"));
  assert(body.items.every((connection) => !("credentials" in connection)));
});

test("connections filter by category and expose category counts excluding channel connectors", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.connectionManager.save({
    id: "conn-model-1",
    connectorId: "openai-compatible",
    name: "模型连接",
    enabled: true,
    settings: { baseUrl: "https://api.example.com/v1", model: "gpt-4o" },
    credentials: { apiKey: "secret-model" },
  });
  await runtime.connectionManager.save({
    id: "conn-notify-1",
    connectorId: "bark",
    name: "Bark 提醒",
    enabled: true,
    settings: {},
    credentials: { url: "https://api.day.app/demo" },
  });
  await runtime.connectionManager.save({
    id: "conn-delivery-1",
    connectorId: "postiz-gateway",
    name: "Postiz 网关",
    enabled: true,
    settings: { baseUrl: "https://api.postiz.com" },
    credentials: { apiKey: "postiz-secret" },
  });

  const app = createHttpApp(deps);
  const deliveryRes = await app.request("/api/connections?category=delivery&page=1&pageSize=20", {
    headers: auth,
  });
  assertEquals(deliveryRes.status, 200);
  const deliveryBody = (await deliveryRes.json()) as {
    definitions: Array<{ id: string; category: string }>;
    countsByCategory: Record<string, number>;
    totalAll: number;
    total: number;
    items: Array<{ id: string; connectorId: string }>;
  };

  assertEquals(deliveryBody.totalAll, 3);
  assertEquals(deliveryBody.total, 1);
  assertEquals(
    deliveryBody.items.map((item) => item.id),
    ["conn-delivery-1"],
  );
  assertEquals(deliveryBody.countsByCategory.model, 1);
  assertEquals(deliveryBody.countsByCategory.notification, 1);
  assertEquals(deliveryBody.countsByCategory.delivery, 1);
  assert(deliveryBody.definitions.some((definition) => definition.id === "postiz-gateway"));
  assert(deliveryBody.definitions.every((definition) => definition.category !== "channel"));
});

test("channel accounts expose paginated public account views", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  for (let index = 0; index < 21; index++) {
    await runtime.workspace.save(
      WorkspaceKind.ChannelAccount,
      createWorkspaceEntity({
        id: `account-page-${index}`,
        name: `公众号 ${index}`,
        enabled: true,
        channel: ChannelId.WeixinOfficialAccount,
        connectionId: `missing-managed-connection-${index}`,
        connectorId: ChannelId.WeixinOfficialAccount,
        settings: {},
        credentialState: { appId: true, appSecret: true },
      }),
    );
  }

  const response = await createHttpApp(deps).request("/api/channel-accounts?page=2&pageSize=20", {
    headers: auth,
  });
  const body = (await response.json()) as {
    items: Array<Record<string, unknown>>;
    total: number;
    page: number;
    pageSize: number;
  };

  assertEquals(response.status, 200);
  assertEquals(body.items.length, 1);
  assertEquals(body.total, 21);
  assertEquals(body.page, 2);
  assertEquals(body.pageSize, 20);
  assertEquals(body.items[0]?.enabled, false);
  assert(body.items.every((account) => !("credentials" in account)));
});

test("channel template assets are verified and frozen in object storage", async () => {
  const deps = buildTestDeps();
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03,
  ]);
  const form = new FormData();
  form.set("file", new File([png], "paper-texture.png", { type: "image/png" }));
  form.set("alt", "浅灰纸张纹理");
  form.set("channel", ChannelId.WeixinOfficialAccount);
  form.set("publicationType", "article");

  const response = await createHttpApp(deps).request("/api/channel-template-assets", {
    method: "POST",
    headers: auth,
    body: form,
  });
  const body = (await response.json()) as {
    asset: {
      id: string;
      uri: string;
      mimeType: string;
      checksum: string;
      alt: string;
    };
  };

  assertEquals(response.status, 201);
  assert(body.asset.id.startsWith("template-asset-"));
  assertEquals(body.asset.mimeType, "image/png");
  assertEquals(body.asset.alt, "浅灰纸张纹理");
  assertEquals(body.asset.checksum.length, 64);
  assertEquals("bytes" in body.asset, false);
  const key = parseObjectStorageUri(body.asset.uri);
  assert(key);
  const stored = await (await deps.getRuntime()).objects.get(key);
  assert(stored);
  assertEquals([...stored.body], [...png]);
  assertEquals(stored.metadata?.source, "channel-template-upload");
});

test("channel template assets reject files whose bytes are not a supported image", async () => {
  const form = new FormData();
  form.set("file", new File(["not an image"], "fake.png", { type: "image/png" }));
  form.set("alt", "伪造图片");
  form.set("channel", ChannelId.WeixinOfficialAccount);
  form.set("publicationType", "article");

  const response = await createHttpApp(buildTestDeps()).request("/api/channel-template-assets", {
    method: "POST",
    headers: auth,
    body: form,
  });
  const body = (await response.json()) as { error: string };

  assertEquals(response.status, 400);
  assert(body.error.includes("PNG、JPEG、GIF 或 WebP"));
});

test("channel accounts paginate within the selected channel", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  for (let index = 0; index < 3; index++) {
    await runtime.workspace.save(
      WorkspaceKind.ChannelAccount,
      createWorkspaceEntity({
        id: `filtered-account-${index}`,
        name: `筛选账号 ${index}`,
        enabled: true,
        channel: index === 2 ? "another-channel" : ChannelId.WeixinOfficialAccount,
        connectionId: `filtered-connection-${index}`,
        connectorId: ChannelId.WeixinOfficialAccount,
        settings: {},
        credentialState: {},
      }),
    );
  }

  const response = await createHttpApp(deps).request(
    `/api/channel-accounts?channel=${ChannelId.WeixinOfficialAccount}&page=1&pageSize=20`,
    { headers: auth },
  );
  const body = (await response.json()) as {
    items: Array<{ channel: string }>;
    total: number;
  };

  assertEquals(response.status, 200);
  assertEquals(body.total, 2);
  assert(body.items.every((account) => account.channel === ChannelId.WeixinOfficialAccount));
});

test("channel account connection tests reuse the managed connection without exposing secrets", async () => {
  const checked: Array<{ id: string; connectorId: string; credentials?: unknown }> = [];
  const deps = buildTestDeps({
    connectionManager: {
      get: async (id: string) =>
        id === "channel-account-test"
          ? { id, connectorId: ChannelId.WeixinOfficialAccount, enabled: true }
          : null,
      check: async (input: { id: string; connectorId: string; credentials?: unknown }) => {
        checked.push(input);
        return {
          success: true,
          message: "连接成功，微信凭证有效",
          latencyMs: 12,
          checkedAt: "2026-08-04T12:00:00.000Z",
        };
      },
    } as never,
  });
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account-test",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "channel-account-test",
      connectorId: ChannelId.WeixinOfficialAccount,
      settings: { baseUrl: "https://api.weixin.qq.com" },
      credentialState: { appId: true, appSecret: true, proxyUrl: false },
    }),
  );

  const response = await createHttpApp(deps).request("/api/channel-accounts/test", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: "account-test",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectorId: ChannelId.WeixinOfficialAccount,
      settings: { baseUrl: "https://api.weixin.qq.com" },
      credentials: {},
    }),
  });
  const body = (await response.json()) as {
    test: { success: boolean; message: string; latencyMs: number };
  };

  assertEquals(response.status, 200);
  assertEquals(body.test.success, true);
  assertEquals(body.test.latencyMs, 12);
  assertEquals(checked[0]?.id, "channel-account-test");
  assertEquals(checked[0]?.credentials, {});
  assertEquals("credentials" in body.test, false);
});

test("channel accounts reference eligible generic connectors as publisher tools", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.connectionManager.save({
    id: "publisher-image",
    connectorId: "minimax",
    name: "微信封面生成",
    enabled: true,
    settings: {},
    credentials: { apiKey: "image-key" },
  });
  await runtime.connectionManager.save({
    id: "publisher-chat",
    connectorId: "openai-compatible",
    name: "不兼容的模型连接",
    enabled: true,
    settings: { baseUrl: "https://api.example.com/v1", model: "test" },
    credentials: { apiKey: "chat-key" },
  });
  const app = createHttpApp(deps);
  const accountBody = {
    name: "公众号",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    connectorId: ChannelId.WeixinOfficialAccount,
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
  };

  const created = await app.request("/api/channel-accounts", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      ...accountBody,
      publisher: { toolConnectionIds: ["publisher-image"] },
    }),
  });
  const createdBody = (await created.json()) as {
    channelAccount: { publisher?: { toolConnectionIds: string[] }; credentialState?: unknown };
  };

  assertEquals(created.status, 201);
  assertEquals(createdBody.channelAccount.publisher?.toolConnectionIds, ["publisher-image"]);
  assert(createdBody.channelAccount.credentialState);

  // WeChat Official Account supports default cover fallback, so omitting image tools succeeds.
  const withoutImageTool = await app.request("/api/channel-accounts", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ ...accountBody, name: "无生图兜底号" }),
  });
  assertEquals(withoutImageTool.status, 201);

  const rejected = await app.request("/api/channel-accounts", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      ...accountBody,
      publisher: { toolConnectionIds: ["publisher-chat"] },
    }),
  });
  assertEquals(rejected.status, 400);
});

test("ChatBot HTTP API supports catalog, paginated history, Turn SSE, preview and confirm", async () => {
  const store = new MemoryChatStore();
  const events = new RuntimeEventHub();
  const chatbots = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([httpChatbotProfile()]),
    events,
    () => new Date("2026-08-05T08:00:00.000Z"),
  );
  const app = createHttpApp(buildTestDeps({ events, chatbots }));
  const chatbotAuth = { ...auth, "X-Chatbot-Protocol": "2" };

  const catalogResponse = await app.request("/api/chatbot-profiles/test%2Fhttp", {
    headers: auth,
  });
  const catalog = (await catalogResponse.json()) as {
    id: string;
    version: string;
    ready: boolean;
  };
  assertEquals(catalogResponse.status, 200);
  assertEquals(catalog.id, "test/http");
  assertEquals(catalog.version, "1");
  assertEquals(catalog.ready, true);

  const createResponse = await app.request("/api/chat-sessions", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      profileId: "test/http",
      context: { subjectId: "template-http", method: "style" },
    }),
  });
  const created = (await createResponse.json()) as { session: { id: string; status: string } };
  assertEquals(createResponse.status, 201);
  assertEquals(created.session.status, ChatSessionStatus.Active);

  const protocolMismatch = await app.request(`/api/chat-sessions/${created.session.id}/timeline`, {
    headers: auth,
  });
  assertEquals(protocolMismatch.status, 426);

  const listResponse = await app.request(
    "/api/chat-sessions?profileId=test%2Fhttp&subjectKind=template&page=1&pageSize=1",
    { headers: auth },
  );
  const listed = (await listResponse.json()) as {
    items: unknown[];
    total: number;
    pageSize: number;
  };
  assertEquals(listResponse.status, 200);
  assertEquals(listed.total, 1);
  assertEquals(listed.items.length, 1);
  assertEquals(listed.pageSize, 1);

  const turnResponse = await app.request(`/api/chat-sessions/${created.session.id}/turns`, {
    method: "POST",
    headers: {
      ...chatbotAuth,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ clientTurnId: "http-turn-1", message: "先正常聊聊" }),
  });
  const turnStream = await turnResponse.text();
  assertEquals(turnResponse.status, 200);
  assert(turnResponse.headers.get("Content-Type")?.startsWith("text/event-stream"));
  assert(turnStream.includes('"type":"model.delta"'));
  assert(turnStream.includes("仅在 SSE 中出现"));
  assert(turnStream.includes('"type":"turn.snapshot"'));

  const timelineResponse = await app.request(
    `/api/chat-sessions/${created.session.id}/timeline?limit=20`,
    { headers: chatbotAuth },
  );
  const timeline = (await timelineResponse.json()) as {
    events: Array<{ type: string; content?: string; sequence: number }>;
  };
  assertEquals(timelineResponse.status, 200);
  assertEquals(
    timeline.events.map((event) => event.type),
    [
      ChatEventType.TurnStarted,
      ChatEventType.UserMessage,
      ChatEventType.AssistantMessage,
      ChatEventType.TurnCompleted,
    ],
  );
  assert(!JSON.stringify(timeline).includes("仅在 SSE 中出现"));

  const eventResponse = await app.request(
    `/api/chat-sessions/${created.session.id}/events?afterSequence=1`,
    { headers: chatbotAuth },
  );
  const eventReader = eventResponse.body!.getReader();
  const replayFrame = new TextDecoder().decode((await eventReader.read()).value);
  await eventReader.cancel();
  assert(replayFrame.includes("event: event"));
  assert(replayFrame.includes("id: 2"));

  const artifactResponse = await app.request(`/api/chat-sessions/${created.session.id}/turns`, {
    method: "POST",
    headers: {
      ...chatbotAuth,
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify({ clientTurnId: "http-turn-2", message: "生成候选" }),
  });
  assert((await artifactResponse.text()).includes('"type":"artifact.snapshot"'));
  const sessionResponse = await app.request(`/api/chat-sessions/${created.session.id}`, {
    headers: auth,
  });
  const detail = (await sessionResponse.json()) as {
    session: { currentArtifactId?: string };
    artifacts: Array<{ id: string }>;
  };
  const artifactId = detail.session.currentArtifactId!;
  assertEquals(detail.artifacts.length, 1);

  const previewResponse = await app.request(
    `/api/chat-sessions/${created.session.id}/artifacts/${artifactId}/preview`,
    {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ contentPackageId: "package-http" }),
    },
  );
  const previewed = (await previewResponse.json()) as {
    artifact: { preview?: { receipt: string }; previews?: Array<{ receipt: string }> };
  };
  assertEquals(previewResponse.status, 200);
  assert(previewed.artifact.preview?.receipt);
  assertEquals(previewed.artifact.previews?.length, 1);

  const streamingPreviewResponse = await app.request(
    `/api/chat-sessions/${created.session.id}/artifacts/${artifactId}/preview`,
    {
      method: "POST",
      headers: {
        ...auth,
        Accept: "text/event-stream",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ contentPackageId: "package-http" }),
    },
  );
  const streamingPreview = await streamingPreviewResponse.text();
  assertEquals(streamingPreviewResponse.status, 200);
  assert(streamingPreview.includes('"type":"progress"'));
  assert(streamingPreview.includes('"stage":"loading_content"'));
  assert(streamingPreview.includes('"type":"completed"'));

  const confirmResponse = await app.request(
    `/api/chat-sessions/${created.session.id}/artifacts/${artifactId}/confirm`,
    {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ receipt: previewed.artifact.preview!.receipt, name: "HTTP 模板" }),
    },
  );
  const confirmed = (await confirmResponse.json()) as {
    artifact: { confirmation?: { entityVersionId: string } };
  };
  assertEquals(confirmResponse.status, 200);
  assertEquals(confirmed.artifact.confirmation?.entityVersionId, "template-version-http");
});

test("writing styles expose built-in presets and support custom CRUD", async () => {
  const app = createHttpApp(buildTestDeps());
  const listBuiltins = await app.request("/api/writing-styles", { headers: auth });
  assertEquals(listBuiltins.status, 200);
  const builtinsBody = (await listBuiltins.json()) as {
    items: Array<{ id: string; builtIn?: boolean }>;
    total: number;
  };
  assert(builtinsBody.total >= 5);
  assert(builtinsBody.items.some((item) => item.id === "preset:weixin-editorial" && item.builtIn));

  const deleteBuiltin = await app.request("/api/writing-styles/preset:weixin-editorial", {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(deleteBuiltin.status, 400);

  const created = await app.request("/api/writing-styles", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "工程手记",
      description: "适合技术专栏",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      rules: {
        register: "editorial",
        sentenceRhythm: "balanced",
        structure: "narrative",
        emojiDensity: "none",
        lengthTarget: "medium",
        titlePattern: "直击问题本质",
      },
    }),
  });
  assertEquals(created.status, 201);
  const createdBody = (await created.json()) as {
    writingStyle: { id: string; revision: number; name: string };
  };
  assertEquals(createdBody.writingStyle.name, "工程手记");

  const updated = await app.request(`/api/writing-styles/${createdBody.writingStyle.id}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({
      revision: createdBody.writingStyle.revision,
      name: "工程手记 v2",
      enabled: true,
      rules: {
        register: "sharp",
        sentenceRhythm: "short",
        structure: "bullet-cards",
        emojiDensity: "light",
        lengthTarget: "short",
        titlePattern: "一句点明收益",
      },
    }),
  });
  assertEquals(updated.status, 200);
  const updatedBody = (await updated.json()) as {
    writingStyle: { name: string; revision: number };
  };
  assertEquals(updatedBody.writingStyle.name, "工程手记 v2");
  assertEquals(updatedBody.writingStyle.revision, 2);

  const deleted = await app.request(`/api/writing-styles/${createdBody.writingStyle.id}`, {
    method: "DELETE",
    headers: auth,
  });
  assertEquals(deleted.status, 200);
});
