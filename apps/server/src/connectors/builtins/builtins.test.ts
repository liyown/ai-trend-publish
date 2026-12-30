import { deepStrictEqual, equal, rejects, throws } from "../test-assert.ts";
import { test } from "vitest";
import { ConnectorError, ConnectorOutcome } from "../errors.ts";
import {
  HttpResponse,
  HttpStreamResponse,
  httpStatusError,
  type HttpRequest,
  type HttpTransport,
  type OperationEndEvent,
} from "../http.ts";
import { createStandaloneConnectorClients } from "../runtime.ts";
import {
  builtInConnectors,
  createBuiltInConnectorRegistry,
  dingTalkConnector,
  geminiConnector,
  miniMaxConnector,
  openAICompatibleConnector,
  signDingTalkWebhook,
  sourceConnectors,
  weixinOfficialAccountConnector,
  weixinRelayConnector,
} from "./index.ts";

test("built-in connector registry exposes supported service definitions", () => {
  equal(builtInConnectors.length, 72);
  deepStrictEqual(
    createBuiltInConnectorRegistry()
      .list()
      .map((definition) => definition.id),
    [
      "openai-compatible",
      "gemini",
      "dashscope",
      "minimax",
      "bark",
      "dingtalk",
      "feishu",
      "browser-extension",
      "postiz-gateway",
      "weixin-official-account",
      "weixin-relay",
      "github-markdown",
      "ghost",
      "wordpress",
      "devto",
      "hashnode",
      "webhook",
      "telegram-channel",
      "discord",
      "bluesky",
      "mastodon",
      "yuque",
      "notion",
      "postiz",
      "zhihu",
      "juejin",
      "xiaohongshu",
      "toutiao",
      "csdn",
      "bilibili",
      "weixin-web",
      "weibo",
      "douyin",
      "baijiahao",
      "sohu",
      "jianshu",
      "cnblogs",
      "segmentfault",
      "oschina",
      "douban",
      "xueqiu",
      "weixin-channels",
      "medium",
      "substack",
      "auto",
      "firecrawl",
      "jina",
      "jina-search",
      "brave-search",
      "tavily-search",
      "exa-search",
      "serper-search",
      "bocha-search",
      "duckduckgo",
      "newsapi",
      "twitter",
      "rss",
      "gdelt",
      "hackernews",
      "arxiv",
      "searxng",
      "rsshub",
      "github-trending",
      "hf-papers",
      "hn-top",
      "reddit",
      "producthunt",
      "cn-hotlist",
      "pdf-document",
      "youtube-transcript",
      "bilibili-subtitle",
      "audio-transcribe",
    ],
  );
  equal(geminiConnector.id, "gemini");
});

test("OpenAI-compatible chat maps domain input and sends exactly one request", async () => {
  const transport = new RecordingTransport({
    choices: [{ message: { content: "ok" } }],
    model: "answer-model",
  });
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    overrides: {
      headers: { "X-Tenant": "editorial" },
      body: { metadata: { source: "dashboard" } },
    },
    transport,
  });

  const output = await clients.chat!.complete({
    messages: [{ role: "user", content: "hello" }],
    temperature: 0.3,
  });

  equal(output.content, "ok");
  equal(transport.requests.length, 1);
  equal(transport.requests[0].headers?.Authorization, "Bearer secret");
  equal(transport.requests[0].headers?.["X-Tenant"], "editorial");
  equal(typeof transport.requests[0].body, "string");
  deepStrictEqual(JSON.parse(transport.requests[0].body as string), {
    model: "default-model",
    messages: [{ role: "user", content: "hello" }],
    temperature: 0.3,
    metadata: { source: "dashboard" },
  });
});

test("OpenAI-compatible chat preserves provider cached prompt token counts", async () => {
  const transport = new RecordingTransport({
    choices: [{ message: { content: "ok" } }],
    usage: {
      prompt_tokens: 100,
      completion_tokens: 10,
      total_tokens: 110,
      prompt_tokens_details: { cached_tokens: 64 },
    },
  });
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-cached-usage",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] });
  deepStrictEqual(output.usage, {
    inputTokens: 100,
    outputTokens: 10,
    totalTokens: 110,
    cachedInputTokens: 64,
  });
});

test("OpenAI-compatible chat maps DeepSeek-style prompt cache hits", async () => {
  const transport = new RecordingTransport({
    choices: [{ message: { content: "ok" } }],
    usage: {
      prompt_tokens: 80,
      completion_tokens: 5,
      total_tokens: 85,
      prompt_cache_hit_tokens: 48,
    },
  });
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-deepseek-usage",
    settings: { baseUrl: "https://models.example/v1", model: "deepseek-chat" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] });
  equal(output.usage?.cachedInputTokens, 48);
});

test("Gemini chat preserves cached content token counts", async () => {
  const transport = new RecordingTransport({
    candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }],
    usageMetadata: {
      promptTokenCount: 30,
      candidatesTokenCount: 4,
      totalTokenCount: 34,
      cachedContentTokenCount: 12,
    },
  });
  const clients = createStandaloneConnectorClients(geminiConnector, {
    id: "gemini-cached-usage",
    settings: { apiHost: "https://generativelanguage.googleapis.com", model: "gemini-2.5-flash" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] });
  deepStrictEqual(output.usage, {
    inputTokens: 30,
    outputTokens: 4,
    totalTokens: 34,
    cachedInputTokens: 12,
  });
});

