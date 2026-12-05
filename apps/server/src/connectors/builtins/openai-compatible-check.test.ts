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
