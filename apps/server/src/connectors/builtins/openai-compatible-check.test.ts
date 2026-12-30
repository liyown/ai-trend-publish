import { describe, expect, test } from "vitest";
import { openAICompatibleConnector } from "./openai-compatible.ts";

describe("openAICompatibleConnector.check Tool Calling probe", () => {
  test("sends a real minimal chat/completions probe with tools and succeeds when model responds", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};

    const message = await openAICompatibleConnector.check({
      settings: {
        baseUrl: "https://api.deepseek.com/v1",
        model: "deepseek-chat",
      },
      credentials: {
        apiKey: "sk-test-key",
      },
      async execute(_op, req) {
        capturedUrl = req.url;
        capturedBody = JSON.parse(String(req.body ?? "{}")) as Record<string, unknown>;
        return {
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: () => "",
          json: () => ({
            model: "deepseek-chat",
            choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
          }),
        };
      },
    } as never);

    expect(capturedUrl).toBe("https://api.deepseek.com/v1/chat/completions");
    expect(capturedBody["model"]).toBe("deepseek-chat");
    expect(Array.isArray(capturedBody["tools"])).toBe(true);
    expect(message).toContain("Tool Calling");
    expect(message).toContain("deepseek-chat");
  });

  test.each([true, false])(
    "retries a reasoning-only truncated MiniMax-M4 probe once (second probe succeeds: %s)",
    async (succeeds) => {
      const budgets: number[] = [];
      const check = openAICompatibleConnector.check({
        settings: { baseUrl: "https://api.minimax.cn/v1", model: "MiniMax-M4" },
        credentials: { apiKey: "test" },
        async execute(_op, req) {
          budgets.push(JSON.parse(String(req.body)).max_tokens);
          const choice =
            budgets.length === 2 && succeeds
              ? { finish_reason: "stop", message: { content: "OK" } }
              : { finish_reason: "length", message: { content: "", reasoning_content: "partial" } };
          return { json: () => ({ model: "MiniMax-M4", choices: [choice] }) };
        },
      } as never);
      if (succeeds) await expect(check).resolves.toContain("MiniMax-M4");
      else await expect(check).rejects.toThrow(/未返回有效响应/);
      expect(budgets).toEqual([16, 256]);
    },
  );

  test("retries truncated empty probes even when provider omits reasoning_content", async () => {
    const budgets: number[] = [];
    const message = await openAICompatibleConnector.check({
      settings: { baseUrl: "https://openrouter.ai/api/v1", model: "openai/o3-mini" },
      credentials: { apiKey: "test" },
      async execute(_op, req) {
        budgets.push(JSON.parse(String(req.body)).max_tokens);
        const choice =
          budgets.length === 2
            ? { finish_reason: "stop", message: { content: "OK" } }
            : { finish_reason: "length", message: { content: "" } };
        return { json: () => ({ model: "openai/o3-mini", choices: [choice] }) };
      },
    } as never);
    expect(message).toContain("openai/o3-mini");
    expect(budgets).toEqual([16, 256]);
  });

  test.each([
    ["https://api.deepseek.com/v1", "https://api.deepseek.com/v1/chat/completions"],
    ["https://api.deepseek.com/v1/", "https://api.deepseek.com/v1/chat/completions"],
    [
      "https://api.deepseek.com/v1/chat/completions",
      "https://api.deepseek.com/v1/chat/completions",
    ],
    [
      "https://api.deepseek.com/v1/chat/completions/",
      "https://api.deepseek.com/v1/chat/completions",
    ],
    ["https://relay.example.com/v1/embeddings", "https://relay.example.com/v1/chat/completions"],
    [
      "https://open.bigmodel.cn/api/paas/v4",
      "https://open.bigmodel.cn/api/paas/v4/chat/completions",
    ],
    ["http://127.0.0.1:11434/v1/models", "http://127.0.0.1:11434/v1/chat/completions"],
  ])("a pasted endpoint is not doubled: %s", async (baseUrl, expected) => {
    let capturedUrl = "";
    await openAICompatibleConnector.check({
      settings: { baseUrl, model: "m" },
      credentials: { apiKey: "sk-test-key" },
      async execute(_op, req) {
        capturedUrl = req.url;
        return {
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: () => "",
          json: () => ({
            model: "m",
            choices: [{ message: { role: "assistant", content: "OK" } }],
          }),
        };
      },
    } as never);
    expect(capturedUrl).toBe(expected);
  });

  test("returns actionable Chinese guidance when provider rejects tools parameter", async () => {
    await expect(
      openAICompatibleConnector.check({
        settings: {
          baseUrl: "https://relay.example.com/v1",
          model: "legacy-chat",
        },
        credentials: {
          apiKey: "sk-test-key",
        },
        async execute() {
          throw new Error("tools parameter is not supported by this model");
        },
      } as never),
    ).rejects.toThrow(/不支持原生 Tool Calling/);
  });
});

