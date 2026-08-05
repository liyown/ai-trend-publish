import { expect, test } from "vite-plus/test";
import type { ChatClient } from "@trendpublish/connectors";
import {
  ChatEventType,
  ChatSessionStatus,
  type ChatTurnStreamEvent,
  type JsonObject,
} from "@trendpublish/contracts";
import { RuntimeEventHub } from "@trendpublish/runtime";
import { ChatbotApplication, ChatbotProfileRegistry, type ChatbotProfile } from "./chatbot.ts";
import { MemoryChatStore } from "./chatbot-store.ts";

test("standard ChatBot persists complete messages and resumes without storing raw deltas", async () => {
  const store = new MemoryChatStore();
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([testProfile()]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const streamed: unknown[] = [];
  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-normal", message: "你好" },
    {
      signal: new AbortController().signal,
      emit: (event) => {
        streamed.push(event);
      },
    },
  );

  const events = await store.listEvents(session.id, { limit: 100 });
  expect(events.map((event) => event.type)).toEqual([
    ChatEventType.UserMessage,
    ChatEventType.AssistantMessage,
  ]);
  expect(events[1]?.content).toBe("完整回复");
  expect(JSON.stringify(events)).not.toContain("仅实时分片");
  expect(JSON.stringify(streamed)).toContain("仅实时分片");

  const beforeReplay = events.length;
  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-normal", message: "不会重复" },
    { signal: new AbortController().signal, emit() {} },
  );
  expect((await store.listEvents(session.id, { limit: 100 })).length).toBe(beforeReplay);
});

test("ask_user pauses one turn and accepts structured answers with free text", async () => {
  const store = new MemoryChatStore();
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([testProfile()]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const streamed: ChatTurnStreamEvent[] = [];
  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-question", message: "给我选择" },
    {
      signal: new AbortController().signal,
      emit(event) {
        streamed.push(event);
      },
    },
  );
  const question = (await store.listEvents(session.id, { limit: 100 })).find(
    (event) => event.type === ChatEventType.Question,
  );
  expect(question?.question?.questions).toHaveLength(1);
  expect(streamed.filter((event) => event.type === "tool.arguments_delta")).toEqual([
    {
      type: "tool.arguments_delta",
      turnId: expect.any(String),
      callIndex: 0,
      callId: "ask-1",
      name: "ask_user",
      delta: "{",
      accumulatedArguments: "{",
    },
    {
      type: "tool.arguments_delta",
      turnId: expect.any(String),
      callIndex: 0,
      callId: "ask-1",
      name: "ask_user",
      delta: expect.stringContaining("questions"),
      accumulatedArguments: expect.stringContaining('"questions"'),
    },
  ]);

  await app.executeTurn(
    session.id,
    {
      clientTurnId: "turn-answer",
      message: "同时补充：要克制一些",
      answers: [{ questionId: "density", selectedOptionIds: ["compact"] }],
    },
    { signal: new AbortController().signal, emit() {} },
  );
  const events = await store.listEvents(session.id, { limit: 100 });
  expect(events.some((event) => event.type === ChatEventType.Answer)).toBe(true);
  expect(events.some((event) => event.content?.includes("克制一些"))).toBe(true);
});

test("ask_user returns malformed options to the model for correction", async () => {
  const store = new MemoryChatStore();
  let modelCalls = 0;
  const profile = testProfile();
  profile.resolveModel = async () => ({
    async complete() {
      modelCalls += 1;
      return {
        content: modelCalls === 1 ? "先选择一种风格。" : "请确认修正后的选项。",
        toolCalls: [
          {
            id: `ask-${modelCalls}`,
            name: "ask_user",
            arguments: JSON.stringify({
              questions: [
                {
                  id: "style",
                  prompt: "选择风格",
                  type: "single_select",
                  options: [
                    {
                      id: modelCalls === 1 ? "" : "restrained",
                      label: "克制",
                    },
                  ],
                },
              ],
            }),
          },
        ],
      };
    },
  });
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([profile]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });

  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-correct-question", message: "帮我选择" },
    { signal: new AbortController().signal, emit() {} },
  );

  const timeline = await store.listEvents(session.id, { limit: 100 });
  const question = timeline.find((event) => event.type === ChatEventType.Question);
  expect(modelCalls).toBe(2);
  expect(question?.question?.questions[0]?.options?.[0]?.id).toBe("restrained");
  expect(timeline.some((event) => event.type === ChatEventType.TurnInterrupted)).toBe(false);
});

