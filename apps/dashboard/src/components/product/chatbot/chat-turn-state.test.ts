import { expect, test } from "vite-plus/test";
import {
  ChatEventType,
  ChatQuestionType,
  ChatTurnErrorCode,
  ChatTurnStatus,
  type ChatEvent,
} from "#platform/api/types.ts";
import {
  chatTurnReducer,
  findPendingQuestions,
  initialChatTurnState,
  splitAssistantContent,
} from "./chat-turn-state.ts";

test("ChatBot reducer settles an artifact tool without stale transient arguments", () => {
  const receiving = chatTurnReducer(initialChatTurnState, {
    type: "event",
    event: {
      type: "tool_call.delta",
      turnId: "turn-1",
      modelCallId: "model-1",
      round: 1,
      callIndex: 0,
      callId: "call-1",
      name: "propose_template",
      delta: "{}",
      accumulatedArguments: "{}",
    },
  });
  const proposed = chatTurnReducer(receiving, {
    type: "event",
    event: {
      type: "persistent.event",
      event: {
        protocolVersion: 2,
        id: "event-1",
        sessionId: "session-1",
        turnId: "turn-1",
        sequence: 1,
        type: ChatEventType.ArtifactProposed,
        artifactId: "artifact-1",
        occurredAt: "2026-08-05T00:00:00.000Z",
      },
    },
  });

  expect(proposed.phase).toBe("artifact_ready");
  expect(proposed.liveToolCalls).toEqual([]);
});

test("ChatBot reducer derives a question outcome from the terminal Turn snapshot", () => {
  const result = chatTurnReducer(initialChatTurnState, {
    type: "event",
    event: {
      type: "turn.snapshot",
      session: {} as never,
      turn: {
        protocolVersion: 2,
        id: "turn-1",
        sessionId: "session-1",
        clientTurnId: "client-1",
        status: ChatTurnStatus.Completed,
        outcome: { kind: "question", questionEventId: "question-1" },
        heartbeatAt: "2026-08-05T00:00:00.000Z",
        startedAt: "2026-08-05T00:00:00.000Z",
        finishedAt: "2026-08-05T00:00:00.000Z",
        createdAt: "2026-08-05T00:00:00.000Z",
        updatedAt: "2026-08-05T00:00:00.000Z",
      },
    },
  });

  expect(result.phase).toBe("awaiting_user");
});

test("a free-form user message resolves the previous structured question", () => {
  const question: ChatEvent = {
    protocolVersion: 2,
    id: "question-1",
    sessionId: "session-1",
    turnId: "turn-1",
    sequence: 1,
    type: ChatEventType.Question,
    question: {
      questions: [
        {
          id: "style",
          prompt: "选择风格",
          type: ChatQuestionType.SingleSelect,
          options: [{ id: "restrained", label: "克制" }],
        },
      ],
    },
    occurredAt: "2026-08-05T00:00:00.000Z",
  };
  const message: ChatEvent = {
    protocolVersion: 2,
    id: "message-1",
    sessionId: "session-1",
    turnId: "turn-2",
    sequence: 2,
    type: ChatEventType.UserMessage,
    content: "先不回答，我想换一个方向",
    occurredAt: "2026-08-05T00:00:01.000Z",
  };

  expect(findPendingQuestions([question])?.eventId).toBe(question.id);
  expect(findPendingQuestions([question, message])).toBeUndefined();
});

test("visible model content separates provider think blocks from the reply", () => {
  expect(splitAssistantContent("<think>正在分析文章</think>这里是结论")).toEqual({
    thinking: "正在分析文章",
    message: "这里是结论",
  });
});

test("ChatBot reducer starts each model call with a clean transient output", () => {
  const first = chatTurnReducer(initialChatTurnState, {
    type: "event",
    event: {
      type: "model.delta",
      turnId: "turn-1",
      modelCallId: "model-1",
      round: 1,
      delta: "上一轮",
      accumulatedCharacters: 3,
    },
  });
  const second = chatTurnReducer(first, {
    type: "event",
    event: {
      type: "model.started",
      turnId: "turn-1",
      modelCallId: "model-2",
      round: 2,
    },
  });

  expect(second.liveText).toBe("");
  expect(second.modelCallId).toBe("model-2");
});

test("ChatBot reducer ignores replayed or stale persistent events", () => {
  const completed = chatTurnReducer(initialChatTurnState, {
    type: "event",
    event: {
      type: "persistent.event",
      event: {
        protocolVersion: 2,
        id: "event-2",
        sessionId: "session-1",
        turnId: "turn-1",
        sequence: 2,
        type: ChatEventType.TurnCompleted,
        turn: { status: ChatTurnStatus.Completed, outcome: { kind: "message" } },
        occurredAt: "2026-08-05T00:00:01.000Z",
      },
    },
  });
  const replayed = chatTurnReducer(completed, {
    type: "event",
    event: {
      type: "persistent.event",
      event: {
        protocolVersion: 2,
        id: "event-1",
        sessionId: "session-1",
        turnId: "turn-1",
        sequence: 1,
        type: ChatEventType.ToolStarted,
        tool: {
          callId: "call-1",
          name: "search",
          label: "搜索",
          category: "action",
        },
        occurredAt: "2026-08-05T00:00:00.000Z",
      },
    },
  });

  expect(replayed).toBe(completed);
  expect(replayed.phase).toBe("completed");
});

test.each([
  ChatTurnErrorCode.ClientCancelled,
  ChatTurnErrorCode.ConnectionInterrupted,
  ChatTurnErrorCode.RuntimeRestarted,
])("ChatBot reducer maps %s to interrupted without message heuristics", (code) => {
  const result = chatTurnReducer(initialChatTurnState, {
    type: "event",
    event: {
      type: "stream.error",
      turnId: "turn-1",
      error: { code, message: "停止", retryable: true },
    },
  });

  expect(result.phase).toBe("interrupted");
});

test("ChatBot reducer maps execution errors to failed", () => {
  const result = chatTurnReducer(initialChatTurnState, {
    type: "event",
    event: {
      type: "stream.error",
      turnId: "turn-1",
      error: {
        code: ChatTurnErrorCode.ExecutionFailed,
        message: "执行失败",
        retryable: true,
      },
    },
  });

  expect(result.phase).toBe("failed");
});
