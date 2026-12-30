import { z } from "zod";
import { ConnectorError } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import type { HttpStreamResponse } from "../http.ts";
import type {
  CallContext,
  ChatClient,
  ChatFinishReason,
  ChatInput,
  ChatModelCapabilities,
  ChatOutput,
  ChatToolCall,
  EmbeddingClient,
  EmbeddingInput,
  EmbeddingOutput,
  JsonObject,
} from "../types.ts";

function optionalInteger(min: number, max: number) {
  return z.preprocess(
    (value) =>
      value === "" || value === undefined || value === null || value === 0
        ? undefined
        : typeof value === "string"
          ? Number(value)
          : value,
    z.number().int().min(min).max(max).optional(),
  );
}

const optionalContextWindowTokens = optionalInteger(1024, 2_000_000);
const optionalRecommendedMaxTurns = optionalInteger(1, 100);
const streamingModeSchema = z.enum(["auto", "buffered"]);

const settingsSchema = z.object({
  baseUrl: z.string().url(),
  model: z.string().min(1),
  contextWindowTokens: optionalContextWindowTokens,
  nativeToolCalling: z.boolean().default(true),
  streamingMode: streamingModeSchema.default("auto"),
  recommendedMaxTurns: optionalRecommendedMaxTurns,
});

const credentialsSchema = z.object({
  apiKey: z.string().min(1),
});

type Settings = z.infer<typeof settingsSchema>;
type Credentials = z.infer<typeof credentialsSchema>;

const chatOperation = {
  name: "chat.complete",
  capability: "chat",
} as const;
const embeddingOperation = {
  name: "embedding.embed",
  capability: "embedding",
} as const;
const checkOperation = {
  name: "connection.check",
  capability: "chat",
} as const;

