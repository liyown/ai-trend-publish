import { expect, test } from "vite-plus/test";
import type { ChatClient } from "@trendpublish/connectors";
import { InteractiveChatAgent } from "./interactive-chat-agent.ts";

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
  let deliveredBeforeParse = 0;

  await new InteractiveChatAgent(model).runTurn({
    messages: [{ role: "user", content: "请选择" }],
    tools: [],
    interrupts: [
      {
        name: "ask_user",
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
      if (event.type !== "model" || event.event.type !== "response.tool_delta") return;
      await new Promise((resolve) => setTimeout(resolve, 5));
      delivered.push(event.event.accumulatedArguments);
    },
  });

  expect(delivered).toEqual(["{", argumentsText]);
  expect(deliveredBeforeParse).toBe(2);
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
  });

  expect(calls).toBe(1);
  expect(result.content).toBe("这是一条完整回复。");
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
