import { test } from "vitest";
import { deepStrictEqual, equal, rejects } from "../test-assert.ts";
import { ConnectorError } from "../errors.ts";
import {
  ConnectorExecutor,
  HttpResponse,
  HttpStreamResponse,
  type HttpRequest,
  type HttpTransport,
  type OperationEndEvent,
} from "../http.ts";
import { createConnectorContext } from "../definition.ts";
import { createStandaloneConnectorClients } from "../runtime.ts";
import { geminiConnector } from "./gemini.ts";

test("Gemini chat maps system instructions, generationConfig, overrides, and x-goog-api-key", async () => {
  const transport = new RecordingTransport({
    modelVersion: "gemini-2.5-flash",
    candidates: [
      {
        content: {
          role: "model",
          parts: [{ text: "internal reasoning", thought: true }, { text: '{"ok":true}' }],
        },
        finishReason: "STOP",
      },
    ],
    usageMetadata: {
      promptTokenCount: 12,
      candidatesTokenCount: 5,
      totalTokenCount: 17,
    },
  });

  const clients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-main",
    settings: {},
    credentials: { apiKey: "AIza-test-key" },
    overrides: {
      headers: { "X-Custom-Header": "editorial" },
      body: {
        safetySettings: [{ category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" }],
      },
    },
    transport,
  });

  const output = await clients.chat!.complete({
    messages: [
      { role: "system", content: "You are an editor." },
      { role: "user", content: "Return JSON." },
    ],
    temperature: 0.2,
    topP: 0.9,
    maxTokens: 512,
    responseFormat: "json",
  });

  equal(output.content, '{"ok":true}');
  equal(output.finishReason, "stop");
  equal(output.model, "gemini-2.5-flash");
  deepStrictEqual(output.usage, { inputTokens: 12, outputTokens: 5, totalTokens: 17 });
  equal(transport.requests.length, 1);
  equal(
    transport.requests[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
  );
  equal(transport.requests[0].headers?.["x-goog-api-key"], "AIza-test-key");
  equal(transport.requests[0].headers?.["X-Custom-Header"], "editorial");
  deepStrictEqual(JSON.parse(transport.requests[0].body as string), {
    contents: [{ role: "user", parts: [{ text: "Return JSON." }] }],
    systemInstruction: { parts: [{ text: "You are an editor." }] },
    generationConfig: {
      temperature: 0.2,
      topP: 0.9,
      maxOutputTokens: 512,
      responseMimeType: "application/json",
    },
    safetySettings: [{ category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_NONE" }],
  });
});

test("Gemini chat maps tool definitions, toolChoice, multi-tool responses, and adjacent user turns", async () => {
  const transport = new RecordingTransport({
    candidates: [
      {
        content: {
          role: "model",
          parts: [
            {
              functionCall: {
                name: "submit_article",
                args: { title: "AI Weekly" },
              },
            },
          ],
        },
        finishReason: "STOP",
      },
    ],
  });

  const clients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-tools",
    settings: { apiHost: "https://proxy.example.com/v1beta/", model: "models/gemini-2.5-pro" },
    credentials: { apiKey: "AIza-tools" },
    transport,
  });

  const output = await clients.chat!.complete({
    messages: [
      { role: "system", content: "Research assistant" },
      { role: "user", content: "Research AI news" },
      {
        role: "assistant",
        toolCalls: [
          { id: "call-1", name: "search", arguments: '{"query":"AI"}' },
          { id: "call-2", name: "fetch", arguments: '{"url":"https://example.com"}' },
        ],
      },
      { role: "tool", toolCallId: "call-1", content: '[{"title":"News"}]' },
      { role: "tool", toolCallId: "call-2", content: '{"body":"Full text"}' },
      { role: "user", content: "Submit final article now." },
    ],
    tools: [
      {
        name: "submit_article",
        description: "Submit structured article",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: { title: { type: "string", minLength: 1 } },
        },
      },
    ],
    toolChoice: { name: "submit_article" },
  });

  equal(
    transport.requests[0].url,
    "https://proxy.example.com/v1beta/models/gemini-2.5-pro:generateContent",
  );
  equal(output.finishReason, "tool_calls");
  deepStrictEqual(output.toolCalls, [
    { id: "gemini-call-1", name: "submit_article", arguments: '{"title":"AI Weekly"}' },
  ]);
  deepStrictEqual(JSON.parse(transport.requests[0].body as string), {
    contents: [
      { role: "user", parts: [{ text: "Research AI news" }] },
      {
        role: "model",
        parts: [
          { functionCall: { id: "call-1", name: "search", args: { query: "AI" } } },
          {
            functionCall: {
              id: "call-2",
              name: "fetch",
              args: { url: "https://example.com" },
            },
          },
        ],
      },
      {
        role: "user",
        parts: [
          {
            functionResponse: {
              id: "call-1",
              name: "search",
              response: { result: [{ title: "News" }] },
            },
          },
          {
            functionResponse: {
              id: "call-2",
              name: "fetch",
              response: { body: "Full text" },
            },
          },
          { text: "Submit final article now." },
        ],
      },
    ],
    systemInstruction: { parts: [{ text: "Research assistant" }] },
    tools: [
      {
        functionDeclarations: [
          {
            name: "submit_article",
            description: "Submit structured article",
            parametersJsonSchema: {
              type: "object",
              additionalProperties: false,
              required: ["title"],
              properties: { title: { type: "string", minLength: 1 } },
            },
          },
        ],
      },
    ],
    toolConfig: {
      functionCallingConfig: {
        mode: "ANY",
        allowedFunctionNames: ["submit_article"],
      },
    },
  });
});