export const openAICompatibleConnector = defineConnector({
  id: "openai-compatible",
  version: 1,
  displayName: "OpenAI Compatible",
  description: "兼容 OpenAI Chat Completions 和 Embeddings 协议的模型服务。",
  category: ConnectorCategory.Model,
  group: "对话与向量模型",
  capabilities: ["chat", "tool-calling", "embedding"],
  settingsSchema,
  credentialsSchema,
  fields: [
    {
      key: "baseUrl",
      location: "settings",
      label: "API 地址",
      input: "url",
      required: true,
      placeholder: "https://api.example.com/v1",
      order: 10,
    },
    {
      key: "model",
      location: "settings",
      label: "默认模型",
      input: "text",
      required: true,
      order: 20,
    },
    {
      key: "contextWindowTokens",
      location: "settings",
      label: "上下文窗口（tokens，可选）",
      input: "number",
      required: false,
      placeholder: "例如 32768；留空按默认 64000 目标",
      description:
        "用于 Agent 自动裁剪对话上下文。本地模型或小上下文模型建议填写真实窗口（如 8192、32768），留空使用默认 64000 tokens 目标。",
      order: 25,
    },
    {
      key: "nativeToolCalling",
      location: "settings",
      label: "原生 Tool Calling",
      input: "boolean",
      required: false,
      defaultValue: true,
      description:
        "默认启用。模型不支持原生 Tool Calling 时请关闭；关闭后不能用于 Agent 内容生成或发布工具。",
      order: 26,
    },
    {
      key: "streamingMode",
      location: "settings",
      label: "流式响应模式",
      input: "select",
      required: false,
      defaultValue: "auto",
      options: [
        { value: "auto", label: "自动（提供事件回调时使用 SSE 流式）" },
        { value: "buffered", label: "缓冲（始终使用非流式响应）" },
      ],
      description:
        "auto 在需要实时事件时使用 SSE 流式 /chat/completions；buffered 强制使用缓冲的非流式请求，适合不支持 SSE 的中转站或本地模型。",
      order: 27,
    },
    {
      key: "recommendedMaxTurns",
      location: "settings",
      label: "推荐 Agent 轮次（可选）",
      input: "number",
      required: false,
      placeholder: "例如 12；范围 1–100",
      description: "用于内容方案中的 Agent 最大轮次提示，不会覆盖方案里已保存的预算。",
      order: 28,
    },
    {
      key: "apiKey",
      location: "credentials",
      label: "API Key",
      input: "password",
      required: true,
      order: 30,
    },
  ],
  requestOverrides: true,
  create(context) {
    return {
      chat: new OpenAICompatibleChatClient(context),
      embedding: new OpenAICompatibleEmbeddingClient(context),
    };
  },
  async check(context, signal) {
    const model = context.settings.model.trim();
    const nativeToolCalling = context.settings.nativeToolCalling !== false;
    const probeBody: JsonObject = {
      model,
      messages: [{ role: "user", content: "Reply with OK." }],
      max_tokens: 16,
      temperature: 0,
      ...(nativeToolCalling
        ? {
            tools: [
              {
                type: "function",
                function: {
                  name: "trendpublish_probe",
                  description: "Minimal connectivity and tool-calling capability probe.",
                  parameters: {
                    type: "object",
                    properties: {},
                  },
                },
              },
            ],
            tool_choice: "auto",
          }
        : {}),
    };

    const probe = async (body: JsonObject) => {
      const response = await context.execute(
        checkOperation,
        {
          url: joinUrl(context.settings.baseUrl, "chat/completions"),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        { signal },
        authorization(context.credentials.apiKey),
      );
      return response.json<OpenAIChatResponse>();
    };

    try {
      let data = await probe(probeBody);
      const first = data.choices?.[0];
      if (
        first?.finish_reason === "length" &&
        !first.message?.content &&
        !first.message?.tool_calls?.length
      ) {
        data = await probe({ ...probeBody, max_tokens: 256 });
      }
      const choice = data.choices?.[0];
      const hasContent =
        typeof choice?.message?.content === "string" && choice.message.content.length > 0;
      const hasTools = Boolean(choice?.message?.tool_calls?.length);
      if (!hasContent && !hasTools) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: `模型「${model}」未返回有效响应，请确认模型名称正确`,
        });
      }
      const capabilityNote = describeCapabilities(context.settings);
      if (!nativeToolCalling) {
        return `连接成功，模型「${data.model || model}」对话可用但未启用原生 Tool Calling；该连接不能用于内容 Agent 的内容生成与发布工具；${capabilityNote}`;
      }
      return `连接成功，模型「${data.model || model}」对话与 Tool Calling 协议均可用；${capabilityNote}`;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (nativeToolCalling && /tool|function|unsupported|not support/i.test(message)) {
        throw new ConnectorError({
          kind: "configuration",
          message: `当前模型「${model}」或中转站不支持原生 Tool Calling（${message}）。TrendPublish 查证写作依赖工具调用，推荐改用 DeepSeek V3、Google Gemini 2.5 Flash 或通义千问 Qwen Plus。`,
          cause: error,
        });
      }
      throw error;
    }
  },
});

class OpenAICompatibleChatClient implements ChatClient {
  readonly capabilities: ChatModelCapabilities;

  constructor(private readonly context: ConnectorCreateContext<Settings, Credentials>) {
    const settings = context.settings;
    const toolCalling = settings.nativeToolCalling !== false;
    const streamingMode = settings.streamingMode ?? "auto";
    const contextWindowTokens = settings.contextWindowTokens;
    this.capabilities = {
      ...(contextWindowTokens ? { contextWindowTokens } : {}),
      toolCalling,
      streaming: streamingMode !== "buffered",
      agentic: toolCalling,
      ...(typeof settings.recommendedMaxTurns === "number"
        ? { recommendedMaxTurns: settings.recommendedMaxTurns }
        : {}),
    };
  }

