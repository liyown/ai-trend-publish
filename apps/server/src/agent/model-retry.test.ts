import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import { ReactAgent } from "./react-agent.ts";
import { MemoryTaskStore, TaskRunner } from "#runtime";
import { completeWithRetry } from "./model-retry.ts";

function retryableError(): Error & { retryable: boolean } {
  return Object.assign(new Error("rate limited"), { retryable: true });
}

test("completeWithRetry retries retryable connector failures up to the attempt budget", async () => {
  let calls = 0;
  const model: ChatClient = {
    async complete() {
      calls += 1;
      if (calls < 3) throw retryableError();
      return { content: "ok" };
    },
  };
  const output = await completeWithRetry(model, { messages: [] }, {}, { baseDelayMs: 0 });
  expect(output.content).toBe("ok");
  expect(calls).toBe(3);
});

test("completeWithRetry does not retry non-retryable or partially streamed failures", async () => {
  let calls = 0;
  const failing: ChatClient = {
    async complete() {
      calls += 1;
      throw new Error("bad request");
    },
  };
  await expect(
    completeWithRetry(failing, { messages: [] }, {}, { baseDelayMs: 0 }),
  ).rejects.toThrow("bad request");
  expect(calls).toBe(1);

  let streamedCalls = 0;
  const streaming: ChatClient = {
    async complete(_input, context) {
      streamedCalls += 1;
      context?.onEvent?.({ type: "response.delta", delta: "部分", accumulatedCharacters: 2 });
      throw retryableError();
    },
  };
  await expect(
    completeWithRetry(
      streaming,
      { messages: [] },
      { onEvent: () => undefined },
      { baseDelayMs: 0 },
    ),
  ).rejects.toThrow("rate limited");
  expect(streamedCalls).toBe(1);
});

test("ReactAgent retries a retryable model error within one turn", async () => {
  let calls = 0;
  const model: ChatClient = {
    async complete() {
      calls += 1;
      if (calls === 1) throw retryableError();
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-1",
            name: "submit_result",
            arguments: JSON.stringify({ title: "完成" }),
          },
        ],
      };
    },
  };
  const result = await new ReactAgent(model, { baseDelayMs: 0 }).run({
    system: "提交结果",
    user: "生成内容",
    tools: [],
    terminal: {
      name: "submit_result",
      description: "提交结果",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("retry-model-job"),
  });
  expect(result).toEqual({ title: "完成" });
  expect(calls).toBe(2);
});

test("resumed runs with changed model context reset stale cached turns without task conflicts", async () => {
  const store = new MemoryTaskStore();
  const executed: string[] = [];
  const runWith = (system: string, query: string) =>
    new ReactAgent({
      async complete(input) {
        const observed = input.messages.some((message) => message.role === "tool");
        return observed
          ? {
              content: "",
              toolCalls: [
                {
                  id: "submit-1",
                  name: "submit_result",
                  arguments: JSON.stringify({ title: "完成" }),
                },
              ],
            }
          : {
              content: "",
              toolCalls: [
                {
                  id: "search-1",
                  name: "search_news",
                  arguments: JSON.stringify({ query }),
                },
              ],
            };
      },
    }).run({
      system,
      user: "生成内容",
      tools: [
        {
          name: "search_news",
          version: "1",
          description: "搜索新闻",
          inputSchema: { type: "object" },
          async execute(value) {
            executed.push(typeof value.query === "string" ? value.query : "");
            return { ok: true };
          },
        },
      ],
      terminal: {
        name: "submit_result",
        description: "提交结果",
        inputSchema: { type: "object" },
        parse(value) {
          return { title: typeof value.title === "string" ? value.title : "" };
        },
      },
      task: new TaskRunner(store, { resetStaleCheckpoints: true }).forJob("resume-args-job"),
    });

  await expect(runWith("指令甲", "first")).resolves.toEqual({ title: "完成" });
  await expect(runWith("指令乙", "second")).resolves.toEqual({ title: "完成" });
  expect(executed).toEqual(["first", "second"]);
});

test("resumed agent replays cached model turns and retries only the failed turn", async () => {
  const store = new MemoryTaskStore();
  const executed: string[] = [];
  const spec = () => ({
    system: "使用工具",
    user: "生成内容",
    tools: [
      {
        name: "search_news",
        version: "1",
        description: "搜索新闻",
        inputSchema: { type: "object" },
        async execute(value: { query?: unknown }) {
          executed.push(typeof value.query === "string" ? value.query : "");
          return { ok: true };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交结果",
      inputSchema: { type: "object" },
      parse(value: { title?: unknown }) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(store).forJob("resume-turn-job"),
  });

  let firstRunCalls = 0;
  const firstModel: ChatClient = {
    async complete() {
      firstRunCalls += 1;
      if (firstRunCalls === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "search-1",
              name: "search_news",
              arguments: JSON.stringify({ query: "first" }),
            },
          ],
        };
      }
      throw new Error("模型暂时不可用");
    },
  };
  await expect(new ReactAgent(firstModel).run(spec())).rejects.toThrow("模型暂时不可用");
  expect(executed).toEqual(["first"]);

  let resumedCalls = 0;
  const resumedModel: ChatClient = {
    async complete() {
      resumedCalls += 1;
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-1",
            name: "submit_result",
            arguments: JSON.stringify({ title: "完成" }),
          },
        ],
      };
    },
  };
  await expect(new ReactAgent(resumedModel).run(spec())).resolves.toEqual({
    title: "完成",
  });
  expect(resumedCalls).toBe(1);
  expect(executed).toEqual(["first"]);
});

test("invalid final-turn submission is not cached and resume retries the model", async () => {
  const store = new MemoryTaskStore();
  const runWith = (model: ChatClient) =>
    new ReactAgent(model).run({
      system: "提交结果",
      user: "生成内容",
      tools: [],
      terminal: {
        name: "submit_result",
        description: "提交结果",
        inputSchema: { type: "object" },
        parse(value) {
          if (typeof value.title !== "string") throw new Error("missing title");
          return { title: value.title };
        },
      },
      task: new TaskRunner(store).forJob("final-turn-retry-job"),
      budget: { maxTurns: 1 },
    });
  let firstModelCalls = 0;
  await expect(
    runWith({
      async complete() {
        firstModelCalls += 1;
        return {
          content: "",
          toolCalls: [{ id: "bad-submit", name: "submit_result", arguments: "{}" }],
        };
      },
    }),
  ).rejects.toThrow(/最后一轮/);
  expect(firstModelCalls).toBe(1);

  let resumedModelCalls = 0;
  await expect(
    runWith({
      async complete() {
        resumedModelCalls += 1;
        return {
          content: "",
          toolCalls: [
            {
              id: "good-submit",
              name: "submit_result",
              arguments: JSON.stringify({ title: "完成" }),
            },
          ],
        };
      },
    }),
  ).resolves.toEqual({ title: "完成" });
  expect(resumedModelCalls).toBe(1);
});