test("Gemini chat streaming emits lifecycle events, skips thought parts, and records final usage", async () => {
  const chunks = [
    `data: ${JSON.stringify({
      modelVersion: "gemini-2.5-flash",
      candidates: [
        {
          content: {
            role: "model",
            parts: [{ text: "thinking...", thought: true }, { text: "Hello " }],
          },
        },
      ],
    })}\r\n\r\n`,
    `data: ${JSON.stringify({
      modelVersion: "gemini-2.5-flash",
      candidates: [
        {
          content: {
            role: "model",
            parts: [
              { text: "Gemini" },
              { functionCall: { id: "fc-1", name: "lookup", args: { topic: "ai" } } },
            ],
          },
          finishReason: "STOP",
        },
      ],
      usageMetadata: {
        promptTokenCount: 20,
        candidatesTokenCount: 10,
        totalTokenCount: 30,
      },
    })}\r\n\r\n`,
  ];

  const transport = new StreamingTransport(chunks);
  const events: unknown[] = [];
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-stream",
    settings: { model: "gemini-2.5-flash" },
    credentials: { apiKey: "AIza-stream" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });

  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "Say hello" }] },
    { onEvent: (event) => events.push(event) },
  );

  equal(
    transport.requests[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
  );
  equal(output.content, "Hello Gemini");
  equal(output.finishReason, "tool_calls");
  deepStrictEqual(output.toolCalls, [{ id: "fc-1", name: "lookup", arguments: '{"topic":"ai"}' }]);
  deepStrictEqual(output.usage, { inputTokens: 20, outputTokens: 10, totalTokens: 30 });
  deepStrictEqual(events, [
    { type: "response.started", model: "gemini-2.5-flash" },
    { type: "response.delta", delta: "Hello ", accumulatedCharacters: 6 },
    { type: "response.delta", delta: "Gemini", accumulatedCharacters: 12 },
    {
      type: "response.tool_delta",
      index: 0,
      id: "fc-1",
      name: "lookup",
      argumentsDelta: '{"topic":"ai"}',
      accumulatedArguments: '{"topic":"ai"}',
    },
    {
      type: "response.completed",
      model: "gemini-2.5-flash",
      usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
      finishReason: "tool_calls",
      accumulatedCharacters: 12,
    },
  ]);
  equal(operationEnds.length, 1);
  equal(operationEnds[0].success, true);
});