test("OpenAI-compatible chat normalizes a non-streaming length finish reason", async () => {
  const transport = new RecordingTransport({
    choices: [{ message: { content: "partial" }, finish_reason: "max_tokens" }],
  });
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-finish-length",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete({
    messages: [{ role: "user", content: "hello" }],
  });

  equal(output.finishReason, "length");
});

test("OpenAI-compatible chat maps native tool definitions and tool calls", async () => {
  const transport = new RecordingTransport({
    choices: [
      {
        message: {
          content: null,
          tool_calls: [
            {
              id: "call-1",
              type: "function",
              function: { name: "search_news", arguments: '{"query":"AI"}' },
            },
          ],
        },
      },
    ],
  });
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-tools",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete({
    messages: [{ role: "user", content: "research" }],
    tools: [
      {
        name: "search_news",
        description: "搜索新闻",
        inputSchema: { type: "object", properties: { query: { type: "string" } } },
      },
    ],
    toolChoice: "auto",
  });

  deepStrictEqual(output.toolCalls, [
    { id: "call-1", name: "search_news", arguments: '{"query":"AI"}' },
  ]);
  const body = JSON.parse(transport.requests[0].body as string);
  equal(body.tools[0].function.name, "search_news");
  equal(body.tool_choice, "auto");
});

test("OpenAI-compatible chat assembles streamed native tool call arguments", async () => {
  const transport = new StreamingTransport([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","function":{"name":"search_news","arguments":"{\\"query\\":"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"AI\\"}"}}]},"finish_reason":"tool_calls"}]}\n\n',
  ]);
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-stream-tools",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const events: Array<{ type: string; accumulatedArguments?: string }> = [];
  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "research" }] },
    {
      onEvent(event) {
        events.push({
          type: event.type,
          accumulatedArguments:
            event.type === "response.tool_delta" ? event.accumulatedArguments : undefined,
        });
      },
    },
  );

  deepStrictEqual(output.toolCalls, [
    { id: "call-1", name: "search_news", arguments: '{"query":"AI"}' },
  ]);
  deepStrictEqual(
    events.filter((event) => event.type === "response.tool_delta"),
    [
      { type: "response.tool_delta", accumulatedArguments: '{"query":' },
      { type: "response.tool_delta", accumulatedArguments: '{"query":"AI"}' },
    ],
  );
});

test("OpenAI-compatible chat streams content deltas when events are requested", async () => {
  const transport = new StreamingTransport(
    [
      'data: {"model":"stream-model","choices":[{"delta":{"reasoning_content":"private"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
      'data: {"choices":[],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}\n\n',
      "data: [DONE]\n\n",
    ],
    undefined,
    false,
  );
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-stream",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });
  const events: Array<{ type: string; delta?: string }> = [];
  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    {
      onEvent: (event) =>
        events.push({
          type: event.type,
          delta: event.type === "response.delta" ? event.delta : undefined,
        }),
    },
  );

  equal(output.content, "你好");
  equal(output.usage?.outputTokens, 2);
  deepStrictEqual(events, [
    { type: "response.started", delta: undefined },
    { type: "response.delta", delta: "你" },
    { type: "response.delta", delta: "好" },
    { type: "response.completed", delta: undefined },
  ]);
  equal(JSON.stringify(events).includes("private"), false);
  equal(JSON.parse(transport.requests[0]!.body as string).stream, true);
  equal(transport.cancellations, 1);
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: true, errorKind: undefined }],
  );
});

test("OpenAI-compatible chat accepts CR, LF and CRLF SSE lines across chunks", async () => {
  const transport = new StreamingTransport([
    'data: {"model":"stream-model","choices":[{"delta":{"content":"A"}}]}\r',
    '\rdata: {"choices":[{"delta":{"content":"B"}}]}\r\n',
    "\r\ndata: [DONE]\n\n",
  ]);
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-line-endings",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    { onEvent() {} },
  );

  equal(output.content, "AB");
});

test("OpenAI-compatible chat accepts an explicit finish reason without DONE", async () => {
  const transport = new StreamingTransport(
    [
      'data: {"model":"stream-model","choices":[{"delta":{"content":"ok"}}]}\n\n',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    ],
    undefined,
    false,
  );
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-finish-reason",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });

  const completedReasons: Array<string | undefined> = [];
  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    {
      onEvent(event) {
        if (event.type === "response.completed") completedReasons.push(event.finishReason);
      },
    },
  );

  equal(output.content, "ok");
  equal(output.finishReason, "stop");
  deepStrictEqual(completedReasons, ["stop"]);
  equal(transport.cancellations, 1);
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: true, errorKind: undefined }],
  );
});

test("OpenAI-compatible streaming keeps usage chunks sent after finish_reason", async () => {
  const transport = new StreamingTransport([
    'data: {"model":"stream-model","choices":[{"delta":{"content":"hi"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
    'data: {"choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12,"prompt_tokens_details":{"cached_tokens":4}}}\n\n',
    "data: [DONE]\n\n",
  ]);
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-stream-usage",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });
  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    { onEvent() {} },
  );
  equal(output.content, "hi");
  equal(output.finishReason, "stop");
  deepStrictEqual(output.usage, {
    inputTokens: 10,
    outputTokens: 2,
    totalTokens: 12,
    cachedInputTokens: 4,
  });
  const body = JSON.parse(transport.requests[0]!.body as string);
  deepStrictEqual(body.stream_options, { include_usage: true });
});