test("persists contextWindowTokens and exposes it as model capabilities", async () => {
  const parsed = openAICompatibleConnector.settingsSchema.parse({
    baseUrl: "http://192.168.1.10:8080/v1",
    model: "local-model",
    contextWindowTokens: "32768",
  }) as { contextWindowTokens?: number };
  expect(parsed.contextWindowTokens).toBe(32768);
  const empty = openAICompatibleConnector.settingsSchema.parse({
    baseUrl: "http://192.168.1.10:8080/v1",
    model: "local-model",
    contextWindowTokens: "",
  }) as { contextWindowTokens?: number };
  expect(empty.contextWindowTokens).toBeUndefined();

  let capturedBody: Record<string, unknown> = {};
  const message = await openAICompatibleConnector.check({
    settings: {
      baseUrl: "http://192.168.1.10:8080/v1",
      model: "local-model",
      contextWindowTokens: 8192,
    },
    credentials: { apiKey: "test" },
    async execute(_op, req) {
      capturedBody = JSON.parse(String(req.body ?? "{}")) as Record<string, unknown>;
      return {
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: () => "",
        json: () => ({
          model: "local-model",
          choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
        }),
      };
    },
  } as never);
  expect(capturedBody.model).toBe("local-model");
  expect(message).toContain("8192 tokens");

  const clients = openAICompatibleConnector.create({
    settings: {
      baseUrl: "http://192.168.1.10:8080/v1",
      model: "local-model",
      contextWindowTokens: 8192,
    },
    credentials: { apiKey: "test" },
  } as never) as {
    chat: {
      capabilities?: {
        contextWindowTokens?: number;
        toolCalling?: boolean;
        streaming?: boolean;
        agentic?: boolean;
      };
    };
  };
  expect(clients.chat.capabilities).toEqual({
    contextWindowTokens: 8192,
    toolCalling: true,
    streaming: true,
    agentic: true,
  });
});

test("settings schema defaults and validates the model capability profile fields", () => {
  const defaults = openAICompatibleConnector.settingsSchema.parse({
    baseUrl: "https://api.example.com/v1",
    model: "chat-model",
  });
  expect(defaults.nativeToolCalling).toBe(true);
  expect(defaults.streamingMode).toBe("auto");
  expect(defaults.recommendedMaxTurns).toBeUndefined();

  const configured = openAICompatibleConnector.settingsSchema.parse({
    baseUrl: "https://api.example.com/v1",
    model: "chat-model",
    nativeToolCalling: false,
    streamingMode: "buffered",
    recommendedMaxTurns: "12",
  });
  expect(configured.nativeToolCalling).toBe(false);
  expect(configured.streamingMode).toBe("buffered");
  expect(configured.recommendedMaxTurns).toBe(12);

  const cleared = openAICompatibleConnector.settingsSchema.parse({
    baseUrl: "https://api.example.com/v1",
    model: "chat-model",
    recommendedMaxTurns: "",
  });
  expect(cleared.recommendedMaxTurns).toBeUndefined();

  expect(() =>
    openAICompatibleConnector.settingsSchema.parse({
      baseUrl: "https://api.example.com/v1",
      model: "chat-model",
      recommendedMaxTurns: 101,
    }),
  ).toThrow();

  const fieldKeys = openAICompatibleConnector.fields.map((field) => field.key);
  expect(fieldKeys).toContain("nativeToolCalling");
  expect(fieldKeys).toContain("streamingMode");
  expect(fieldKeys).toContain("recommendedMaxTurns");
  const streamingField = openAICompatibleConnector.fields.find(
    (field) => field.key === "streamingMode",
  );
  expect(streamingField?.input).toBe("select");
  expect(streamingField?.options?.map((option) => option.value)).toEqual(["auto", "buffered"]);
});