  async complete(input: ChatInput, callContext: CallContext = {}): Promise<ChatOutput> {
    const body: JsonObject = {
      model: input.model ?? this.context.settings.model,
      messages: input.messages.map(openAIMessage),
    };
    if (input.temperature !== undefined) body.temperature = input.temperature;
    if (input.topP !== undefined) body.top_p = input.topP;
    if (input.maxTokens !== undefined) body.max_tokens = input.maxTokens;
    if (input.responseFormat) {
      body.response_format = { type: input.responseFormat === "json" ? "json_object" : "text" };
    }
    if (input.tools?.length) {
      body.tools = input.tools.map((tool) => ({
        type: "function",
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        },
      }));
      body.tool_choice =
        typeof input.toolChoice === "object"
          ? { type: "function", function: { name: input.toolChoice.name } }
          : (input.toolChoice ?? "auto");
    }
    if (callContext.onEvent && this.context.settings.streamingMode !== "buffered") {
      return await this.completeStreaming(body, callContext);
    }
    return await this.completeBuffered(body, callContext, Boolean(callContext.onEvent));
  }

  private async completeBuffered(
    body: JsonObject,
    callContext: CallContext,
    emitEvents: boolean,
  ): Promise<ChatOutput> {
    const response = await this.context.execute(
      chatOperation,
      {
        url: joinUrl(this.context.settings.baseUrl, "chat/completions"),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      callContext,
      authorization(this.context.credentials.apiKey),
    );
    const data = response.json<OpenAIChatResponse>();
    const output = chatOutputFromResponse(data, true);
    if (emitEvents) {
      callContext.onEvent?.({ type: "response.started", model: output.model });
      callContext.onEvent?.({
        type: "response.completed",
        model: output.model,
        usage: output.usage,
        finishReason: output.finishReason,
        accumulatedCharacters: output.content.length,
      });
    }
    return output;
  }

  private async completeStreaming(body: JsonObject, callContext: CallContext): Promise<ChatOutput> {
    body.stream = true;
    // Ask OpenAI-compatible providers to append a final usage-only chunk after finish_reason.
    // Providers that reject the field are retried once without it.
    body.stream_options = { include_usage: true };
    const watchdog = createStreamWatchdog(callContext.signal);
    const openStream = () =>
      this.context.executeStream(
        chatOperation,
        {
          url: joinUrl(this.context.settings.baseUrl, "chat/completions"),
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(body),
        },
        { ...callContext, signal: watchdog.signal },
        authorization(this.context.credentials.apiKey),
      );
    let response: HttpStreamResponse;
    try {
      response = await openStream();
    } catch (error) {
      if (!isUnsupportedStreamOptions(error)) {
        watchdog.dispose();
        throw error;
      }
      delete body.stream_options;
      try {
        response = await openStream();
      } catch (retryError) {
        watchdog.dispose();
        throw retryError;
      }
    }
    // Some OpenAI-compatible relays ignore `stream: true` and answer with a buffered JSON body.
    // Accept that shape instead of failing with a generic truncated-stream error.
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("application/json")) {
      try {
        const text = await readStreamText(response.body, watchdog.touch);
        const output = chatOutputFromResponse(JSON.parse(text) as OpenAIChatResponse);
        callContext.onEvent?.({ type: "response.started", model: output.model });
        callContext.onEvent?.({
          type: "response.completed",
          model: output.model,
          usage: output.usage,
          finishReason: output.finishReason,
          accumulatedCharacters: output.content.length,
        });
        response.finalize();
        return output;
      } catch (error) {
        const streamError =
          error instanceof ConnectorError
            ? error
            : new ConnectorError({
                kind: "invalid_response",
                message: "模型服务返回了无效的 JSON 响应",
                cause: error,
              });
        throw response.fail(streamError);
      } finally {
        watchdog.dispose();
      }
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    let content = "";
    let model: string | undefined;
    let usage: ChatOutput["usage"];
    let finishReason: ChatFinishReason = "unknown";
    const streamedToolCalls = new Map<number, ChatToolCall>();
    let started = false;
    let finishSeen = false;
    let doneSeen = false;
    let eventName = "";
    let eventData: string[] = [];

    const consumeEvent = (payload: string, currentEventName: string) => {
      if (!payload || doneSeen) return;
      if (payload === "[DONE]") {
        doneSeen = true;
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload) as unknown;
      } catch (cause) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "模型服务返回了无效的 SSE 数据",
          cause,
        });
      }
      const providerError = providerStreamError(parsed, currentEventName);
      if (providerError) throw providerError;
      if (!isRecord(parsed)) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "模型服务返回了无效的 SSE 数据",
        });
      }
      const chunk = parsed as OpenAIChatChunk;
      model = chunk.model ?? model;
      if (!started) {
        started = true;
        callContext.onEvent?.({ type: "response.started", model });
      }
      const choice = chunk.choices?.[0];
      const delta = choice?.delta?.content;
      if (typeof delta === "string" && delta) {
        content += delta;
        callContext.onEvent?.({
          type: "response.delta",
          delta,
          accumulatedCharacters: content.length,
        });
      }
      for (const toolCall of choice?.delta?.tool_calls ?? []) {
        const index = toolCall.index ?? 0;
        const current = streamedToolCalls.get(index) ?? { id: "", name: "", arguments: "" };
        const next = {
          id: toolCall.id || current.id,
          name: toolCall.function?.name || current.name,
          arguments: current.arguments + (toolCall.function?.arguments ?? ""),
        };
        streamedToolCalls.set(index, next);
        callContext.onEvent?.({
          type: "response.tool_delta",
          index,
          ...(next.id ? { id: next.id } : {}),
          ...(next.name ? { name: next.name } : {}),
          argumentsDelta: toolCall.function?.arguments ?? "",
          accumulatedArguments: next.arguments,
        });
      }
      const providerFinishReason = chunk.choices?.find(
        (candidate) =>
          typeof candidate.finish_reason === "string" && candidate.finish_reason.trim(),
      )?.finish_reason;
      if (providerFinishReason) {
        finishReason = normalizeFinishReason(providerFinishReason);
        finishSeen = true;
        // Keep reading after finish_reason: providers send the usage-only chunk and [DONE]
        // afterwards, and stopping here silently drops token/cache accounting.
      }
      if (chunk.usage) {
        usage = openAIUsageFromResponse(chunk.usage);
      }
    };

    const flushEvent = () => {
      const currentEventName = eventName;
      const payload = eventData.join("\n").trim();
      eventName = "";
      eventData = [];
      if (payload) consumeEvent(payload, currentEventName);
    };

    const consumeLine = (rawLine: string) => {
      const line = rawLine;
      if (!line) {
        flushEvent();
        return;
      }
      if (line.startsWith(":")) return;
      const separator = line.indexOf(":");
      const field = separator < 0 ? line : line.slice(0, separator);
      let value = separator < 0 ? "" : line.slice(separator + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "event") eventName = value;
      if (field === "data") eventData.push(value);
    };

    const consumePendingLines = (final = false) => {
      let lineStart = 0;
      for (let index = 0; index < pending.length; index += 1) {
        const character = pending[index];
        if (character !== "\r" && character !== "\n") continue;
        if (character === "\r" && index === pending.length - 1 && !final) break;

        consumeLine(pending.slice(lineStart, index));
        if (character === "\r" && pending[index + 1] === "\n") index += 1;
        lineStart = index + 1;
      }
      pending = pending.slice(lineStart);
      if (final && pending) {
        consumeLine(pending);
        pending = "";
      }
    };

    try {
      while (!doneSeen) {
        const result = await readStreamChunkAfterFinish(reader, finishSeen);
        if (result.done) {
          if (!result.timedOut) {
            pending += decoder.decode();
            consumePendingLines(true);
            flushEvent();
          }
          break;
        }
        watchdog.touch();
        pending += decoder.decode(result.value, { stream: true });
        consumePendingLines();
      }
      if (!finishSeen && !doneSeen) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "模型服务响应流在完成标记前已结束",
        });
      }
      const toolCalls = normalizeToolCalls(
        [...streamedToolCalls.entries()]
          .sort(([left], [right]) => left - right)
          .map(([, call]) => ({
            id: call.id,
            function: { name: call.name, arguments: call.arguments },
          })),
      );
      if (!content && !toolCalls.length) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "模型服务未返回消息或工具调用",
        });
      }
      callContext.onEvent?.({
        type: "response.completed",
        model,
        usage,
        finishReason,
        accumulatedCharacters: content.length,
      });
      response.finalize();
      await reader.cancel();
    } catch (error) {
      const streamError =
        error instanceof ConnectorError
          ? error
          : new ConnectorError({
              kind: "invalid_response",
              message: "读取模型服务响应流失败",
              cause: error,
            });
      const normalized = response.fail(streamError);
      try {
        await reader.cancel(normalized);
      } catch {
        // A stream that already failed rejects cancellation with the original error.
      }
      throw normalized;
    } finally {
      watchdog.dispose();
      reader.releaseLock();
    }
    const toolCalls = normalizeToolCalls(
      [...streamedToolCalls.entries()]
        .sort(([left], [right]) => left - right)
        .map(([, call]) => ({
          id: call.id,
          function: { name: call.name, arguments: call.arguments },
        })),
    );
    return {
      content,
      ...(toolCalls.length ? { toolCalls } : {}),
      finishReason,
      model,
      usage,
    };
  }
}