test("OpenAI-compatible streaming retries without stream_options when a provider rejects it", async () => {
  const requests: HttpRequest[] = [];
  let attempts = 0;
  const transport: HttpTransport = {
    async send() {
      throw new Error("buffered not expected");
    },
    stream(request) {
      requests.push(request);
      attempts += 1;
      if (attempts === 1) {
        return Promise.reject(
          new ConnectorError({
            kind: "invalid_request",
            statusCode: 400,
            message: "unknown parameter: stream_options",
          }),
        );
      }
      const payload = [
        'data: {"choices":[{"delta":{"content":"ok"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ].join("");
      return Promise.resolve(
        new HttpStreamResponse(
          200,
          new Headers({ "content-type": "text/event-stream" }),
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(payload));
              controller.close();
            },
          }),
        ),
      );
    },
  };
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-stream-no-options",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });
  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    { onEvent() {} },
  );
  equal(output.content, "ok");
  equal(attempts, 2);
  equal("stream_options" in JSON.parse(requests[0]!.body as string), true);
  equal("stream_options" in JSON.parse(requests[1]!.body as string), false);
});

test("OpenAI-compatible chat exposes a streaming length finish reason", async () => {
  const transport = new StreamingTransport([
    'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n',
  ]);
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-stream-length",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    { onEvent() {} },
  );

  equal(output.finishReason, "length");
});

test("OpenAI-compatible chat rejects a truncated stream without a termination marker", async () => {
  const transport = new StreamingTransport([
    'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
  ]);
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-truncated",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });

  await rejects(
    () =>
      clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] }, { onEvent() {} }),
    (error: unknown) => {
      equal(error instanceof Error, true);
      equal((error as Error).message.includes("完成标记前已结束"), true);
      equal((error as { kind?: string }).kind, "invalid_response");
      equal((error as { connectorId?: string }).connectorId, "openai-compatible");
      equal((error as { connectionId?: string }).connectionId, "ai-truncated");
      equal((error as { operation?: string }).operation, "chat.complete");
      return true;
    },
  );
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: false, errorKind: "invalid_response" }],
  );
});

test("OpenAI-compatible chat contextualizes malformed SSE parser errors", async () => {
  const transport = new StreamingTransport(["data: not-json\r\r"]);
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-malformed-sse",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });

  await rejects(
    () =>
      clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] }, { onEvent() {} }),
    (error: unknown) => {
      equal((error as { kind?: string }).kind, "invalid_response");
      equal((error as { connectorId?: string }).connectorId, "openai-compatible");
      equal((error as { connectionId?: string }).connectionId, "ai-malformed-sse");
      equal((error as { operation?: string }).operation, "chat.complete");
      return true;
    },
  );
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: false, errorKind: "invalid_response" }],
  );
});

test("OpenAI-compatible chat rejects provider errors inside the SSE stream", async () => {
  const transport = new StreamingTransport([
    'data: {"choices":[{"delta":{"content":"partial"}}]}\n\n',
    'event: error\ndata: {"error":{"message":"quota exhausted","code":"quota_limit"}}\n\n',
  ]);
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-provider-error",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });

  await rejects(
    () =>
      clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] }, { onEvent() {} }),
    (error: unknown) => {
      equal((error as { kind?: string }).kind, "provider");
      equal((error as { providerCode?: string }).providerCode, "quota_limit");
      equal((error as Error).message.includes("quota exhausted"), true);
      equal((error as { connectorId?: string }).connectorId, "openai-compatible");
      equal((error as { connectionId?: string }).connectionId, "ai-provider-error");
      equal((error as { operation?: string }).operation, "chat.complete");
      return true;
    },
  );
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: false, errorKind: "provider" }],
  );
});

test("OpenAI-compatible chat normalizes response stream read failures", async () => {
  const transport = new StreamingTransport(
    ['data: {"choices":[{"delta":{"content":"partial"}}]}\n\n'],
    new Error("socket reset"),
  );
  const operationEnds: OperationEndEvent[] = [];
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-read-error",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
    observer: { onOperationEnd: (event) => operationEnds.push(event) },
  });

  await rejects(
    () =>
      clients.chat!.complete({ messages: [{ role: "user", content: "hello" }] }, { onEvent() {} }),
    (error: unknown) => {
      equal((error as { kind?: string }).kind, "network");
      equal((error as Error).message.includes("读取外部服务响应流失败"), true);
      equal((error as Error).message.includes("Connector：openai-compatible"), true);
      equal((error as { connectorId?: string }).connectorId, "openai-compatible");
      equal((error as { connectionId?: string }).connectionId, "ai-read-error");
      equal((error as { operation?: string }).operation, "chat.complete");
      return true;
    },
  );
  deepStrictEqual(
    operationEnds.map(({ success, errorKind }) => ({ success, errorKind })),
    [{ success: false, errorKind: "network" }],
  );
});

