import { z } from "zod";
import { ConnectorError, ConnectorOutcome } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import type {
  CallContext,
  ChatClient,
  ChatFinishReason,
  ChatInput,
  ChatOutput,
  ChatToolCall,
  EmbeddingClient,
  EmbeddingInput,
  EmbeddingOutput,
  JsonObject,
  JsonValue,
} from "../types.ts";

const DEFAULT_GEMINI_API_HOST = "https://generativelanguage.googleapis.com";
const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

const settingsSchema = z.object({
  apiHost: z.string().url().default(DEFAULT_GEMINI_API_HOST),
  model: z.string().min(1).default(DEFAULT_GEMINI_MODEL),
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

export const geminiConnector = defineConnector({
  id: "gemini",
  version: 1,
  displayName: "Google Gemini",
  description:
    "Google Gemini 官方 API（支持 Google AI Studio 免费密钥、Tool Calling 与 Embeddings）。",
  category: ConnectorCategory.Model,
  group: "对话与向量模型",
  capabilities: ["chat", "tool-calling", "embedding"],
  settingsSchema,
  credentialsSchema,
  fields: [
    {
      key: "apiKey",
      location: "credentials",
      label: "API Key",
      input: "password",
      required: true,
      placeholder: "AIza...",
      description: "从 Google AI Studio 获取的 Gemini API Key（支持免费层级）。",
      order: 10,
    },
    {
      key: "model",
      location: "settings",
      label: "默认模型",
      input: "text",
      required: true,
      defaultValue: DEFAULT_GEMINI_MODEL,
      placeholder: DEFAULT_GEMINI_MODEL,
      description: "常用模型：gemini-2.5-flash、gemini-2.5-flash-lite、gemini-2.5-pro。",
      order: 20,
    },
    {
      key: "apiHost",
      location: "settings",
      label: "API 地址",
      input: "url",
      required: true,
      defaultValue: DEFAULT_GEMINI_API_HOST,
      placeholder: DEFAULT_GEMINI_API_HOST,
      description: "默认直连 Google Gemini 官方接口；使用反代或中转时可替换为自定义地址。",
      order: 30,
    },
  ],
  requestOverrides: true,
  create(context) {
    return {
      chat: new GeminiChatClient(context),
      embedding: new GeminiEmbeddingClient(context),
    };
  },
  async check(context, signal) {
    await context.execute(
      checkOperation,
      { url: `${geminiBaseUrl(context.settings.apiHost)}/models?pageSize=1`, method: "GET" },
      { signal },
      authorization(context.credentials.apiKey),
    );
    return "连接成功，Google Gemini 服务可访问";
  },
});

class GeminiChatClient implements ChatClient {
  constructor(private readonly context: ConnectorCreateContext<Settings, Credentials>) {}

  async complete(input: ChatInput, callContext: CallContext = {}): Promise<ChatOutput> {
    const requestedModel = (input.model ?? this.context.settings.model).trim();
    const modelResource = encodeModelResource(requestedModel);
    const body = buildChatBody(input);

    if (callContext.onEvent) {
      return await this.completeStreaming(modelResource, requestedModel, body, callContext);
    }

    const response = await this.context.execute(
      chatOperation,
      {
        url: `${geminiBaseUrl(this.context.settings.apiHost)}/${modelResource}:generateContent`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      callContext,
      authorization(this.context.credentials.apiKey),
    );
    const data = response.json<GeminiGenerateContentResponse>();
    const providerError = geminiProviderError(data);
    if (providerError) throw providerError;

    const candidate = data.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    let content = "";
    const toolCalls: ChatToolCall[] = [];
    for (const part of parts) {
      if (part.thought) continue;
      if (typeof part.text === "string") content += part.text;
      if (part.functionCall) {
        toolCalls.push(normalizeFunctionCall(part.functionCall, toolCalls.length));
      }
    }

    if (!content && !toolCalls.length) {
      const blockReason = data.promptFeedback?.blockReason;
      if (blockReason) {
        throw new ConnectorError({
          kind: "provider",
          message: `Gemini 拦截了请求（${blockReason}）`,
          providerCode: blockReason,
        });
      }
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Gemini 未返回消息或工具调用",
      });
    }

    return {
      content,
      ...(toolCalls.length ? { toolCalls } : {}),
      finishReason: normalizeFinishReason(candidate?.finishReason, toolCalls.length > 0),
      model: data.modelVersion ?? requestedModel,
      usage: normalizeUsage(data.usageMetadata),
      raw: data as unknown as JsonObject,
    };
  }

  private async completeStreaming(
    modelResource: string,
    requestedModel: string,
    body: JsonObject,
    callContext: CallContext,
  ): Promise<ChatOutput> {
    const watchdog = createGeminiStreamWatchdog(callContext.signal);
    let response: Awaited<ReturnType<typeof this.context.executeStream>>;
    try {
      response = await this.context.executeStream(
        chatOperation,
        {
          url: `${geminiBaseUrl(this.context.settings.apiHost)}/${modelResource}:streamGenerateContent?alt=sse`,
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
          body: JSON.stringify(body),
        },
        { ...callContext, signal: watchdog.signal },
        authorization(this.context.credentials.apiKey),
      );
    } catch (error) {
      watchdog.dispose();
      throw error;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    let content = "";
    let model: string | undefined = requestedModel;
    let usage: ChatOutput["usage"];
    let providerFinishReason: string | undefined;
    let blockReason: string | undefined;
    const toolCalls: ChatToolCall[] = [];
    let started = false;
    let eventName = "";
    let eventData: string[] = [];

    const consumeEvent = (payload: string, currentEventName: string) => {
      if (!payload || payload === "[DONE]") return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload) as unknown;
      } catch (cause) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "Gemini 返回了无效的 SSE 数据",
          cause,
        });
      }
      const providerError = geminiStreamError(parsed, currentEventName);
      if (providerError) throw providerError;
      if (!isRecord(parsed)) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "Gemini 返回了无效的 SSE 数据",
        });
      }
      const chunk = parsed as GeminiGenerateContentResponse;
      model = chunk.modelVersion ?? model;
      if (!started) {
        started = true;
        callContext.onEvent?.({ type: "response.started", model });
      }
      if (chunk.promptFeedback?.blockReason) {
        blockReason = chunk.promptFeedback.blockReason;
      }
      const candidate = chunk.candidates?.[0];
      for (const part of candidate?.content?.parts ?? []) {
        if (part.thought) continue;
        if (typeof part.text === "string" && part.text) {
          content += part.text;
          callContext.onEvent?.({
            type: "response.delta",
            delta: part.text,
            accumulatedCharacters: content.length,
          });
        }
        if (part.functionCall) {
          const index = toolCalls.length;
          const normalized = normalizeFunctionCall(part.functionCall, index);
          toolCalls.push(normalized);
          callContext.onEvent?.({
            type: "response.tool_delta",
            index,
            id: normalized.id,
            name: normalized.name,
            argumentsDelta: normalized.arguments,
            accumulatedArguments: normalized.arguments,
          });
        }
      }
      if (typeof candidate?.finishReason === "string" && candidate.finishReason.trim()) {
        providerFinishReason = candidate.finishReason;
      }
      const nextUsage = normalizeUsage(chunk.usageMetadata);
      if (nextUsage) usage = nextUsage;
    };

    const flushEvent = () => {
      const currentEventName = eventName;
      const payload = eventData.join("\n").trim();
      eventName = "";
      eventData = [];
      if (payload) consumeEvent(payload, currentEventName);
    };

    const consumeLine = (rawLine: string) => {
      if (!rawLine) {
        flushEvent();
        return;
      }
      if (rawLine.startsWith(":")) return;
      const separator = rawLine.indexOf(":");
      const field = separator < 0 ? rawLine : rawLine.slice(0, separator);
      let value = separator < 0 ? "" : rawLine.slice(separator + 1);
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

    let finishReason: ChatFinishReason = "unknown";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          pending += decoder.decode();
          consumePendingLines(true);
          flushEvent();
          break;
        }
        watchdog.touch();
        pending += decoder.decode(value, { stream: true });
        consumePendingLines();
      }
      if (!providerFinishReason) {
        if (blockReason) {
          throw new ConnectorError({
            kind: "provider",
            message: `Gemini 拦截了请求（${blockReason}）`,
            providerCode: blockReason,
          });
        }
        throw new ConnectorError({
          kind: "invalid_response",
          message: "Gemini 响应流在完成标记前已结束",
        });
      }
      if (!content && !toolCalls.length) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "Gemini 未返回消息或工具调用",
        });
      }
      finishReason = normalizeFinishReason(providerFinishReason, toolCalls.length > 0);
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
      const timedOut =
        watchdog.signal.aborted &&
        watchdog.signal.reason instanceof DOMException &&
        watchdog.signal.reason.name === "TimeoutError";
      const streamError =
        error instanceof ConnectorError
          ? error
          : timedOut
            ? new ConnectorError({
                kind: "timeout",
                message: "Gemini 响应流长时间无响应",
                retryable: true,
                outcome: ConnectorOutcome.Unknown,
                cause: error,
              })
            : new ConnectorError({
                kind: "invalid_response",
                message: "读取 Gemini 响应流失败",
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

    return {
      content,
      ...(toolCalls.length ? { toolCalls } : {}),
      finishReason,
      model,
      usage,
    };
  }
}

