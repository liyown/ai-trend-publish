import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import {
  CHATBOT_PROTOCOL_VERSION,
  ChatArtifactPreviewStage,
  ChatEventType,
  ChatSessionStatus,
  ChatTurnErrorCode,
  ChatTurnStatus,
  type ChatEvent,
  type ChatTurnStreamEvent,
  type JsonObject,
} from "@trendpublish/contracts";
import { RuntimeEventHub } from "#runtime";
import { ChatbotApplication, ChatbotProfileRegistry, type ChatbotProfile } from "./chatbot.ts";
import { MemoryChatStore, proposedArtifact } from "./chatbot-store.ts";
import { defaultContextReduction, nextSession } from "./turn-protocol.ts";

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
    ChatEventType.TurnStarted,
    ChatEventType.UserMessage,
    ChatEventType.AssistantMessage,
    ChatEventType.TurnCompleted,
  ]);
  expect(events[2]?.content).toBe("完整回复");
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

test("each visible model message is persisted before its following tool activity", async () => {
  const store = new MemoryChatStore();
  const profile = testProfile();
  let calls = 0;
  profile.resolveModel = async () => ({
    async complete() {
      calls += 1;
      return calls === 1
        ? {
            content: "<think>先检查来源</think>我先读取文章。",
            toolCalls: [{ id: "read-1", name: "read_source", arguments: "{}" }],
          }
        : { content: "文章读取完成。" };
    },
  });
  profile.tools = async () => [
    {
      name: "read_source",
      label: "读取文章",
      description: "读取文章",
      inputSchema: { type: "object" },
      async execute() {
        return { ok: true };
      },
    },
  ];
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([profile]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });

  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-ordered", message: "读取文章" },
    { signal: new AbortController().signal, emit() {} },
  );

  const events = await store.listEvents(session.id, { limit: 100 });
  expect(events.map((event) => event.type)).toEqual([
    ChatEventType.TurnStarted,
    ChatEventType.UserMessage,
    ChatEventType.AssistantMessage,
    ChatEventType.ToolStarted,
    ChatEventType.ToolCompleted,
    ChatEventType.AssistantMessage,
    ChatEventType.TurnCompleted,
  ]);
  expect(events.filter((event) => event.type === ChatEventType.AssistantMessage)).toMatchObject([
    { content: "我先读取文章。" },
    { content: "文章读取完成。" },
  ]);
  expect(JSON.stringify(events)).not.toContain("先检查来源");
});