class OpenAICompatibleEmbeddingClient implements EmbeddingClient {
  constructor(private readonly context: ConnectorCreateContext<Settings, Credentials>) {}

  async embed(input: EmbeddingInput, callContext = {}): Promise<EmbeddingOutput> {
    const body: JsonObject = {
      model: input.model ?? this.context.settings.model,
      input: Array.isArray(input.input) ? input.input : input.input,
    };
    if (input.dimensions !== undefined) body.dimensions = input.dimensions;
    if (input.encodingFormat !== undefined) body.encoding_format = input.encodingFormat;
    const response = await this.context.execute(
      embeddingOperation,
      {
        url: joinUrl(this.context.settings.baseUrl, "embeddings"),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      callContext,
      authorization(this.context.credentials.apiKey),
    );
    const data = response.json<OpenAIEmbeddingResponse>();
    const embeddings = data.data?.map((item) => item.embedding).filter(Array.isArray) ?? [];
    if (!embeddings.length) {
      throw new ConnectorError({ kind: "invalid_response", message: "Embedding 服务未返回向量" });
    }
    return {
      embeddings,
      model: data.model,
      usage: data.usage ? { tokens: data.usage.total_tokens } : undefined,
      raw: data as unknown as JsonObject,
    };
  }
}

interface OpenAIChatResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
      tool_calls?: OpenAIToolCall[];
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    /** OpenAI: prompt_tokens_details.cached_tokens; DeepSeek/Qwen compatible: prompt_cache_hit_tokens. */
    prompt_tokens_details?: { cached_tokens?: number };
    prompt_cache_hit_tokens?: number;
  };
}