class GeminiEmbeddingClient implements EmbeddingClient {
  constructor(private readonly context: ConnectorCreateContext<Settings, Credentials>) {}

  async embed(input: EmbeddingInput, callContext: CallContext = {}): Promise<EmbeddingOutput> {
    const requestedModel = (input.model ?? this.context.settings.model).trim();
    const modelResource = normalizeModelResource(requestedModel);
    const encodedModelResource = encodeModelResource(requestedModel);

    if (typeof input.input === "string") {
      const body: JsonObject = {
        model: modelResource,
        content: { parts: [{ text: input.input }] },
      };
      if (input.dimensions !== undefined) body.outputDimensionality = input.dimensions;
      const response = await this.context.execute(
        embeddingOperation,
        {
          url: `${geminiBaseUrl(this.context.settings.apiHost)}/${encodedModelResource}:embedContent`,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        callContext,
        authorization(this.context.credentials.apiKey),
      );
      const data = response.json<GeminiEmbedContentResponse>();
      const values = data.embedding?.values;
      if (!Array.isArray(values) || !values.length) {
        throw new ConnectorError({
          kind: "invalid_response",
          message: "Gemini Embedding 服务未返回向量",
        });
      }
      return {
        embeddings: [values],
        model: requestedModel,
        raw: data as unknown as JsonObject,
      };
    }

    if (!input.input.length) {
      throw new ConnectorError({
        kind: "invalid_request",
        message: "Gemini Embedding 输入列表不能为空",
      });
    }

    const body: JsonObject = {
      requests: input.input.map((text) => ({
        model: modelResource,
        content: { parts: [{ text }] },
        ...(input.dimensions !== undefined ? { outputDimensionality: input.dimensions } : {}),
      })),
    };
    const response = await this.context.execute(
      embeddingOperation,
      {
        url: `${geminiBaseUrl(this.context.settings.apiHost)}/${encodedModelResource}:batchEmbedContents`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      callContext,
      authorization(this.context.credentials.apiKey),
    );
    const data = response.json<GeminiBatchEmbedContentsResponse>();
    const embeddings = (data.embeddings ?? [])
      .map((item) => item.values)
      .filter((values): values is number[] => Array.isArray(values) && values.length > 0);
    if (!embeddings.length) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Gemini Embedding 服务未返回向量",
      });
    }
    return {
      embeddings,
      model: requestedModel,
      raw: data as unknown as JsonObject,
    };
  }
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  functionCall?: GeminiFunctionCall;
}