test("check probes without tools when nativeToolCalling is disabled and reports capabilities", async () => {
  let capturedBody: Record<string, unknown> = {};
  const message = await openAICompatibleConnector.check({
    settings: {
      baseUrl: "https://api.example.com/v1",
      model: "chat-only",
      nativeToolCalling: false,
      streamingMode: "buffered",
      recommendedMaxTurns: 8,
      contextWindowTokens: 8192,
    },
    credentials: { apiKey: "sk-test-key" },
    async execute(_op, req) {
      capturedBody = JSON.parse(String(req.body ?? "{}")) as Record<string, unknown>;
      return {
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: () => "",
        json: () => ({
          model: "chat-only",
          choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
        }),
      };
    },
  } as never);

  expect("tools" in capturedBody).toBe(false);
  expect("tool_choice" in capturedBody).toBe(false);
  expect(message).toContain("对话可用但未启用原生 Tool Calling");
  expect(message).toContain("8192 tokens");
  expect(message).toContain("buffered");
  expect(message).toContain("推荐 Agent 最大轮次 8");
});

test("check success message mentions configured context, streaming mode and recommended turns", async () => {
  const message = await openAICompatibleConnector.check({
    settings: {
      baseUrl: "https://api.example.com/v1",
      model: "chat-model",
      streamingMode: "auto",
      recommendedMaxTurns: 16,
      contextWindowTokens: 32000,
    },
    credentials: { apiKey: "sk-test-key" },
    async execute() {
      return {
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: () => "",
        json: () => ({
          model: "chat-model",
          choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }],
        }),
      };
    },
  } as never);

  expect(message).toContain("Tool Calling");
  expect(message).toContain("32000 tokens");
  expect(message).toContain("auto");
  expect(message).toContain("推荐 Agent 最大轮次 16");
});

test("chat client exposes toolCalling/streaming/agentic profile for buffered tool-less models", () => {
  const clients = openAICompatibleConnector.create({
    settings: {
      baseUrl: "https://api.example.com/v1",
      model: "m",
      nativeToolCalling: false,
      streamingMode: "buffered",
      recommendedMaxTurns: 6,
    },
    credentials: { apiKey: "test" },
  } as never) as { chat: { capabilities?: Record<string, unknown> } };
  expect(clients.chat.capabilities).toEqual({
    toolCalling: false,
    streaming: false,
    agentic: false,
    recommendedMaxTurns: 6,
  });
});

test("buffered streaming mode completes without SSE and emits started/completed events", async () => {
  let executeCalls = 0;
  let streamCalls = 0;
  let capturedBody: Record<string, unknown> = {};
  const clients = openAICompatibleConnector.create({
    settings: {
      baseUrl: "https://api.example.com/v1",
      model: "buffered-model",
      streamingMode: "buffered",
    },
    credentials: { apiKey: "test" },
    async execute(_op: unknown, request: { body?: string }) {
      executeCalls += 1;
      capturedBody = JSON.parse(request.body ?? "{}") as Record<string, unknown>;
      return {
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: () => ({
          model: "buffered-model",
          choices: [{ message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }),
      };
    },
    async executeStream() {
      streamCalls += 1;
      throw new Error("streaming should not be used");
    },
  } as never) as {
    chat: {
      complete(
        input: { messages: Array<{ role: string; content: string }> },
        context: { onEvent(event: Record<string, unknown>): void },
      ): Promise<{ content: string }>;
    };
  };

  const events: Array<{
    type: string;
    accumulatedCharacters?: number;
    usage?: unknown;
    finishReason?: unknown;
  }> = [];
  const output = await clients.chat.complete(
    { messages: [{ role: "user", content: "hi" }] },
    { onEvent: (event) => events.push(event) },
  );

  expect(output.content).toBe("hello");
  expect(executeCalls).toBe(1);
  expect(streamCalls).toBe(0);
  expect(capturedBody.stream).toBeUndefined();
  expect(events.map((event) => event.type)).toEqual(["response.started", "response.completed"]);
  expect(events[1]?.accumulatedCharacters).toBe(5);
  expect(events[1]?.finishReason).toBe("stop");
  expect(events[1]?.usage).toEqual({ inputTokens: 4, outputTokens: 2, totalTokens: 6 });
});