interface OpenAIChatChunk {
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string | null;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: OpenAIChatResponse["usage"];
}

interface OpenAIToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

function normalizeFinishReason(value: string | null | undefined): ChatFinishReason {
  switch (value?.trim().toLowerCase()) {
    case "stop":
      return "stop";
    case "tool_calls":
    case "function_call":
      return "tool_calls";
    case "length":
    case "max_tokens":
    case "max_output_tokens":
    case "max_completion_tokens":
      return "length";
    case "content_filter":
      return "content_filter";
    case "error":
      return "error";
    default:
      return "unknown";
  }
}

interface OpenAIEmbeddingResponse {
  model?: string;
  data?: Array<{ embedding: number[] }>;
  usage?: { total_tokens?: number };
}

function authorization(apiKey: string): Record<string, string> {
  return { Authorization: `Bearer ${apiKey}` };
}

function openAIMessage(message: ChatInput["messages"][number]): JsonObject {
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content: message.content };
  }
  if (message.role === "assistant") {
    return {
      role: "assistant",
      content: message.content ?? null,
      ...(message.toolCalls?.length
        ? {
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: call.arguments },
            })),
          }
        : {}),
    };
  }
  return { role: message.role, content: message.content };
}

function normalizeToolCalls(value: OpenAIToolCall[] | undefined): ChatToolCall[] {
  return (value ?? []).map((call, index) => {
    const name = call.function?.name?.trim();
    if (!name) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: `模型服务返回了无效的工具调用 ${index + 1}`,
      });
    }
    // Some compatible providers omit tool-call ids; synthesize one so the following tool
    // observation still correlates with its assistant tool call.
    const id = call.id?.trim() || `tool_call_${index + 1}_${crypto.randomUUID().slice(0, 8)}`;
    return { id, name, arguments: call.function?.arguments ?? "{}" };
  });
}