interface GeminiFunctionCall {
  id?: string;
  name?: string;
  args?: JsonObject;
}

interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
  /** Present when a cached content prefix was reused. */
  cachedContentTokenCount?: number;
}

interface GeminiGenerateContentResponse {
  modelVersion?: string;
  candidates?: Array<{
    content?: { role?: string; parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: GeminiUsageMetadata;
  error?: unknown;
}

interface GeminiEmbedContentResponse {
  embedding?: { values?: number[] };
}

interface GeminiBatchEmbedContentsResponse {
  embeddings?: Array<{ values?: number[] }>;
}

interface GeminiRequestContent {
  role: "user" | "model";
  parts: JsonObject[];
}

function buildChatBody(input: ChatInput): JsonObject {
  const systemTexts: string[] = [];
  const contents: GeminiRequestContent[] = [];
  const toolNamesById = new Map<string, string>();

  const pushTurn = (role: "user" | "model", parts: JsonObject[]) => {
    if (!parts.length) return;
    const last = contents.at(-1);
    if (last && last.role === role) {
      last.parts.push(...parts);
    } else {
      contents.push({ role, parts });
    }
  };

  for (const message of input.messages) {
    if (message.role === "tool") {
      const name = toolNamesById.get(message.toolCallId) ?? "tool";
      pushTurn("user", [
        {
          functionResponse: {
            ...(message.toolCallId ? { id: message.toolCallId } : {}),
            name,
            response: parseToolResponse(message.content),
          },
        },
      ]);
      continue;
    }
    if (message.role === "assistant") {
      const parts: JsonObject[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const call of message.toolCalls ?? []) {
        toolNamesById.set(call.id, call.name);
        parts.push({
          functionCall: {
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            args: parseToolArguments(call.arguments),
          },
        });
      }
      pushTurn("model", parts);
      continue;
    }
    if (message.role === "system") {
      if (message.content) systemTexts.push(message.content);
      continue;
    }
    pushTurn("user", [{ text: message.content }]);
  }

  if (!contents.length) {
    throw new ConnectorError({
      kind: "invalid_request",
      message: "Gemini 对话请求至少需要一条非系统消息",
    });
  }

  const body: JsonObject = {
    contents: contents as unknown as JsonValue,
  };
  if (systemTexts.length) {
    body.systemInstruction = {
      parts: [{ text: systemTexts.join("\n\n") }],
    };
  }

  const generationConfig: JsonObject = {};
  if (input.temperature !== undefined) generationConfig.temperature = input.temperature;
  if (input.topP !== undefined) generationConfig.topP = input.topP;
  if (input.maxTokens !== undefined) generationConfig.maxOutputTokens = input.maxTokens;
  if (input.responseFormat === "json") generationConfig.responseMimeType = "application/json";
  if (Object.keys(generationConfig).length) {
    body.generationConfig = generationConfig;
  }

  if (input.tools?.length) {
    body.tools = [
      {
        functionDeclarations: input.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parametersJsonSchema: tool.inputSchema,
        })),
      },
    ];
    body.toolConfig = {
      functionCallingConfig: buildFunctionCallingConfig(input.toolChoice),
    };
  }

  return body;
}

