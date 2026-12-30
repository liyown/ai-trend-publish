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
  } as never) as { chat: { capabilities?: { contextWindowTokens?: number } } };
  expect(clients.chat.capabilities).toEqual({ contextWindowTokens: 8192 });
});