function describeCapabilities(settings: Settings): string {
  const parts: string[] = [];
  if (settings.contextWindowTokens) {
    parts.push(`已配置上下文窗口 ${settings.contextWindowTokens} tokens`);
  }
  parts.push(
    (settings.streamingMode ?? "auto") === "buffered"
      ? "流式模式 buffered（非流式缓冲请求）"
      : "流式模式 auto（SSE 流式）",
  );
  if (typeof settings.recommendedMaxTurns === "number") {
    parts.push(`推荐 Agent 最大轮次 ${settings.recommendedMaxTurns}`);
  }
  return parts.join("，");
}

function chatOutputFromResponse(data: OpenAIChatResponse, includeRaw = false): ChatOutput {
  const choice = data.choices?.[0];
  const message = choice?.message;
  const content = typeof message?.content === "string" ? message.content : "";
  const toolCalls = normalizeToolCalls(message?.tool_calls);
  if (!content && !toolCalls.length) {
    throw new ConnectorError({
      kind: "invalid_response",
      message: "模型服务未返回消息或工具调用",
    });
  }
  return {
    content,
    ...(toolCalls.length ? { toolCalls } : {}),
    finishReason: normalizeFinishReason(choice?.finish_reason),
    model: data.model,
    usage: data.usage ? openAIUsageFromResponse(data.usage) : undefined,
    ...(includeRaw ? { raw: data as unknown as JsonObject } : {}),
  };
}

function openAIUsageFromResponse(
  usage: NonNullable<OpenAIChatResponse["usage"]>,
): NonNullable<ChatOutput["usage"]> {
  const cachedInputTokens =
    usage.prompt_tokens_details?.cached_tokens ?? usage.prompt_cache_hit_tokens;
  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens,
    ...(typeof cachedInputTokens === "number" &&
    Number.isFinite(cachedInputTokens) &&
    cachedInputTokens > 0
      ? { cachedInputTokens }
      : {}),
  };
}

const STREAM_IDLE_TIMEOUT_MS = 180_000;

interface StreamWatchdog {
  signal: AbortSignal;
  touch(): void;
  dispose(): void;
}

/** Aborts a hung model stream when no new bytes arrive within the idle window. */
const STREAM_FINISH_GRACE_MS = 400;

function isUnsupportedStreamOptions(error: unknown): boolean {
  if (!(error instanceof ConnectorError)) return false;
  const status = error.statusCode;
  const rejected = status === 400 || status === 422 || error.kind === "invalid_request";
  return (
    rejected &&
    /stream_options|include_usage|unknown (?:field|parameter)|extra fields|unrecognized/i.test(
      error.message,
    )
  );
}