test("MiniMax image connector maps provider output", async () => {
  equal(
    miniMaxConnector.fields.some((field) => field.key === "apiHost"),
    false,
  );
  const modelField = miniMaxConnector.fields.find((field) => field.key === "model");
  equal(modelField?.input, "select");
  deepStrictEqual(modelField?.options, [
    { value: "image-01", label: "Image 01" },
    { value: "image-01-live", label: "Image 01 Live" },
  ]);
  const transport = new RecordingTransport({
    id: "image-task-1",
    data: { image_urls: ["https://img.example/a.jpg"] },
    base_resp: { status_code: 0, status_msg: "success" },
  });
  const clients = createStandaloneConnectorClients(miniMaxConnector, {
    id: "image",
    settings: {},
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.image!.generate({
    prompt: "editorial illustration",
    aspect_ratio: "16:9",
  });

  equal(output.images[0].url, "https://img.example/a.jpg");
  equal(output.taskId, "image-task-1");
  equal(transport.requests.length, 1);
  equal(transport.requests[0].url, "https://api.minimaxi.com/v1/image_generation");
  equal(typeof transport.requests[0].body, "string");
  deepStrictEqual(JSON.parse(transport.requests[0].body as string), {
    model: "image-01",
    prompt: "editorial illustration",
    response_format: "url",
    n: 1,
    prompt_optimizer: false,
    aigc_watermark: false,
    aspect_ratio: "16:9",
  });
});

test("MiniMax image connector rejects invalid official parameters without a request", async () => {
  const transport = new RecordingTransport({});
  const clients = createStandaloneConnectorClients(miniMaxConnector, {
    id: "image-invalid",
    settings: {},
    credentials: { apiKey: "secret" },
    transport,
  });

  await rejects(
    () => clients.image!.generate({ prompt: "cover", aspect_ratio: "5:4" }),
    /参数必须是以下值之一/,
  );
  await rejects(
    () => clients.image!.generate({ prompt: "cover", width: 1024 }),
    /width 和 height 必须同时设置/,
  );
  await rejects(
    () => clients.image!.generate({ prompt: "cover", prompt_optimizer: "true" }),
    /prompt_optimizer 必须是布尔值/,
  );
  equal(transport.requests.length, 0);
});

test("MiniMax image connector maps WeChat 2.35:1 cover aspect ratio to 21:9", async () => {
  const transport = new RecordingTransport({
    id: "task-cover",
    data: { image_urls: ["https://cdn.example.com/cover.jpg"] },
    base_resp: { status_code: 0 },
  });
  const clients = createStandaloneConnectorClients(miniMaxConnector, {
    id: "image-cover",
    settings: { model: "image-01" },
    credentials: { apiKey: "secret" },
    transport,
  });

  const output = await clients.image!.generate({ prompt: "banner", aspect_ratio: "2.35:1" });
  equal(output.images[0]?.url, "https://cdn.example.com/cover.jpg");
  equal(JSON.parse(transport.requests[0]?.body as string).aspect_ratio, "21:9");
});

test("Weixin direct connector routes every API operation through its account HTTP proxy", async () => {
  const directTransport = new RecordingTransport({ unexpected: true });
  const proxyTransport = new QueueRecordingTransport([
    { access_token: "token", expires_in: 7200 },
    { media_id: "cover-media" },
    { url: "https://mmbiz.qpic.cn/content.jpg" },
    { media_id: "draft-media", article_id: "article-id" },
  ]);
  const proxyUrls: string[] = [];
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-proxied",
    settings: {},
    credentials: {
      appId: "wx-app",
      appSecret: "wx-secret",
      proxyUrl: "http://proxy-user:proxy-secret@proxy.example.com:8080",
    },
    transport: directTransport,
    proxyTransportFactory(proxyUrl) {
      proxyUrls.push(proxyUrl);
      return proxyTransport;
    },
  });

  await clients.weixin!.check();
  await clients.weixin!.uploadCover({
    bytes: new TextEncoder().encode("cover"),
    mimeType: "image/jpeg",
    filename: "cover.jpg",
  });
  await clients.weixin!.uploadContentImage({
    bytes: new TextEncoder().encode("content"),
    mimeType: "image/jpeg",
    filename: "content.jpg",
  });
  await clients.weixin!.createDraft({
    title: "标题",
    digest: "摘要",
    contentHtml: "<p>正文</p>",
    coverMediaId: "cover-media",
  });

  deepStrictEqual(proxyUrls, ["http://proxy-user:proxy-secret@proxy.example.com:8080"]);
  equal(directTransport.requests.length, 0);
  equal(proxyTransport.requests.length, 4);
  equal(new URL(proxyTransport.requests[0]!.url).pathname, "/cgi-bin/token");
  equal(new URL(proxyTransport.requests[1]!.url).pathname, "/cgi-bin/material/add_material");
  equal(new URL(proxyTransport.requests[2]!.url).pathname, "/cgi-bin/media/uploadimg");
  equal(new URL(proxyTransport.requests[3]!.url).pathname, "/cgi-bin/draft/add");
});

test("Weixin direct connector remains direct when no HTTP proxy is configured", async () => {
  const transport = new RecordingTransport({ access_token: "token", expires_in: 7200 });
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-direct",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport,
    proxyTransportFactory() {
      throw new Error("proxy transport was not expected");
    },
  });

  await clients.weixin!.check();
  equal(transport.requests.length, 1);
});

