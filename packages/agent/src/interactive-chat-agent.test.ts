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
