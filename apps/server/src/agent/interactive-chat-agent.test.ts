import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import { InteractiveChatAgent, type InteractiveChatAgentEvent } from "./interactive-chat-agent.ts";

test("interactive agent flushes ordered model events and final tool arguments before interrupt", async () => {
  const argumentsText = JSON.stringify({ questions: [{ id: "style", label: "风格" }] });
  const model: ChatClient = {
    async complete(_input, context) {
      context?.onEvent?.({ type: "response.started", model: "test" });
      context?.onEvent?.({
        type: "response.tool_delta",
        index: 0,
        id: "ask-1",
        name: "ask_user",
        argumentsDelta: "{",
        accumulatedArguments: "{",
      });
      return {
        content: "",
        toolCalls: [{ id: "ask-1", name: "ask_user", arguments: argumentsText }],
      };
    },
  };
  const delivered: string[] = [];
  const lifecycle: string[] = [];
  let deliveredBeforeParse = 0;

  await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "请选择" }],
    tools: [],
    interrupts: [
      {
        name: "ask_user",
        label: "提问",
        category: "interaction",
        description: "提问",
        inputSchema: { type: "object" },
        parse(value) {
          deliveredBeforeParse = delivered.length;
          return value;
        },
      },
    ],
    signal: new AbortController().signal,
    async onEvent(event) {
      if (event.type === "model" && event.event.type === "response.tool_delta") {
        await new Promise((resolve) => setTimeout(resolve, 5));
        delivered.push(event.event.accumulatedArguments);
      } else if (event.type !== "model") {
        lifecycle.push(event.type);
      }
    },
  });

  expect(delivered).toEqual(["{", argumentsText]);
  expect(deliveredBeforeParse).toBe(2);
  expect(lifecycle).toEqual(["tool.started", "tool.completed"]);
});

test("interactive agent records malformed known tool arguments as a failed lifecycle", async () => {
  let calls = 0;
  const events: InteractiveChatAgentEvent[] = [];
  const model: ChatClient = {
    async complete() {
      calls += 1;
      return calls === 1
        ? {
            content: "",
            toolCalls: [{ id: "ask-broken", name: "ask_user", arguments: '{"questions":' }],
          }
        : { content: "参数无法解析，已改为直接回复。", finishReason: "stop" };
    },
  };

  const result = await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "继续" }],
    tools: [],
    interrupts: [
      {
        name: "ask_user",
        label: "向用户提问",
        category: "interaction",
        description: "提问",
        inputSchema: { type: "object" },
        parse(value) {
          return value;
        },
      },
    ],
    signal: new AbortController().signal,
    onEvent(event) {
      events.push(event);
    },
  });

  expect(result.content).toBe("参数无法解析，已改为直接回复。");
  expect(events.filter((event) => event.type !== "model").map((event) => event.type)).toEqual([
    "tool.failed",
    "message.completed",
  ]);
});

test("interactive agent emits visible messages in model and tool chronology", async () => {
  let calls = 0;
  const lifecycle: string[] = [];
  const messages: string[] = [];
  const model: ChatClient = {
    async complete() {
      calls += 1;
      return calls === 1
        ? {
            content: "<think>分析来源</think>我先读取文章。",
            toolCalls: [{ id: "read-1", name: "read_source", arguments: "{}" }],
          }
        : { content: "已经完成分析。" };
    },
  };

  await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "分析文章" }],
    tools: [
      {
        name: "read_source",
        label: "读取文章",
        description: "读取文章",
        inputSchema: { type: "object" },
        async execute() {
          return { ok: true };
        },
      },
    ],
    interrupts: [],
    signal: new AbortController().signal,
    onEvent(event) {
      if (event.type === "model") return;
      lifecycle.push(event.type);
      if (event.type === "message.completed") messages.push(event.content);
    },
  });

  expect(lifecycle).toEqual([
    "message.completed",
    "tool.started",
    "tool.completed",
    "message.completed",
  ]);
  expect(messages).toEqual(["我先读取文章。", "已经完成分析。"]);
});

test("interactive agent records interrupt schema repair with the standard tool lifecycle", async () => {
  let calls = 0;
  const lifecycle: string[] = [];
  const model: ChatClient = {
    async complete() {
      calls += 1;
      return {
        content: "",
        toolCalls: [
          {
            id: `ask-${calls}`,
            name: "ask_user",
            arguments: JSON.stringify({ optionId: calls === 1 ? "" : "compact" }),
          },
        ],
      };
    },
  };

  await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "选择风格" }],
    tools: [],
    interrupts: [
      {
        name: "ask_user",
        label: "向用户提问",
        category: "interaction",
        description: "提问",
        inputSchema: { type: "object" },
        parse(value) {
          if (!value.optionId) throw new Error("选项 ID不能为空");
          return value;
        },
      },
    ],
    signal: new AbortController().signal,
    onEvent(event) {
      if (event.type !== "model") lifecycle.push(event.type);
    },
  });

  expect(lifecycle).toEqual(["tool.started", "tool.failed", "tool.started", "tool.completed"]);
});