test("Weixin direct connector treats a busy (-1) draft response as an unknown side effect", async () => {
  const transport = new QueueRecordingTransport([
    { access_token: "token", expires_in: 7200 },
    { errcode: -1, errmsg: "system busy" },
  ]);
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-busy",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  await rejects(
    () =>
      clients.weixin!.createDraft({
        title: "标题",
        digest: "摘要",
        contentHtml: "<p>正文</p>",
        coverMediaId: "cover-media",
      }),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).outcome, ConnectorOutcome.Unknown);
      return true;
    },
  );
  // 歧义副作用不得自动重试：只发起一次 token + 一次 draft。
  equal(transport.requests.length, 2);
});

test("Weixin direct connector treats a successful draft without media id as unknown", async () => {
  const transport = new QueueRecordingTransport([
    { access_token: "token", expires_in: 7200 },
    { errcode: 0 },
  ]);
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-missing-id",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  await rejects(
    () =>
      clients.weixin!.createDraft({
        title: "标题",
        digest: "摘要",
        contentHtml: "<p>正文</p>",
        coverMediaId: "cover-media",
      }),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).outcome, ConnectorOutcome.Unknown);
      return true;
    },
  );
});

test("Weixin direct connector refreshes an expired token once and does not fabricate a draft URL", async () => {
  const transport = new QueueRecordingTransport([
    { access_token: "stale-token", expires_in: 7200 },
    { errcode: 42001, errmsg: "access_token expired" },
    { access_token: "fresh-token", expires_in: 7200 },
    { media_id: "draft-media", article_id: "article-id" },
  ]);
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-refresh",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  const draft = await clients.weixin!.createDraft({
    title: "标题",
    digest: "摘要",
    contentHtml: "<p>正文</p>",
    coverMediaId: "cover-media",
  });

  equal(draft.mediaId, "draft-media");
  equal(draft.url, undefined);
  equal(transport.requests.length, 4);
  equal(new URL(transport.requests[2]!.url).pathname, "/cgi-bin/token");
  equal(new URL(transport.requests[3]!.url).searchParams.get("access_token"), "fresh-token");
});

test("Weixin direct connector reads back drafts and sends newspic image-message payloads", async () => {
  const transport = new QueueRecordingTransport([
    { access_token: "token", expires_in: 7200 },
    { media_id: "draft-1", news_item: [{ title: "草稿标题" }] },
    { media_id: "newspic-draft" },
  ]);
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-newspic",
    settings: { author: "编辑部" },
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  const readback = await clients.weixin!.getDraft!("draft-1");
  equal(readback.titles[0], "草稿标题");
  equal(new URL(transport.requests[1]!.url).pathname, "/cgi-bin/draft/get");
  equal(transport.requests[1]!.method, "POST");
  deepStrictEqual(JSON.parse(transport.requests[1]!.body as string), { media_id: "draft-1" });

  const draft = await clients.weixin!.createNewspicDraft!({
    title: "短标题",
    content: "纯文本正文",
    imageMediaIds: ["media-1", "media-2"],
  });
  equal(draft.mediaId, "newspic-draft");
  equal(new URL(transport.requests[2]!.url).pathname, "/cgi-bin/draft/add");
  deepStrictEqual(JSON.parse(transport.requests[2]!.body as string), {
    articles: [
      {
        article_type: "newspic",
        title: "短标题",
        author: "编辑部",
        content: "纯文本正文",
        need_open_comment: 0,
        only_fans_can_comment: 0,
        image_info: {
          image_list: [{ image_media_id: "media-1" }, { image_media_id: "media-2" }],
        },
      },
    ],
  });

  await rejects(
    () =>
      clients.weixin!.createNewspicDraft!({
        title: "标题",
        content: "正文",
        imageMediaIds: [],
      }),
    /1-20 张永久素材图片/,
  );
});

test("Weixin direct connector treats malformed side-effect responses as unknown", async () => {
  const encoder = new TextEncoder();
  const json = (value: unknown) => encoder.encode(JSON.stringify(value));
  const rawTransport = (responses: Uint8Array[]): HttpTransport => ({
    async send() {
      const bytes = responses.shift() ?? new Uint8Array();
      return new HttpResponse(200, new Headers({ "content-type": "application/json" }), bytes);
    },
  });
  const token = json({ access_token: "token", expires_in: 7200 });
  const assets = {
    bytes: encoder.encode("cover"),
    mimeType: "image/jpeg",
    filename: "cover.jpg",
  };

  const emptyCover = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-empty-cover",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport: rawTransport([token, encoder.encode("")]),
  });
  await rejects(
    () => emptyCover.weixin!.uploadCover(assets),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).outcome, ConnectorOutcome.Unknown);
      equal((error as ConnectorError).kind, "invalid_response");
      return true;
    },
  );

  const htmlDraft = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-html-draft",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport: rawTransport([token, encoder.encode("<html>bad gateway</html>")]),
  });
  await rejects(
    () =>
      htmlDraft.weixin!.createNewspicDraft!({
        title: "短标题",
        content: "正文",
        imageMediaIds: ["media-1"],
      }),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).outcome, ConnectorOutcome.Unknown);
      return true;
    },
  );

  const readOnly = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: "weixin-bad-readback",
    settings: {},
    credentials: { appId: "wx-app", appSecret: "wx-secret" },
    transport: rawTransport([token, encoder.encode("<html>bad gateway</html>")]),
  });
  await rejects(
    () => readOnly.weixin!.getDraft!("draft-1"),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      equal((error as ConnectorError).outcome, ConnectorOutcome.Known);
      equal((error as ConnectorError).kind, "invalid_response");
      return true;
    },
  );
});