test("ask_user tells every Profile to ask in the current Turn instead of announcing it", async () => {
  const store = new MemoryChatStore();
  const profile = testProfile();
  let description = "";
  profile.resolveModel = async () => ({
    async complete(input) {
      description = input.tools?.find((tool) => tool.name === "ask_user")?.description ?? "";
      return { content: "完整回复" };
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
    { clientTurnId: "turn-ask-description", message: "需要时问我" },
    { signal: new AbortController().signal, emit() {} },
  );

  expect(description).toContain("必须在当前轮实际调用");
  expect(description).toContain("不能只用文字宣布稍后提问");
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
  expect(streamed.filter((event) => event.type === "tool_call.delta")).toEqual([
    {
      type: "tool_call.delta",
      turnId: expect.any(String),
      modelCallId: expect.any(String),
      round: 1,
      callIndex: 0,
      callId: "ask-1",
      name: "ask_user",
      delta: "{",
      accumulatedArguments: "{",
    },
    {
      type: "tool_call.delta",
      turnId: expect.any(String),
      modelCallId: expect.any(String),
      round: 1,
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

test("a free-form message closes the previous structured question", async () => {
  const store = new MemoryChatStore();
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([testProfile()]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-question", message: "给我选择" },
    { signal: new AbortController().signal, emit() {} },
  );
  await app.executeTurn(
    session.id,
    { clientTurnId: "turn-message", message: "先不回答，换个话题" },
    { signal: new AbortController().signal, emit() {} },
  );

  await app.executeTurn(
    session.id,
    {
      clientTurnId: "turn-stale-answer",
      answers: [{ questionId: "density", selectedOptionIds: ["compact"] }],
    },
    { signal: new AbortController().signal, emit() {} },
  );
  const staleTurn = await store.getTurnByClientId(session.id, "turn-stale-answer");
  expect(staleTurn?.status).toBe(ChatTurnStatus.Failed);
  expect(staleTurn?.error?.message).toContain("当前问题已经回答");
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

test("settleTurn cas on turn ownership and preserves a concurrent session write", async () => {
  const store = new MemoryChatStore();
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([testProfile()]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const timestamp = "2026-08-04T12:00:00.000Z";
  const turn = {
    protocolVersion: CHATBOT_PROTOCOL_VERSION,
    id: "chat-turn-h2",
    sessionId: session.id,
    clientTurnId: "client-h2",
    status: ChatTurnStatus.Running,
    heartbeatAt: timestamp,
    startedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  const started = await store.startTurn(
    nextSession(session, { activeTurnId: turn.id }, timestamp),
    turn,
    {
      sessionId: session.id,
      turnId: turn.id,
      type: ChatEventType.TurnStarted,
      turn: { status: ChatTurnStatus.Running },
      occurredAt: timestamp,
    },
  );
  // 并发的候选选择抬高了全局 revision。
  await store.updateSession({
    ...started.session,
    currentArtifactId: "artifact-concurrent",
    revision: started.session.revision + 1,
    updatedAt: timestamp,
  });
  // 结算携带的是并发写入前的旧快照；仍应基于 Turn 归属成功结算并保留并发字段。
  const settled = await store.settleTurn(
    nextSession(started.session, { activeTurnId: undefined }, timestamp),
    { ...turn, status: ChatTurnStatus.Completed, finishedAt: timestamp, updatedAt: timestamp },
    {
      sessionId: session.id,
      turnId: turn.id,
      type: ChatEventType.TurnCompleted,
      turn: { status: ChatTurnStatus.Completed },
      occurredAt: timestamp,
    },
  );
  expect(settled.session.activeTurnId).toBeUndefined();
  expect(settled.session.currentArtifactId).toBe("artifact-concurrent");
});

test("atomic preview append keeps every concurrent receipt and never downgrades confirmed", async () => {
  const store = new MemoryChatStore();
  const artifact = await store.createArtifact(
    proposedArtifact(
      {
        sessionId: "s1",
        kind: "http-template",
        schemaVersion: "http-template.v1",
        checksum: "c1",
        payload: {},
      },
      1,
    ),
  );
  const expiresAt = "2026-08-04T12:30:00.000Z";
  await Promise.all([
    store.appendArtifactPreview(
      "s1",
      artifact.id,
      { contentPackageId: "pkg1", receipt: "r1", expiresAt, result: {} },
      "2026-08-04T12:00:00.000Z",
    ),
    store.appendArtifactPreview(
      "s1",
      artifact.id,
      { contentPackageId: "pkg2", receipt: "r2", expiresAt, result: {} },
      "2026-08-04T12:00:01.000Z",
    ),
  ]);
  const final = await store.getArtifact(artifact.id);
  const receipts = (final?.previews ?? []).map((item) => item.receipt);
  expect(receipts).toContain("r1");
  expect(receipts).toContain("r2");
  expect(final?.status).toBe("previewed");
});

test("preview history is capped to avoid unbounded growth", async () => {
  const store = new MemoryChatStore();
  const artifact = await store.createArtifact(
    proposedArtifact(
      {
        sessionId: "s1",
        kind: "http-template",
        schemaVersion: "http-template.v1",
        checksum: "c1",
        payload: {},
      },
      1,
    ),
  );
  const expiresAt = "2026-08-04T12:30:00.000Z";
  for (let index = 0; index < 60; index += 1) {
    await store.appendArtifactPreview(
      "s1",
      artifact.id,
      { contentPackageId: `pkg${index}`, receipt: `r${index}`, expiresAt, result: {} },
      "2026-08-04T12:00:00.000Z",
    );
  }
  const final = await store.getArtifact(artifact.id);
  expect((final?.previews ?? []).length).toBe(50);
  expect((final?.previews ?? []).at(-1)?.receipt).toBe("r59");
});

test("context reduction accumulates the prior checkpoint instead of overwriting it", () => {
  const prior = {
    summary: "早期对话摘要",
    facts: { answers: [{ questionId: "q0" }] } as JsonObject,
  };
  const events = [
    {
      type: ChatEventType.Answer,
      sequence: 100,
      answers: [{ questionId: "q1", selectedOptionIds: ["a"] }],
    } as unknown as ChatEvent,
  ];
  const reduced = defaultContextReduction(events, [], prior);
  expect(reduced.summary).toContain("早期对话摘要");
  expect((reduced.facts.answers as unknown[]).length).toBe(2);
});

test("ChatStore atomically starts and settles one Turn with contiguous lifecycle sequences", async () => {
  const store = new MemoryChatStore();
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([testProfile()]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const now = "2026-08-05T00:00:00.000Z";
  const turn = {
    protocolVersion: 2 as const,
    id: "turn-atomic-1",
    sessionId: session.id,
    clientTurnId: "client-atomic-1",
    status: ChatTurnStatus.Running,
    heartbeatAt: now,
    startedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const started = await store.startTurn(
    { ...session, activeTurnId: turn.id, revision: session.revision + 1, updatedAt: now },
    turn,
    {
      sessionId: session.id,
      turnId: turn.id,
      type: ChatEventType.TurnStarted,
      turn: { status: ChatTurnStatus.Running },
      occurredAt: now,
    },
  );
  expect(() =>
    store.settleTurn(
      { ...started.session, activeTurnId: undefined, revision: started.session.revision + 1 },
      { ...started.turn, status: ChatTurnStatus.Completed },
      {
        sessionId: session.id,
        turnId: turn.id,
        type: ChatEventType.TurnFailed,
        turn: { status: ChatTurnStatus.Failed },
        occurredAt: now,
      },
    ),
  ).toThrow("结算转换不合法");
  const competing = { ...turn, id: "turn-atomic-2", clientTurnId: "client-atomic-2" };
  expect(() =>
    store.startTurn(
      {
        ...started.session,
        activeTurnId: competing.id,
        revision: started.session.revision + 1,
      },
      competing,
      {
        sessionId: session.id,
        turnId: competing.id,
        type: ChatEventType.TurnStarted,
        turn: { status: ChatTurnStatus.Running },
        occurredAt: now,
      },
    ),
  ).toThrow("已有正在生成的回复");
  const settled = await store.settleTurn(
    {
      ...started.session,
      activeTurnId: undefined,
      revision: started.session.revision + 1,
    },
    {
      ...started.turn,
      status: ChatTurnStatus.Completed,
      outcome: { kind: "message" },
      heartbeatAt: now,
      finishedAt: now,
      updatedAt: now,
    },
    {
      sessionId: session.id,
      turnId: turn.id,
      type: ChatEventType.TurnCompleted,
      turn: { status: ChatTurnStatus.Completed, outcome: { kind: "message" } },
      occurredAt: now,
    },
  );

  expect(settled.session.activeTurnId).toBeUndefined();
  expect((await store.listEvents(session.id)).map((event) => event.sequence)).toEqual([1, 2]);
  expect(await store.getTurnByClientId(session.id, competing.clientTurnId)).toBeNull();
});

test("explicitly stopping a Turn records client_cancelled instead of a connection failure", async () => {
  const store = new MemoryChatStore();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  const profile = testProfile();
  profile.resolveModel = async () => ({
    async complete(_input, context) {
      markStarted();
      return await new Promise<never>((_resolve, reject) => {
        const signal = context?.signal;
        if (!signal) {
          reject(new Error("缺少 AbortSignal"));
          return;
        }
        const interrupt = () => reject(signal.reason);
        if (signal.aborted) interrupt();
        else signal.addEventListener("abort", interrupt, { once: true });
      });
    },
  });
  const app = new ChatbotApplication(
    store,
    new ChatbotProfileRegistry([profile]),
    new RuntimeEventHub(),
  );
  const session = await app.createSession("test/chat", { method: "test" });
  const execution = app.executeTurn(
    session.id,
    { clientTurnId: "turn-stop", message: "停止这条" },
    { signal: new AbortController().signal, emit() {} },
  );
  await started;
  const activeTurnId = (await store.getSession(session.id))?.activeTurnId;

  expect(activeTurnId).toBeTruthy();
  expect(app.stopTurn(session.id, activeTurnId!)).toBe(true);
  await execution;

  const turn = await store.getTurn(activeTurnId!);
  expect(turn?.status).toBe(ChatTurnStatus.Interrupted);
  expect(turn?.error?.code).toBe(ChatTurnErrorCode.ClientCancelled);
  expect((await store.getSession(session.id))?.activeTurnId).toBeUndefined();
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
    protocolVersion: 2,
    sessionId: session.id,
    clientTurnId: "turn-before-restart",
    status: "running",
    heartbeatAt: createdAt,
    startedAt: createdAt,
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
    status: ChatSessionStatus.Active,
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
  expect(recovered?.session.status).toBe(ChatSessionStatus.Active);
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
  const previewProgress: string[] = [];
  const firstPreview = await app.previewArtifact(session.id, artifact!.id, "package-1", "secret", {
    onProgress: (progress) => previewProgress.push(progress.stage),
  });
  expect(previewProgress).toEqual([ChatArtifactPreviewStage.LoadingContent]);
  const previewed = await app.previewArtifact(session.id, artifact!.id, "package-2", "secret");
  expect(previewed.previews).toHaveLength(2);
  const concurrent = await Promise.all([
    app.previewArtifact(session.id, artifact!.id, "package-3", "secret"),
    app.previewArtifact(session.id, artifact!.id, "package-4", "secret"),
  ]);
  expect(Math.max(...concurrent.map((item) => item.previews.length))).toBe(4);
  expect((await store.getArtifact(artifact!.id))?.previews).toHaveLength(4);
  const first = await app.confirmArtifact(
    session.id,
    artifact!.id,
    { receipt: firstPreview.preview!.receipt, name: "模板" },
    "secret",
  );
  const second = await app.confirmArtifact(
    session.id,
    artifact!.id,
    { receipt: firstPreview.preview!.receipt, name: "模板" },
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
  expect((await store.getSession(session.id))?.status).toBe(ChatSessionStatus.Completed);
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
      label: "提交测试候选",
      category: "artifact",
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
    async preview({ onProgress }) {
      onProgress?.({
        stage: ChatArtifactPreviewStage.LoadingContent,
        label: "正在读取测试内容",
      });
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
