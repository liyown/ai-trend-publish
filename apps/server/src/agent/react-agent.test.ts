import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import { MemoryTaskStore, TaskRunner } from "#runtime";
import { AgentToolError, ReactAgent, ReactAgentFinalizationError } from "./react-agent.ts";

test("native ReAct checkpoints model turns, tools and submission for fast resume", async () => {
  let modelCalls = 0;
  let toolCalls = 0;
  let observedResults = 0;
  const model: ChatClient = {
    async complete(input) {
      modelCalls += 1;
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
              { id: "search-1", name: "search_news", arguments: JSON.stringify({ query: "AI" }) },
            ],
            raw: { hiddenReasoning: "must-not-persist" },
          };
    },
  };
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store).forJob("agent-job");
  const run = () =>
    new ReactAgent(model).run({
      system: "使用工具",
      user: "生成内容",
      tools: [
        {
          name: "search_news",
          version: "1",
          description: "搜索新闻",
          inputSchema: { type: "object" },
          async execute(value) {
            toolCalls += 1;
            return { items: [{ title: typeof value.query === "string" ? value.query : "" }] };
          },
          observe() {
            observedResults += 1;
          },
          observation() {
            return { count: 1 };
          },
        },
      ],
      terminal: {
        name: "submit_result",
        description: "提交结果",
        inputSchema: { type: "object" },
        parse(value) {
          if (typeof value.title !== "string") throw new Error("缺少标题");
          return { title: value.title };
        },
      },
      task,
    });

  await expect(run()).resolves.toEqual({ title: "完成" });
  await expect(run()).resolves.toEqual({ title: "完成" });
  expect(modelCalls).toBe(2);
  expect(toolCalls).toBe(1);
  expect(observedResults).toBe(2);
  const cachedTurn = await store.get("agent-job", "agent/turn/1");
  expect(cachedTurn?.status).toBe("succeeded");
  expect(JSON.stringify(cachedTurn)).not.toContain("must-not-persist");
  expect(
    (await store.list("agent-job")).some((task) =>
      task.taskId.startsWith("agent/submission/2/1-submit_result/"),
    ),
  ).toBe(true);
});

test("terminal repair keeps the failed candidate and only submits changed fields", async () => {
  let modelCalls = 0;
  let receivedRepairInstruction = false;
  let fullSubmissionRemovedDuringRepair = false;
  const submittedToolNames: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      modelCalls += 1;
      receivedRepairInstruction ||= input.messages.some(
        (message) =>
          message.role === "tool" &&
          message.content.includes('"candidateRetained":true') &&
          message.content.includes("repair_result"),
      );
      if (modelCalls === 2) {
        fullSubmissionRemovedDuringRepair =
          input.tools?.some((tool) => tool.name === "repair_result") === true &&
          (input.tools ?? []).every((tool) => tool.name !== "submit_result");
      }
      const call =
        modelCalls === 1
          ? {
              id: "submit-1",
              name: "submit_result",
              arguments: JSON.stringify({ title: "错误", body: "应当保留的长正文" }),
            }
          : {
              id: "repair-1",
              name: "repair_result",
              arguments: JSON.stringify({ title: "完成" }),
            };
      submittedToolNames.push(call.name);
      return { content: "", toolCalls: [call] };
    },
  };
  const store = new MemoryTaskStore();

  const result = await new ReactAgent(model).run({
    system: "生成内容",
    user: "保留有效字段",
    tools: [],
    terminal: {
      name: "submit_result",
      description: "提交完整结果",
      inputSchema: { type: "object" },
      repair: {
        name: "repair_result",
        description: "只修补失败字段",
        inputSchema: { type: "object" },
        apply(candidate, patch) {
          return { ...candidate, ...patch };
        },
      },
      parse(value) {
        if (value.title !== "完成") throw new Error("标题无效");
        return { title: value.title, body: value.body };
      },
    },
    task: new TaskRunner(store).forJob("repair-job"),
  });

  expect(result).toEqual({ title: "完成", body: "应当保留的长正文" });
  expect(modelCalls).toBe(2);
  expect(receivedRepairInstruction).toBe(true);
  expect(fullSubmissionRemovedDuringRepair).toBe(true);
  expect(submittedToolNames).toEqual(["submit_result", "repair_result"]);
  expect(
    (await store.list("repair-job")).some((task) =>
      task.taskId.startsWith("agent/repair/2/1-repair_result/"),
    ),
  ).toBe(true);
});