test("Weixin Relay confirms the exact cover bytes before accepting an upload", async () => {
  const bytes = new TextEncoder().encode("generated-cover");
  const checksum = await sha256(bytes);
  const transport = new RecordingTransport({
    success: true,
    data: { mediaId: "cover-media", receivedChecksum: checksum },
  });
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  equal(
    await clients.weixin!.uploadCover({ bytes, mimeType: "image/jpeg", filename: "cover.jpg" }),
    "cover-media",
  );
  const body = JSON.parse(transport.requests[0]!.body as string);
  equal(body.payload.checksum, checksum);
  equal(body.payload.imageBufferBase64, btoa("generated-cover"));
});

test("Weixin Relay preserves known and unknown outcomes across structured HTTP errors", async () => {
  const encoder = new TextEncoder();
  const failing = (status: number, body: unknown): HttpTransport => ({
    async send(request) {
      const response = new HttpResponse(
        status,
        new Headers({ "content-type": "application/json" }),
        encoder.encode(JSON.stringify(body)),
      );
      throw httpStatusError({ url: request.url, method: request.method }, response);
    },
  });
  const draft = {
    title: "标题",
    digest: "摘要",
    contentHtml: "<p>正文</p>",
    coverMediaId: "cover",
  };

  const known = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-known",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: failing(422, {
      success: false,
      error: "微信 API 错误 48001: api unauthorized",
      kind: "permission",
      providerCode: "48001",
      outcome: "known",
    }),
  });
  await rejects(
    () => known.weixin!.createDraft(draft),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      const connectorError = error as ConnectorError;
      equal(connectorError.outcome, ConnectorOutcome.Known);
      equal(connectorError.kind, "permission");
      equal(connectorError.providerCode, "48001");
      equal(connectorError.message, "微信 API 错误 48001: api unauthorized");
      return true;
    },
  );

  const unknown = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-unknown",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: failing(502, {
      success: false,
      error: "微信 API 错误 -1: system busy",
      kind: "provider",
      providerCode: "-1",
      outcome: "unknown",
    }),
  });
  await rejects(
    () => unknown.weixin!.createDraft(draft),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      const connectorError = error as ConnectorError;
      equal(connectorError.outcome, ConnectorOutcome.Unknown);
      equal(connectorError.providerCode, "-1");
      equal(connectorError.message, "微信 API 错误 -1: system busy");
      return true;
    },
  );

  // Old relays answered provider errors with unstructured HTTP 500; keep them Unknown.
  const legacy = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-legacy-500",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: failing(500, { success: false, error: "boom" }),
  });
  await rejects(
    () => legacy.weixin!.createDraft(draft),
    (error: unknown) => {
      equal(error instanceof ConnectorError, true);
      const connectorError = error as ConnectorError;
      equal(connectorError.outcome, ConnectorOutcome.Unknown);
      equal(connectorError.message, "boom");
      return true;
    },
  );
});

test("Weixin Relay accepts protocol v2/v3 and rejects older relays", async () => {
  const accepted = [
    { result: "ok", protocolVersion: 2 },
    { result: "ok", protocolVersion: 3 },
  ];
  for (const [index, data] of accepted.entries()) {
    const clients = createStandaloneConnectorClients(weixinRelayConnector, {
      id: `weixin-relay-version-${index}`,
      settings: { relayUrl: "https://relay.example.com" },
      credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
      transport: new RecordingTransport({ success: true, data }),
    });
    equal(await clients.weixin!.check(), "连接成功，微信 Relay 可用");
  }
  const stale = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-version-stale",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: new RecordingTransport({
      success: true,
      data: { result: "ok", protocolVersion: 1 },
    }),
  });
  await rejects(() => stale.weixin!.check(), /Relay 版本过旧/);
});

test("Weixin Relay creates newspic drafts with exact image receipt and reads drafts back", async () => {
  const transport = new QueueRecordingTransport([
    {
      success: true,
      data: { mediaId: "newspic-draft", imageMediaIds: ["media-1", "media-2"] },
    },
    {
      success: true,
      data: { mediaId: "draft-1", titles: ["草稿标题"], items: [{ title: "草稿标题" }] },
    },
  ]);
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-newspic",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  const draft = await clients.weixin!.createNewspicDraft!({
    title: "短标题",
    content: "纯文本正文",
    imageMediaIds: ["media-1", "media-2"],
  });
  equal(draft.mediaId, "newspic-draft");
  equal(new URL(transport.requests[0]!.url).pathname, "/api/weixin/publish-newspic");
  const body = JSON.parse(transport.requests[0]!.body as string);
  deepStrictEqual(body.payload, {
    title: "短标题",
    content: "纯文本正文",
    imageMediaIds: ["media-1", "media-2"],
  });

  const readback = await clients.weixin!.getDraft!("draft-1");
  equal(readback.titles[0], "草稿标题");
  equal(new URL(transport.requests[1]!.url).pathname, "/api/weixin/draft");
  deepStrictEqual(JSON.parse(transport.requests[1]!.body as string).payload, {
    mediaId: "draft-1",
  });
});