function buildFunctionCallingConfig(choice: ChatInput["toolChoice"]): JsonObject {
  if (typeof choice === "object") {
    return { mode: "ANY", allowedFunctionNames: [choice.name] };
  }
  switch (choice) {
    case "none":
      return { mode: "NONE" };
    case "required":
      return { mode: "ANY" };
    case "auto":
    case undefined:
      return { mode: "AUTO" };
  }
}

function parseToolArguments(raw: string): JsonObject {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (isRecord(parsed)) return parsed as JsonObject;
    return { value: parsed as JsonValue };
  } catch {
    return { raw };
  }
}

function parseToolResponse(raw: string): JsonObject {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (isRecord(parsed)) return parsed as JsonObject;
    return { result: parsed as JsonValue };
  } catch {
    return { result: raw };
  }
}

function normalizeFunctionCall(call: GeminiFunctionCall, index: number): ChatToolCall {
  const name = call.name?.trim();
  if (!name) {
    throw new ConnectorError({
      kind: "invalid_response",
      message: `Gemini 返回了无效的工具调用 ${index + 1}`,
    });
  }
  const id = call.id?.trim() || `gemini-call-${index + 1}`;
  return {
    id,
    name,
    arguments: JSON.stringify(call.args ?? {}),
  };
}

function normalizeFinishReason(value: string | undefined, hasToolCalls: boolean): ChatFinishReason {
  const normalized = value?.trim().toUpperCase();
  if (hasToolCalls && (!normalized || normalized === "STOP")) {
    return "tool_calls";
  }
  switch (normalized) {
    case "STOP":
      return "stop";
    case "MAX_TOKENS":
      return "length";
    case "SAFETY":
    case "RECITATION":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
    case "IMAGE_SAFETY":
      return "content_filter";
    case "MALFORMED_FUNCTION_CALL":
    case "UNEXPECTED_TOOL_CALL":
      return "error";
    default:
      return "unknown";
  }
}