test("an interrupted Turn resumes with the same client id without duplicating the user message", async () => {
  const store = new MemoryChatStore();
  let calls = 0;
  const profile = testProfile();
  profile.resolveModel = async () => ({
    async complete() {
      calls += 1;
      if (calls === 1) throw new Error("temporary disconnect");
      return { content: "恢复后的完整回复" };
    },
  });
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([profile]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const input = { clientTurnId: "turn-retry", message: "只应保存一次" };

  await app.executeTurn(session.id, input, {
    signal: new AbortController().signal,
    emit() {},
  });
  expect((await store.getTurnByClientId(session.id, input.clientTurnId))?.status).toBe("failed");

  await app.executeTurn(session.id, input, {
    signal: new AbortController().signal,
    emit() {},
  });
  const events = await store.listEvents(session.id, { limit: 100 });
  expect(events.filter((event) => event.type === ChatEventType.UserMessage)).toHaveLength(1);
  expect(events.filter((event) => event.type === ChatEventType.AssistantMessage)).toHaveLength(1);
  expect((await store.getTurnByClientId(session.id, input.clientTurnId))?.status).toBe("completed");
});

test("a session rejects a concurrent Turn without creating an orphan Turn", async () => {
  const store = new MemoryChatStore();
  let release!: () => void;
  let markStarted!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  const profile = testProfile();
  profile.resolveModel = async () => ({
    async complete() {
      markStarted();
      await gate;
      return { content: "第一条回复" };
    },
  });
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([profile]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const first = app.executeTurn(
    session.id,
    { clientTurnId: "turn-first", message: "第一条" },
    { signal: new AbortController().signal, emit() {} },
  );
  await started;

  await expect(
    app.executeTurn(
      session.id,
      { clientTurnId: "turn-second", message: "第二条" },
      { signal: new AbortController().signal, emit() {} },
    ),
  ).rejects.toThrow("已有正在生成的回复");
  expect(await store.getTurnByClientId(session.id, "turn-second")).toBeNull();

  release();
  await first;
  expect((await store.getTurnByClientId(session.id, "turn-first"))?.status).toBe("completed");
});

test("a restarted runtime recovers an expired running Turn and resumes it idempotently", async () => {
  const store = new MemoryChatStore();
  const profile = testProfile();
  const registry = new ChatbotProfileRegistry([profile]);
  const events = new RuntimeEventHub();
  const createdAt = "2026-08-05T00:00:00.000Z";
  const initial = new ChatbotApplication(store, registry, events, () => new Date(createdAt));
  const session = await initial.createSession("test/chat", { method: "test" });
  const turn = await store.createTurn({
    id: "chat-turn-before-restart",
    sessionId: session.id,
    clientTurnId: "turn-before-restart",
    status: "running",
    firstSequence: 1,
    lastSequence: 1,
    createdAt,
    updatedAt: createdAt,
  });
  await store.appendEvent({
    sessionId: session.id,
    turnId: turn.id,
    type: ChatEventType.UserMessage,
    content: "继续这条消息",
    occurredAt: createdAt,
  });
  await store.updateSession({
    ...session,
    status: ChatSessionStatus.Generating,
    activeTurnId: turn.id,
    revision: session.revision + 1,
    updatedAt: createdAt,
  });

  const restarted = new ChatbotApplication(
    store,
    registry,
    events,
    () => new Date("2026-08-05T00:01:00.000Z"),
  );
  const recovered = await restarted.getSession(session.id);
  expect(recovered?.session.status).toBe(ChatSessionStatus.Interrupted);
  expect(recovered?.session.activeTurnId).toBeUndefined();
  expect((await store.getTurn(turn.id))?.status).toBe("interrupted");

  await restarted.executeTurn(
    session.id,
    { clientTurnId: turn.clientTurnId, message: "继续这条消息" },
    { signal: new AbortController().signal, emit() {} },
  );
  const timeline = await store.listEvents(session.id, { limit: 100 });
  expect(timeline.filter((event) => event.type === ChatEventType.UserMessage)).toHaveLength(1);
  expect(timeline.filter((event) => event.type === ChatEventType.AssistantMessage)).toHaveLength(1);
  expect((await store.getTurn(turn.id))?.status).toBe("completed");
});

test("artifacts are immutable drafts and preview confirmation is idempotent", async () => {
  const store = new MemoryChatStore();
  let confirms = 0;
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([testProfile(() => confirms++)]),
    new RuntimeEventHub(),
    () => new Date("2026-08-05T00:00:00.000Z"),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-artifact", message: "生成候选" },
    { signal: new AbortController().signal, emit() {} },
  );
  const [artifact] = await store.listArtifacts(session.id);
  expect(artifact?.payload.prompt).toBe("固定排版要求");
  const previewed = await app.previewArtifact(session.id, artifact!.id, "package-1", "secret");
  const first = await app.confirmArtifact(
    session.id,
    artifact!.id,
    { receipt: previewed.preview!.receipt, name: "模板" },
    "secret",
  );
  const second = await app.confirmArtifact(
    session.id,
    artifact!.id,
    { receipt: previewed.preview!.receipt, name: "模板" },
    "secret",
  );
  expect(first.artifact.confirmation).toEqual(second.artifact.confirmation);
  expect(confirms).toBe(1);
  const confirmedSession = await store.getSession(session.id);
  expect(confirmedSession?.status).toBe(ChatSessionStatus.Completed);
  expect(confirmedSession?.subject).toEqual({ kind: "template", id: "template-1" });

  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-after-confirm", message: "继续优化" },
    { signal: new AbortController().signal, emit() {} },
  );
  expect((await store.getSession(session.id))?.status).toBe(ChatSessionStatus.Active);
});