async function readStreamChunkAfterFinish(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  finishSeen: boolean,
): Promise<
  { done: true; timedOut: boolean } | { done: false; value: Uint8Array; timedOut: false }
> {
  if (!finishSeen) {
    const next = await reader.read();
    return next.done
      ? { done: true, timedOut: false }
      : { done: false, value: next.value, timedOut: false };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const grace = new Promise<{ done: true; timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ done: true, timedOut: true }), STREAM_FINISH_GRACE_MS);
  });
  try {
    const next = await Promise.race([
      reader
        .read()
        .then((result) =>
          result.done
            ? { done: true as const, timedOut: false as const }
            : { done: false as const, value: result.value, timedOut: false as const },
        ),
      grace,
    ]);
    return next;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function createStreamWatchdog(parentSignal?: AbortSignal): StreamWatchdog {
  const controller = new AbortController();
  const forwardAbort = () => controller.abort(parentSignal?.reason);
  if (parentSignal) {
    if (parentSignal.aborted) forwardAbort();
    else parentSignal.addEventListener("abort", forwardAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const touch = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort(new DOMException("模型响应流长时间无响应", "TimeoutError"));
    }, STREAM_IDLE_TIMEOUT_MS);
  };
  touch();
  return {
    signal: controller.signal,
    touch,
    dispose() {
      if (timer) clearTimeout(timer);
      timer = undefined;
      parentSignal?.removeEventListener("abort", forwardAbort);
    },
  };
}

async function readStreamText(
  body: ReadableStream<Uint8Array>,
  onChunk?: () => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      onChunk?.();
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

/** Endpoint paths people paste in place of the base URL (the API root they were told to use). */
const PASTED_ENDPOINT_SUFFIX = /\/(?:chat\/completions|completions|embeddings|models)$/;

/**
 * Joins the API root and an endpoint. A user who pastes a full endpoint such as
 * `https://host/v1/chat/completions` into "Base URL" would otherwise get
 * `.../chat/completions/chat/completions`, which every provider answers with 404.
 * Only a trailing known endpoint segment is removed, so a root that merely contains
 * one of these words earlier in its path is left alone.
 */
function joinUrl(baseUrl: string, path: string): string {
  const root = baseUrl.trim().replace(/\/+$/, "").replace(PASTED_ENDPOINT_SUFFIX, "");
  return `${root}/${path.replace(/^\/+/, "")}`;
}

function providerStreamError(payload: unknown, eventName: string): ConnectorError | undefined {
  if (!isRecord(payload)) {
    if (eventName !== "error") return undefined;
    return new ConnectorError({
      kind: "provider",
      message: `模型服务流式响应失败：${providerErrorText(payload) ?? "未知错误"}`,
      cause: payload,
    });
  }
  const errorPayload = payload.error;
  if ((errorPayload === undefined || errorPayload === null) && eventName !== "error") {
    return undefined;
  }
  const detail = errorPayload ?? payload;
  const message =
    providerErrorText(detail) ?? providerErrorText(payload.message) ?? "模型服务返回了未知错误";
  const providerCode = providerErrorCode(detail) ?? providerErrorCode(payload);
  return new ConnectorError({
    kind: "provider",
    message: `模型服务流式响应失败：${message}`,
    providerCode,
    cause: payload,
  });
}

function providerErrorText(value: unknown): string | undefined {
  if (typeof value === "string") return value.trim().slice(0, 2_000) || undefined;
  if (!isRecord(value)) return undefined;
  for (const key of ["message", "msg", "detail", "error"]) {
    const text = providerErrorText(value[key]);
    if (text) return text;
  }
  return undefined;
}

function providerErrorCode(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  for (const key of ["code", "type"]) {
    const code = value[key];
    if (typeof code === "string" || typeof code === "number") return String(code).slice(0, 300);
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