test("reserves the last turn for a forced terminal submission", async () => {
  let modelCalls = 0;
  let lastTools: string[] = [];
  let lastToolChoice: unknown;
  const model: ChatClient = {
    async complete(input) {
      modelCalls += 1;
      if (modelCalls === 1) {
        return {
          content: "继续收集",
          toolCalls: [
            { id: "search-1", name: "search_news", arguments: JSON.stringify({ query: "AI" }) },
          ],
        };
      }
      lastTools = (input.tools ?? []).map((tool) => tool.name);
      lastToolChoice = input.toolChoice;
      expect(input.messages.at(-1)?.content).toContain("最后一个允许轮次");
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-1",
            name: "submit_result",
            arguments: JSON.stringify({ title: "当前最佳结果" }),
          },
        ],
      };
    },
  };

  const result = await new ReactAgent(model).run({
    system: "使用工具",
    user: "生成内容",
    tools: [
      {
        name: "search_news",
        version: "1",
        description: "搜索新闻",
        inputSchema: { type: "object" },
        async execute() {
          return { items: [] };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交结果",
      inputSchema: { type: "object" },
      parse(value) {
        if (typeof value.title !== "string") throw new Error("缺少标题");
        return { title: value.title };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("forced-final-job"),
    budget: { maxTurns: 2 },
  });

  expect(result).toEqual({ title: "当前最佳结果" });
  expect(lastTools).toEqual(["submit_result"]);
  expect(lastToolChoice).toEqual({ name: "submit_result" });
});

test("does not impose a separate tool-call budget", async () => {
  let modelCalls = 0;
  let executedCalls = 0;
  const model: ChatClient = {
    async complete() {
      modelCalls += 1;
      if (modelCalls === 1) {
        return {
          content: "",
          toolCalls: Array.from({ length: 20 }, (_, index) => ({
            id: `search-${index}`,
            name: "search_news",
            arguments: JSON.stringify({ query: String(index) }),
          })),
        };
      }
      return {
        content: "",
        toolCalls: [
          {
            id: "submit-1",
            name: "submit_result",
            arguments: JSON.stringify({ count: executedCalls }),
          },
        ],
      };
    },
  };

  const result = await new ReactAgent(model).run({
    system: "使用工具",
    user: "生成内容",
    tools: [
      {
        name: "search_news",
        version: "1",
        description: "搜索新闻",
        inputSchema: { type: "object" },
        async execute() {
          executedCalls += 1;
          return { ok: true };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交结果",
      inputSchema: { type: "object" },
      parse(value) {
        return { count: Number(value.count) };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("unlimited-tools-job"),
    budget: { maxTurns: 2 },
  });

  expect(result).toEqual({ count: 20 });
  expect(executedCalls).toBe(20);
});

test("reports a finalization failure instead of a budget error after the final turn", async () => {
  const model: ChatClient = {
    async complete() {
      return { content: "没有按协议提交", toolCalls: [] };
    },
  };

  const promise = new ReactAgent(model).run({
    system: "提交结果",
    user: "生成内容",
    tools: [],
    terminal: {
      name: "submit_result",
      description: "提交结果",
      inputSchema: { type: "object" },
      parse(value) {
        return value;
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("finalization-failure-job"),
    budget: { maxTurns: 1 },
  });

  await expect(promise).rejects.toBeInstanceOf(ReactAgentFinalizationError);
  await expect(promise).rejects.not.toThrow(/预算/);
});

test("final turn falls back to auto tool_choice when a provider rejects named tool_choice", async () => {
  const observedChoices: unknown[] = [];
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      observedChoices.push(input.toolChoice);
      if (calls === 1) {
        throw Object.assign(new Error("Unsupported parameter: tool_choice must be auto"), {
          kind: "invalid_request",
          statusCode: 400,
        });
      }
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
  const result = await new ReactAgent(model).run({
    system: "提交结果",
    user: "生成内容",
    tools: [],
    terminal: {
      name: "submit_result",
      description: "提交结果",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: String(value.title) };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("tool-choice-fallback-job"),
    budget: { maxTurns: 1 },
  });

  expect(result).toEqual({ title: "完成" });
  expect(observedChoices).toEqual([{ name: "submit_result" }, "auto"]);
});

test("repeated failing tool calls receive unified error hints and are short-circuited", async () => {
  let modelCalls = 0;
  let toolCalls = 0;
  const toolObservations: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      modelCalls += 1;
      if (modelCalls > 1) {
        for (const message of input.messages) {
          if (message.role === "tool") toolObservations.push(message.content);
        }
      }
      const failureCount = input.messages.filter((message) => message.role === "tool").length;
      return failureCount < 3
        ? {
            content: "",
            toolCalls: [
              {
                id: `bad-${modelCalls}`,
                name: "lookup",
                arguments: JSON.stringify({ query: "same" }),
              },
            ],
          }
        : {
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
  const result = await new ReactAgent(model).run({
    system: "使用工具",
    user: "生成内容",
    tools: [
      {
        name: "lookup",
        version: "1",
        description: "查询资料",
        inputSchema: { type: "object" },
        async execute() {
          toolCalls += 1;
          throw new AgentToolError("没有找到相关资料", {
            hint: "换一个关键词或来源",
          });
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
    task: new TaskRunner(new MemoryTaskStore()).forJob("repeat-failure-job"),
    budget: { maxTurns: 6 },
  });

  expect(result).toEqual({ title: "完成" });
  expect(toolCalls).toBe(2);
  const first = JSON.parse(toolObservations[0]!) as Record<string, unknown>;
  expect(first).toMatchObject({
    ok: false,
    error: "没有找到相关资料",
    hint: "换一个关键词或来源",
  });
  const third = JSON.parse(toolObservations.at(-1)!) as Record<string, unknown>;
  expect(third.repeated).toBe(true);
  expect(String(third.repeatWarning)).toContain("请停止重复该调用");
});

test("soft tool failures classified by failureOf are guarded like thrown failures", async () => {
  let modelCalls = 0;
  let toolCalls = 0;
  const toolObservations: string[] = [];
  const model: ChatClient = {
    async complete(input) {
      modelCalls += 1;
      if (modelCalls > 1) {
        for (const message of input.messages) {
          if (message.role === "tool") toolObservations.push(message.content);
        }
      }
      const failureCount = input.messages.filter((message) => message.role === "tool").length;
      return failureCount < 3
        ? {
            content: "",
            toolCalls: [
              {
                id: `lookup-${modelCalls}`,
                name: "lookup",
                arguments: JSON.stringify({ query: "same" }),
              },
            ],
          }
        : {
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
  const result = await new ReactAgent(model).run({
    system: "使用工具",
    user: "生成内容",
    tools: [
      {
        name: "lookup",
        version: "1",
        description: "查询资料",
        inputSchema: { type: "object" },
        async execute() {
          toolCalls += 1;
          return { results: [{ key: "a", error: "未找到匹配原文", hint: "换个来源" }] };
        },
        failureOf(value) {
          const first = (value as { results?: Array<{ error?: string; hint?: string }> })
            .results?.[0];
          return first?.error
            ? { message: first.error, ...(first.hint ? { hint: first.hint } : {}) }
            : undefined;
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
    task: new TaskRunner(new MemoryTaskStore()).forJob("soft-failure-job"),
    budget: { maxTurns: 6 },
  });

  expect(result).toEqual({ title: "完成" });
  expect(toolCalls).toBe(2);
  const first = JSON.parse(toolObservations[0]!) as Record<string, unknown>;
  expect(first).toMatchObject({ ok: false, error: "未找到匹配原文", hint: "换个来源" });
  const last = JSON.parse(toolObservations.at(-1)!) as Record<string, unknown>;
  expect(last.repeated).toBe(true);
});

test("agent context budgeting follows the configured model context window", async () => {
  const runProbe = async (contextWindowTokens: number | undefined) => {
    let calls = 0;
    let capturedMessages = "";
    const model: ChatClient = {
      ...(contextWindowTokens ? { capabilities: { contextWindowTokens } } : {}),
      async complete(input) {
        calls += 1;
        if (calls === 1) {
          return {
            content: "",
            toolCalls: [
              { id: "tool-a", name: "probe", arguments: JSON.stringify({ tag: "payload-a" }) },
            ],
          };
        }
        if (calls === 2) {
          return {
            content: "",
            toolCalls: [
              { id: "tool-b", name: "probe", arguments: JSON.stringify({ tag: "payload-b" }) },
            ],
          };
        }
        capturedMessages = JSON.stringify(input.messages);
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
    await new ReactAgent(model).run({
      system: "系统提示",
      user: "开始",
      tools: [
        {
          name: "probe",
          version: "1",
          description: "返回长结果",
          inputSchema: { type: "object" },
          async execute(value) {
            return { payload: `${String(value.tag)}-marker-${"x".repeat(30_000)}` };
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
      task: new TaskRunner(new MemoryTaskStore()).forJob(
        `context-${contextWindowTokens ?? "default"}`,
      ),
      budget: { maxTurns: 5 },
    });
    return capturedMessages;
  };

  const smallContextMessages = await runProbe(4096);
  expect(smallContextMessages).toContain("较早的公开 Agent turn 已因上下文长度限制省略");
  expect(smallContextMessages).toContain("已省略的工具调用");
  expect(smallContextMessages).toContain("probe");
  expect(smallContextMessages).toContain("payload-a");
  expect(smallContextMessages).not.toContain("payload-a-marker");
  const defaultContextMessages = await runProbe(undefined);
  expect(defaultContextMessages).not.toContain("较早的公开 Agent turn 已因上下文长度限制省略");
  expect(defaultContextMessages).toContain("payload-a-marker");
});

test("oversized tool observations are truncated into valid JSON with a recovery hint", async () => {
  let toolObservationContent = "";
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [{ id: "big", name: "probe", arguments: JSON.stringify({ query: "x" }) }],
        };
      }
      const observation = input.messages.find((message) => message.role === "tool");
      toolObservationContent = observation?.content ?? "";
      return {
        content: "",
        toolCalls: [
          { id: "submit-1", name: "submit_result", arguments: JSON.stringify({ title: "完成" }) },
        ],
      };
    },
  };
  await new ReactAgent(model).run({
    system: "系统",
    user: "开始",
    tools: [
      {
        name: "probe",
        version: "1",
        description: "返回超长结果",
        inputSchema: { type: "object" },
        async execute() {
          return { payload: `head-marker-${"x".repeat(80_000)}-tail-marker` };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("observation-budget-job"),
    budget: { maxTurns: 3 },
  });

  expect(calls).toBe(2);
  expect(toolObservationContent.length).toBeLessThan(30_000);
  expect(toolObservationContent).toContain("head-marker");
  expect(toolObservationContent).toContain("已截断");
  const parsed = JSON.parse(toolObservationContent) as {
    ok: boolean;
    result: { payload: string };
  };
  expect(parsed.ok).toBe(true);
  expect(parsed.result.payload).toContain("head-marker");
});

test("context budgeting truncates an oversized latest observation instead of overflowing", async () => {
  let secondTurnMessages = "";
  let calls = 0;
  const model: ChatClient = {
    capabilities: { contextWindowTokens: 4096 },
    async complete(input) {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [{ id: "big", name: "probe", arguments: JSON.stringify({ query: "x" }) }],
        };
      }
      secondTurnMessages = JSON.stringify(input.messages);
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
  await new ReactAgent(model).run({
    system: "系统",
    user: "开始",
    tools: [
      {
        name: "probe",
        version: "1",
        description: "返回超长中文",
        inputSchema: { type: "object" },
        async execute() {
          return { text: "中文内容很多".repeat(2_500) };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("oversized-observation-job"),
    budget: { maxTurns: 3 },
  });

  expect(calls).toBe(2);
  expect(secondTurnMessages).toContain("已截断");
  // 2500 * 6 CJK chars would be ~15k tokens; the shrunk payload must fit comfortably.
  expect(secondTurnMessages.length).toBeLessThan(25_000);
});

test("tool observations with many short strings still respect the character budget", async () => {
  let toolObservationContent = "";
  let calls = 0;
  const model: ChatClient = {
    async complete(input) {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [{ id: "many", name: "probe", arguments: "{}" }],
        };
      }
      const observation = input.messages.find((message) => message.role === "tool");
      toolObservationContent = observation?.content ?? "";
      return {
        content: "",
        toolCalls: [
          { id: "submit-1", name: "submit_result", arguments: JSON.stringify({ title: "完成" }) },
        ],
      };
    },
  };
  await new ReactAgent(model).run({
    system: "系统",
    user: "开始",
    tools: [
      {
        name: "probe",
        version: "1",
        description: "返回大量短字符串",
        inputSchema: { type: "object" },
        async execute() {
          return {
            items: Array.from({ length: 2000 }, (_, index) => `item-${index}-${"x".repeat(60)}`),
          };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("observation-many-strings"),
    budget: { maxTurns: 3 },
  });
  expect(calls).toBe(2);
  expect(toolObservationContent.length).toBeLessThanOrEqual(25_000);
  const parsed = JSON.parse(toolObservationContent) as {
    ok: boolean;
    result: { items?: unknown[]; truncated?: boolean; preview?: string };
  };
  expect(parsed.ok).toBe(true);
});

test("huge assistant tool-call arguments are trimmed from the model context", async () => {
  let captured = "";
  let calls = 0;
  const largeQuery = "q".repeat(20_000);
  const model: ChatClient = {
    capabilities: { contextWindowTokens: 4096 },
    async complete(input) {
      calls += 1;
      if (calls === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "big-args",
              name: "probe",
              arguments: JSON.stringify({ query: largeQuery }),
            },
          ],
        };
      }
      captured = JSON.stringify(input.messages);
      return {
        content: "",
        toolCalls: [
          { id: "submit-1", name: "submit_result", arguments: JSON.stringify({ title: "完成" }) },
        ],
      };
    },
  };
  await new ReactAgent(model).run({
    system: "系统",
    user: "开始",
    tools: [
      {
        name: "probe",
        version: "1",
        description: "大参数工具",
        inputSchema: { type: "object" },
        async execute() {
          return { ok: true };
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("assistant-large-args"),
    budget: { maxTurns: 3 },
  });
  expect(captured).toContain("已截断");
  expect(captured.length).toBeLessThan(30_000);
});

test("oversized initial user context is trimmed to the model window", async () => {
  let captured = "";
  const model: ChatClient = {
    capabilities: { contextWindowTokens: 4096 },
    async complete(input) {
      captured = JSON.stringify(input.messages);
      return {
        content: "",
        toolCalls: [
          { id: "submit-1", name: "submit_result", arguments: JSON.stringify({ title: "完成" }) },
        ],
      };
    },
  };
  await new ReactAgent(model).run({
    system: "系统提示",
    user: "u".repeat(20_000),
    tools: [],
    terminal: {
      name: "submit_result",
      description: "提交",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("huge-initial-user"),
    budget: { maxTurns: 2 },
  });
  expect(captured).toContain("已截断");
  expect(captured.length).toBeLessThan(15_000);
});

test("retryable tool failures are not permanently blocked by the duplicate guard", async () => {
  let modelCalls = 0;
  let toolCalls = 0;
  const model: ChatClient = {
    async complete(input) {
      modelCalls += 1;
      const failureCount = input.messages.filter((message) => message.role === "tool").length;
      return failureCount < 3
        ? {
            content: "",
            toolCalls: [
              {
                id: `retry-${modelCalls}`,
                name: "lookup",
                arguments: JSON.stringify({ query: "same" }),
              },
            ],
          }
        : {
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
  await new ReactAgent(model).run({
    system: "使用工具",
    user: "生成内容",
    tools: [
      {
        name: "lookup",
        version: "1",
        description: "查询资料",
        inputSchema: { type: "object" },
        async execute() {
          toolCalls += 1;
          throw new AgentToolError("暂时不可用", { hint: "稍后重试", retryable: true });
        },
      },
    ],
    terminal: {
      name: "submit_result",
      description: "提交",
      inputSchema: { type: "object" },
      parse(value) {
        return { title: typeof value.title === "string" ? value.title : "" };
      },
    },
    task: new TaskRunner(new MemoryTaskStore()).forJob("retryable-guard-job"),
    budget: { maxTurns: 5 },
  });
  expect(toolCalls).toBe(3);
});