test("Weixin Relay rejects newspic uploads without an exact image receipt", async () => {
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-newspic-mismatch",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: new RecordingTransport({
      success: true,
      data: { mediaId: "newspic-draft", imageMediaIds: ["media-1"] },
    }),
  });
  await rejects(
    () =>
      clients.weixin!.createNewspicDraft!({
        title: "短标题",
        content: "正文",
        imageMediaIds: ["media-1", "media-2"],
      }),
    /未确认草稿使用了本次上传的图片素材/,
  );
});

test("Weixin Relay maps a missing newspic route to an actionable upgrade error", async () => {
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-old",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: new RecordingTransport({ success: false, error: "Not Found" }),
  });
  await rejects(
    () =>
      clients.weixin!.createNewspicDraft!({
        title: "短标题",
        content: "正文",
        imageMediaIds: ["media-1"],
      }),
    /Relay 版本过旧，不支持图片消息（newspic）草稿/,
  );
});

test("Weixin Relay connection check rejects a stale protocol", async () => {
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-check",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: new RecordingTransport({ success: true, data: { result: true } }),
  });

  await rejects(() => clients.weixin!.check(), /Relay 版本过旧/);
});

test("Weixin Relay confirms the cover media id used to create a draft", async () => {
  const transport = new RecordingTransport({
    success: true,
    data: { mediaId: "draft-media", coverMediaId: "cover-media" },
  });
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-draft",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport,
  });

  const draft = await clients.weixin!.createDraft({
    title: "标题",
    digest: "摘要",
    contentHtml: "<p>正文</p>",
    coverMediaId: "cover-media",
  });

  equal(draft.mediaId, "draft-media");
  equal(JSON.parse(transport.requests[0]!.body as string).payload.coverMediaId, "cover-media");
});

test("Weixin Relay rejects an upload without an exact asset receipt", async () => {
  const clients = createStandaloneConnectorClients(weixinRelayConnector, {
    id: "weixin-relay-stale",
    settings: { relayUrl: "https://relay.example.com" },
    credentials: { relayToken: "relay-secret", appId: "wx-app", appSecret: "wx-secret" },
    transport: new RecordingTransport({ success: true, data: { mediaId: "old-cover" } }),
  });

  await rejects(
    () =>
      clients.weixin!.uploadCover({
        bytes: new TextEncoder().encode("new-cover"),
        mimeType: "image/jpeg",
        filename: "cover.jpg",
      }),
    /未确认收到本次上传的图片/,
  );
});

test("source connectors expose separate search and fetch capabilities", async () => {
  const auto = sourceConnectors.find((definition) => definition.id === "auto")!;
  const jina = sourceConnectors.find((definition) => definition.id === "jina")!;
  const jinaSearch = sourceConnectors.find((definition) => definition.id === "jina-search")!;
  deepStrictEqual(auto.capabilities, ["source-fetch"]);
  deepStrictEqual(jina.capabilities, ["source-fetch"]);
  deepStrictEqual(jinaSearch.capabilities, ["source-search"]);
  deepStrictEqual(jina.credentialsSchema.parse({}), {});
  equal(jina.fields.find((field) => field.key === "apiKey")?.required, false);
  throws(() => jinaSearch.credentialsSchema.parse({}), /apiKey/);

  const clients = createStandaloneConnectorClients(auto, {
    id: "auto-source",
    settings: {},
    credentials: {},
    transport: new RecordingTransport("unused"),
  });
  equal(typeof clients["source-fetch"]!.fetch, "function");
  equal(clients["source-search"], undefined);
});

test("notification connector rejects provider-level errors", async () => {
  const transport = new RecordingTransport({ errcode: 310000, errmsg: "invalid webhook" });
  const clients = createStandaloneConnectorClients(dingTalkConnector, {
    id: "notify",
    settings: {},
    credentials: { webhook: "https://oapi.dingtalk.com/robot/send?access_token=x" },
    transport,
  });

  await rejects(
    () => clients.notification!.send({ title: "Run", content: "failed" }),
    /invalid webhook/,
  );
  equal(transport.requests.length, 1);
  equal(transport.requests[0].url, "https://oapi.dingtalk.com/robot/send?access_token=x");
});

test("DingTalk signing computes official HMAC-SHA256 timestamp and sign query params", async () => {
  const expectedBase64 = "hmPWwU+7lVdm3ZZz0r9tSfx0L4Q26jWOZr9+Gs6EZQM=";
  const signedUrl = await signDingTalkWebhook(
    "https://oapi.dingtalk.com/robot/send?access_token=tok123",
    "this is secret",
    1577262236757,
  );
  const parsed = new URL(signedUrl);
  equal(parsed.origin + parsed.pathname, "https://oapi.dingtalk.com/robot/send");
  equal(parsed.searchParams.get("access_token"), "tok123");
  equal(parsed.searchParams.get("timestamp"), "1577262236757");
  equal(parsed.searchParams.get("sign"), expectedBase64);
  equal(signedUrl.includes(`sign=${encodeURIComponent(expectedBase64)}`), true);
});