function normalizeUsage(metadata: GeminiUsageMetadata | undefined): ChatOutput["usage"] {
  if (!metadata) return undefined;
  const cachedInputTokens = metadata.cachedContentTokenCount;
  return {
    inputTokens: metadata.promptTokenCount,
    outputTokens: metadata.candidatesTokenCount,
    totalTokens: metadata.totalTokenCount,
    ...(typeof cachedInputTokens === "number" &&
    Number.isFinite(cachedInputTokens) &&
    cachedInputTokens > 0
      ? { cachedInputTokens }
      : {}),
  };
}

const GEMINI_STREAM_IDLE_TIMEOUT_MS = 180_000;

function createGeminiStreamWatchdog(parentSignal?: AbortSignal): {
  signal: AbortSignal;
  touch(): void;
  dispose(): void;
} {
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
      controller.abort(new DOMException("Gemini 响应流长时间无响应", "TimeoutError"));
    }, GEMINI_STREAM_IDLE_TIMEOUT_MS);
    timer.unref?.();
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

function geminiBaseUrl(apiHost: string): string {
  const trimmed = apiHost.replace(/\/+$/, "");
  return /\/v1(?:beta|alpha)?$/i.test(trimmed) ? trimmed : `${trimmed}/v1beta`;
}

function normalizeModelResource(model: string): string {
  const trimmed = model.trim().replace(/^\/+/, "");
  if (!trimmed) {
    throw new ConnectorError({ kind: "invalid_request", message: "Gemini 模型名称不能为空" });
  }
  return trimmed.startsWith("models/") ? trimmed : `models/${trimmed}`;
}

function encodeModelResource(model: string): string {
  const resource = normalizeModelResource(model);
  const modelId = resource.slice("models/".length);
  return `models/${encodeURIComponent(modelId)}`;
}

function authorization(apiKey: string): Record<string, string> {
  return { "x-goog-api-key": apiKey };
}

function geminiProviderError(payload: unknown): ConnectorError | undefined {
  if (!isRecord(payload) || payload.error === undefined || payload.error === null) {
    return undefined;
  }
  return geminiStreamError(payload, "");
}

function geminiStreamError(payload: unknown, eventName: string): ConnectorError | undefined {
  if (!isRecord(payload)) {
    if (eventName !== "error") return undefined;
    return new ConnectorError({
      kind: "provider",
      message: `Gemini 响应失败：${providerErrorText(payload) ?? "未知错误"}`,
      cause: payload,
    });
  }
  const errorPayload = payload.error;
  if ((errorPayload === undefined || errorPayload === null) && eventName !== "error") {
    return undefined;
  }
  const detail = errorPayload ?? payload;
  const message =
    providerErrorText(detail) ?? providerErrorText(payload.message) ?? "Gemini 返回了未知错误";
  const providerCode = providerErrorCode(detail) ?? providerErrorCode(payload);
  return new ConnectorError({
    kind: "provider",
    message: `Gemini 响应失败：${message}`,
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
  for (const key of ["status", "code", "type"]) {
    const code = value[key];
    if (typeof code === "string" || typeof code === "number") return String(code).slice(0, 300);
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