function testProfile(onConfirm: () => void = () => {}): ChatbotProfile {
  const model: ChatClient = {
    async complete(input, context) {
      const latest = [...input.messages]
        .reverse()
        .find((message) => message.role === "user")?.content;
      if (latest?.includes("给我选择")) {
        const argumentsText = JSON.stringify({
          questions: [
            {
              id: "density",
              prompt: "选择信息密度",
              type: "single_select",
              options: [
                { id: "compact", label: "紧凑" },
                { id: "relaxed", label: "舒展" },
              ],
            },
          ],
        });
        context?.onEvent?.({
          type: "response.tool_delta",
          index: 0,
          id: "ask-1",
          name: "ask_user",
          argumentsDelta: "{",
          accumulatedArguments: "{",
        });
        context?.onEvent?.({
          type: "response.tool_delta",
          index: 0,
          id: "ask-1",
          name: "ask_user",
          argumentsDelta: argumentsText.slice(1),
          accumulatedArguments: argumentsText,
        });
        return {
          content: "先确定信息密度。",
          toolCalls: [
            {
              id: "ask-1",
              name: "ask_user",
              arguments: argumentsText,
            },
          ],
        };
      }
      if (latest?.includes("生成候选")) {
        return {
          content: "这是第一版候选。",
          toolCalls: [
            {
              id: "artifact-1",
              name: "propose_test_artifact",
              arguments: JSON.stringify({ prompt: "固定排版要求" }),
            },
          ],
        };
      }
      context?.onEvent?.({ type: "response.started", model: "test" });
      context?.onEvent?.({
        type: "response.delta",
        delta: "仅实时分片",
        accumulatedCharacters: 6,
      });
      context?.onEvent?.({ type: "response.completed", model: "test", accumulatedCharacters: 4 });
      return { content: "完整回复" };
    },
  };
  return {
    id: "test/chat",
    version: "1",
    name: "测试 ChatBot",
    description: "测试",
    artifactKinds: ["test"],
    initializationSchema: { type: "object" },
    budget: { maxTurns: 8 },
    async validateContext(input) {
      return { title: "测试会话", subject: { kind: "test" }, context: input };
    },
    async readiness() {
      return { ready: true, missingCapabilities: [] };
    },
    async resolveModel() {
      return model;
    },
    systemPrompt() {
      return "正常多轮对话";
    },
    async tools() {
      return [];
    },
    artifactInterrupt: {
      name: "propose_test_artifact",
      description: "提交测试候选",
      inputSchema: { type: "object" },
      parse(value) {
        return {
          kind: "test",
          schemaVersion: "test.v1",
          payload: { prompt: typeof value.prompt === "string" ? value.prompt : "" },
        };
      },
    },
    async preview() {
      return { content: { html: "<p>content</p>" }, coverage: { html: "<p>coverage</p>" } };
    },
    async confirm({ session }) {
      onConfirm();
      return {
        entityId: "template-1",
        entityVersionId: "version-1",
        result: { templateId: "template-1", versionId: "version-1" } as JsonObject,
        session: {
          subject: { kind: "template", id: "template-1" },
          context: { ...session.context, templateId: "template-1" },
        },
      };
    },
  };
}
