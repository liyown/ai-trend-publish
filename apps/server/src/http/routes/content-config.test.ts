import { test } from "vitest";
import { ContentStrategyId } from "@trendpublish/contracts";
import { createWorkspaceEntity } from "#workspace";
import { assert, assertEquals } from "#shared/test";
import { createHttpApp } from "../app.ts";
import { auth, buildTestDeps } from "../app-test-support.ts";

async function buildPlanDeps() {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    "identity",
    createWorkspaceEntity({
      id: "identity-content-config",
      name: "技术编辑",
      enabled: true,
      positioning: "解释技术变化",
      audience: "工程师",
      tone: "克制",
      forbiddenTopics: [],
    }),
  );
  return { deps, runtime, app: createHttpApp(deps) };
}

function planBody(connectionId: string) {
  return {
    name: "模型能力方案",
    enabled: true,
    identityId: "identity-content-config",
    knowledgeBaseIds: [],
    sourceIds: [],
    sourceTags: [],
    connections: { chat: connectionId },
    agent: {
      modelConnectionId: connectionId,
      strategyId: ContentStrategyId.DailyBrief,
      toolConnectionIds: [],
    },
    publishing: { destinations: [] },
  };
}

test("content plan rejects a model connection that disables native Tool Calling", async () => {
  const { runtime, app } = await buildPlanDeps();
  await runtime.connectionManager.save({
    id: "chat-without-tools",
    connectorId: "openai-compatible",
    name: "纯对话模型",
    enabled: true,
    settings: {
      baseUrl: "https://api.example.com/v1",
      model: "chat-only",
      nativeToolCalling: false,
    },
    credentials: { apiKey: "test-key" },
  });

  const response = await app.request("/api/content-plans", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(planBody("chat-without-tools")),
  });

  assertEquals(response.status, 400);
  const body = (await response.json()) as { error: string };
  assert(body.error.includes("该模型连接未启用原生 Tool Calling，不能用于内容 Agent"));
});

test("content plan accepts a chat connection with native Tool Calling and buffered streaming", async () => {
  const { runtime, app } = await buildPlanDeps();
  await runtime.connectionManager.save({
    id: "chat-buffered",
    connectorId: "openai-compatible",
    name: "缓冲流式模型",
    enabled: true,
    settings: {
      baseUrl: "https://api.example.com/v1",
      model: "chat-model",
      nativeToolCalling: true,
      streamingMode: "buffered",
      recommendedMaxTurns: 12,
    },
    credentials: { apiKey: "test-key" },
  });

  const response = await app.request("/api/content-plans", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(planBody("chat-buffered")),
  });

  assertEquals(response.status, 201);
});

test("content plan rejects a non-chat connector as the generation model", async () => {
  const { runtime, app } = await buildPlanDeps();
  await runtime.connectionManager.save({
    id: "image-only",
    connectorId: "minimax",
    name: "图片模型",
    enabled: true,
    settings: { model: "image-01" },
    credentials: { apiKey: "test-key" },
  });

  const response = await app.request("/api/content-plans", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(planBody("image-only")),
  });

  assertEquals(response.status, 400);
  const body = (await response.json()) as { error: string };
  assert(body.error.includes("不支持 chat 能力"));
});