test("DingTalk notification connector appends signature params only when secret is configured", async () => {
  const unsignedTransport = new RecordingTransport({ errcode: 0, errmsg: "ok" });
  const unsignedClients = createStandaloneConnectorClients(dingTalkConnector, {
    id: "dingtalk-unsigned",
    settings: {},
    credentials: { webhook: "https://oapi.dingtalk.com/robot/send?access_token=plain" },
    transport: unsignedTransport,
  });
  await unsignedClients.notification!.send({ title: "TrendPublish", content: "unsigned ok" });
  const unsignedUrl = new URL(unsignedTransport.requests[0].url);
  equal(unsignedUrl.searchParams.get("access_token"), "plain");
  equal(unsignedUrl.searchParams.has("timestamp"), false);
  equal(unsignedUrl.searchParams.has("sign"), false);

  const signedTransport = new RecordingTransport({ errcode: 0, errmsg: "ok" });
  const signedClients = createStandaloneConnectorClients(dingTalkConnector, {
    id: "dingtalk-signed",
    settings: {},
    credentials: {
      webhook: "https://oapi.dingtalk.com/robot/send?access_token=secure",
      secret: "SEC1234567890abcdef",
    },
    transport: signedTransport,
  });
  const result = await signedClients.notification!.send({
    title: "TrendPublish",
    content: "signed ok",
    level: "timeSensitive",
  });
  equal(result.accepted, true);
  const signedUrl = new URL(signedTransport.requests[0].url);
  const timestamp = signedUrl.searchParams.get("timestamp");
  const sign = signedUrl.searchParams.get("sign");
  equal(signedUrl.searchParams.get("access_token"), "secure");
  equal(typeof timestamp === "string" && /^\d{13,}$/.test(timestamp), true);
  equal(typeof sign === "string" && sign.length > 0, true);
  const recomputed = new URL(
    await signDingTalkWebhook(
      "https://oapi.dingtalk.com/robot/send?access_token=secure",
      "SEC1234567890abcdef",
      Number(timestamp),
    ),
  );
  equal(sign, recomputed.searchParams.get("sign"));
  deepStrictEqual(JSON.parse(signedTransport.requests[0].body as string), {
    msgtype: "text",
    text: { content: "TrendPublish\nsigned ok" },
    at: { isAtAll: true },
  });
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

class QueueRecordingTransport implements HttpTransport {
  readonly requests: HttpRequest[] = [];

  constructor(private readonly responses: unknown[]) {}

  async send(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    const response = this.responses.shift();
    return new HttpResponse(
      200,
      new Headers({ "content-type": "application/json" }),
      new TextEncoder().encode(JSON.stringify(response)),
    );
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
}

class StreamingTransport implements HttpTransport {
  readonly requests: HttpRequest[] = [];
  cancellations = 0;

  constructor(
    private readonly chunks: string[],
    private readonly failure?: Error,
    private readonly closeAfterChunks = true,
  ) {}

  send(): Promise<HttpResponse> {
    throw new Error("buffered request was not expected");
  }

  stream(request: HttpRequest): Promise<HttpStreamResponse> {
    this.requests.push(request);
    const chunks = this.chunks;
    const failure = this.failure;
    const closeAfterChunks = this.closeAfterChunks;
    const recordCancellation = () => {
      this.cancellations += 1;
    };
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
            if (failure) controller.error(failure);
            else if (closeAfterChunks) controller.close();
          },
          cancel() {
            recordCancellation();
          },
        }),
      ),
    );
  }
}

test("OpenAI-compatible chat accepts a buffered JSON response when a relay ignores streaming", async () => {
  const payload = JSON.stringify({
    model: "answer-model",
    choices: [{ message: { content: "fallback ok" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
  });
  const transport: HttpTransport = {
    async send() {
      throw new Error("buffered request was not expected");
    },
    stream() {
      return Promise.resolve(
        new HttpStreamResponse(
          200,
          new Headers({ "content-type": "application/json; charset=utf-8" }),
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(payload));
              controller.close();
            },
          }),
        ),
      );
    },
  };
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-json-fallback",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });
  const events: string[] = [];
  const output = await clients.chat!.complete(
    { messages: [{ role: "user", content: "hello" }] },
    { onEvent: (event) => events.push(event.type) },
  );
  equal(output.content, "fallback ok");
  equal(output.finishReason, "stop");
  equal(output.usage?.totalTokens, 5);
  deepStrictEqual(events, ["response.started", "response.completed"]);
});

test("OpenAI-compatible chat synthesizes missing tool-call ids", async () => {
  const transport = new RecordingTransport({
    choices: [
      {
        message: {
          content: null,
          tool_calls: [{ type: "function", function: { name: "search_web", arguments: "{}" } }],
        },
        finish_reason: "tool_calls",
      },
    ],
  });
  const clients = createStandaloneConnectorClients(openAICompatibleConnector, {
    id: "ai-missing-id",
    settings: { baseUrl: "https://models.example/v1", model: "default-model" },
    credentials: { apiKey: "secret" },
    transport,
  });
  const output = await clients.chat!.complete({
    messages: [{ role: "user", content: "hello" }],
  });
  equal(output.toolCalls?.[0]?.name, "search_web");
  equal(Boolean(output.toolCalls?.[0]?.id), true);
});