test("Gemini streaming fails on truncated streams without finishReason or SSE error chunks", async () => {
  const truncatedTransport = new StreamingTransport([
    `data: ${JSON.stringify({
      candidates: [{ content: { role: "model", parts: [{ text: "partial" }] } }],
    })}\n\n`,
  ]);
  const truncatedClients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-truncated",
    settings: {},
    credentials: { apiKey: "AIza-truncated" },
    transport: truncatedTransport,
  });

  await rejects(
    () =>
      truncatedClients.chat!.complete(
        { messages: [{ role: "user", content: "hello" }] },
        { onEvent() {} },
      ),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).kind, "invalid_response");
      return true;
    },
  );

  const errorTransport = new StreamingTransport([
    `data: ${JSON.stringify({
      error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded" },
    })}\n\n`,
  ]);
  const errorClients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-sse-error",
    settings: {},
    credentials: { apiKey: "AIza-err" },
    transport: errorTransport,
  });

  await rejects(
    () =>
      errorClients.chat!.complete(
        { messages: [{ role: "user", content: "hello" }] },
        { onEvent() {} },
      ),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).kind, "provider");
      equal((error as ConnectorError).providerCode, "RESOURCE_EXHAUSTED");
      return true;
    },
  );
});

test("Gemini embedding supports single embedContent and batchEmbedContents", async () => {
  const singleTransport = new RecordingTransport({ embedding: { values: [0.1, 0.2, 0.3] } });
  const singleClients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-embed-single",
    settings: { model: "text-embedding-004" },
    credentials: { apiKey: "AIza-embed" },
    transport: singleTransport,
  });

  const single = await singleClients.embedding!.embed({
    input: "hello world",
    dimensions: 3,
  });
  deepStrictEqual(single.embeddings, [[0.1, 0.2, 0.3]]);
  equal(
    singleTransport.requests[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/text-embedding-004:embedContent",
  );
  deepStrictEqual(JSON.parse(singleTransport.requests[0].body as string), {
    model: "models/text-embedding-004",
    content: { parts: [{ text: "hello world" }] },
    outputDimensionality: 3,
  });

  const batchTransport = new RecordingTransport({
    embeddings: [{ values: [0.1, 0.2] }, { values: [0.3, 0.4] }],
  });
  const batchClients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-embed-batch",
    settings: { model: "gemini-embedding-001" },
    credentials: { apiKey: "AIza-embed" },
    transport: batchTransport,
  });

  const batch = await batchClients.embedding!.embed({
    input: ["first", "second"],
  });
  deepStrictEqual(batch.embeddings, [
    [0.1, 0.2],
    [0.3, 0.4],
  ]);
  equal(
    batchTransport.requests[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:batchEmbedContents",
  );
});

test("Gemini health check queries v1beta models endpoint with x-goog-api-key", async () => {
  const transport = new RecordingTransport({ models: [{ name: "models/gemini-2.5-flash" }] });
  const now = new Date().toISOString();
  const context = createConnectorContext(
    geminiConnector,
    {
      id: "gemini-check",
      connectorId: geminiConnector.id,
      connectorVersion: geminiConnector.version,
      name: "Gemini",
      enabled: true,
      settings: {},
      credentialRef: "standalone:gemini-check",
      credentials: { apiKey: "AIza-check" },
      metadata: {},
      revision: 1,
      createdAt: now,
      updatedAt: now,
    },
    new ConnectorExecutor(geminiConnector.id, "gemini-check", transport),
  );

  const message = await geminiConnector.check(context as never);
  equal(message, "连接成功，Google Gemini 服务可访问");
  equal(transport.requests.length, 1);
  equal(transport.requests[0].method, "GET");
  equal(
    transport.requests[0].url,
    "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
  );
  equal(transport.requests[0].headers?.["x-goog-api-key"], "AIza-check");
});

class RecordingTransport implements HttpTransport {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly response: unknown) {}

  async send(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    return new HttpResponse(
      200,
      new Headers({ "content-type": "application/json" }),
      new TextEncoder().encode(JSON.stringify(this.response)),
    );
  }
}

class StreamingTransport implements HttpTransport {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly chunks: string[]) {}

  send(): Promise<HttpResponse> {
    throw new Error("buffered request was not expected");
  }

  stream(request: HttpRequest): Promise<HttpStreamResponse> {
    this.requests.push(request);
    const chunks = this.chunks;
    let index = 0;
    return Promise.resolve(
      new HttpStreamResponse(
        200,
        new Headers({ "content-type": "text/event-stream" }),
        new ReadableStream({
          pull(controller) {
            const chunk = chunks[index];
            if (chunk !== undefined) {
              index += 1;
              controller.enqueue(new TextEncoder().encode(chunk));
              return;
            }
            controller.close();
          },
        }),
      ),
    );
  }
}