test("interactive agent automatically continues a response truncated by length", async () => {
  const inputs: string[][] = [];
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      inputs.push(input.messages.map((message) => message.content ?? ""));
      calls += 1;
      return calls === 1
        ? { content: "这是前半段", finishReason: "length" }
        : { content: "，这是后半段。", finishReason: "stop" };
    },
  };

  const result = await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "完整回答" }],
    tools: [],
    interrupts: [],
    signal: new AbortController().signal,
    maxTurns: 3,
  });

  expect(calls).toBe(2);
  expect(result.content).toBe("这是前半段，这是后半段。");
  expect(inputs[1]?.at(-1)).toContain("输出长度上限而中断");
});

test("interactive agent ends a normally completed conversational response", async () => {
  let calls = 0;
  const lifecycle: string[] = [];
  const model: ChatClient = {
    async complete() {
      calls += 1;
      return { content: "这是一条完整回复。", finishReason: "stop" };
    },
  };

  const result = await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "回答问题" }],
    tools: [],
    interrupts: [],
    signal: new AbortController().signal,
    onEvent(event) {
      if (event.type === "model") lifecycle.push(event.event.type);
    },
  });

  expect(calls).toBe(1);
  expect(result.content).toBe("这是一条完整回复。");
  expect(lifecycle).toEqual(["response.started", "response.completed"]);
});

test("interactive agent returns the best accumulated response when the turn budget is exhausted", async () => {
  let calls = 0;
  const model: ChatClient = {
    async complete() {
      calls += 1;
      return calls === 1
        ? { content: "第一段", finishReason: "length" }
        : { content: "第二段", finishReason: "length" };
    },
  };

  const result = await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "长回答" }],
    tools: [],
    interrupts: [],
    signal: new AbortController().signal,
    maxTurns: 2,
  });

  expect(calls).toBe(2);
  expect(result.content).toBe("第一段第二段");
});

test("interactive agent refuses unadvertised action tools on the final turn", async () => {
  let executed = 0;
  let advertised: string[] = [];
  const events: InteractiveChatAgentEvent[] = [];
  const model: ChatClient = {
    async complete(input) {
      advertised = (input.tools ?? []).map((tool) => tool.name);
      return {
        content: "最后一轮直接回复。",
        toolCalls: [
          {
            id: "write-1",
            name: "write_source",
            arguments: JSON.stringify({ text: "不应执行" }),
          },
        ],
      };
    },
  };

  const result = await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "执行写入" }],
    tools: [
      {
        name: "write_source",
        label: "写入来源",
        description: "写入来源",
        inputSchema: { type: "object" },
        async execute() {
          executed += 1;
          return { ok: true };
        },
      },
    ],
    interrupts: [],
    signal: new AbortController().signal,
    maxTurns: 1,
    onEvent(event) {
      events.push(event);
    },
  });

  expect(advertised).toEqual([]);
  expect(executed).toBe(0);
  const failed = events.find((event) => event.type === "tool.failed");
  expect(failed).toMatchObject({
    type: "tool.failed",
    turn: 1,
    label: "写入来源",
    category: "action",
  });
  if (failed?.type === "tool.failed") expect(failed.error).toContain("write_source");
  const toolMessage = result.messages.find((message) => message.role === "tool");
  expect(toolMessage?.content).toContain("最后一轮只能调用交互");
  expect(result.content).toBe("最后一轮直接回复。");
});

test("interactive agent still allows interrupts on the final turn", async () => {
  let parsed = 0;
  const model: ChatClient = {
    async complete() {
      return {
        content: "",
        toolCalls: [
          {
            id: "ask-1",
            name: "ask_user",
            arguments: JSON.stringify({ question: "继续吗" }),
          },
        ],
      };
    },
  };

  const result = await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "确认" }],
    tools: [],
    interrupts: [
      {
        name: "ask_user",
        label: "提问",
        description: "提问",
        inputSchema: { type: "object" },
        parse(value) {
          parsed += 1;
          return value;
        },
      },
    ],
    signal: new AbortController().signal,
    maxTurns: 1,
  });

  expect(parsed).toBe(1);
  expect(result.outcome?.name).toBe("ask_user");
});
