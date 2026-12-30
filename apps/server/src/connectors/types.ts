import type {
  JsonObject,
  JsonValue,
  SourceFeedType,
  SourceTimeRange,
} from "@trendpublish/contracts";

export type {
  JsonObject,
  JsonPrimitive,
  JsonValue,
  RequestOverrides,
} from "@trendpublish/contracts";

export type ConnectorCapability = string;

export interface CapabilityToken<TClient> {
  readonly key: ConnectorCapability;
  readonly __client?: TClient;
}

export function defineCapability<TClient>(key: string): CapabilityToken<TClient> {
  return Object.freeze({ key });
}

export interface CallContext {
  signal?: AbortSignal;
  traceId?: string;
  taskId?: string;
  idempotencyKey?: string;
  onEvent?: (event: ConnectorCallEvent) => void;
}

export type ConnectorCallEvent =
  | { type: "response.started"; model?: string }
  | { type: "response.delta"; delta: string; accumulatedCharacters: number }
  | {
      type: "response.tool_delta";
      index: number;
      id?: string;
      name?: string;
      argumentsDelta: string;
      accumulatedArguments: string;
    }
  | {
      type: "response.completed";
      model?: string;
      usage?: ChatOutput["usage"];
      finishReason?: ChatFinishReason;
      accumulatedCharacters: number;
    };

export interface ConnectorOperation {
  name: string;
  capability: ConnectorCapability;
}

export interface ChatToolCall {
  id: string;
  name: string;
  arguments: string;
}

export interface ChatToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonObject;
}

export type ChatFinishReason =
  | "stop"
  | "tool_calls"
  | "length"
  | "content_filter"
  | "error"
  | "unknown";

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content?: string; toolCalls?: ChatToolCall[] }
  | { role: "tool"; toolCallId: string; content: string };

export interface ChatInput {
  messages: ChatMessage[];
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  responseFormat?: "text" | "json";
  tools?: ChatToolDefinition[];
  toolChoice?: "auto" | "required" | "none" | { name: string };
}

export interface ChatOutput {
  content: string;
  toolCalls?: ChatToolCall[];
  finishReason?: ChatFinishReason;
  model?: string;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    /** Input tokens served from the provider prompt cache (subset of inputTokens when reported). */
    cachedInputTokens?: number;
  };
  raw?: JsonValue;
}

/** Advisory model profile used by agent orchestration (context budgeting, diagnostics). */
export interface ChatModelCapabilities {
  /** Total context window (input + output tokens) configured or advertised for the model. */
  contextWindowTokens?: number;
  /** Whether the connection supports native tool/function calling. */
  toolCalling?: boolean;
  /** Whether SSE streaming is available/used for this connection. */
  streaming?: boolean;
  /** Advisory recommended maximum Agent turns for this model. */
  recommendedMaxTurns?: number;
  /** Whether the model is suitable for the multi-turn agent/tool loop. */
  agentic?: boolean;
}

export interface ChatClient {
  complete(input: ChatInput, context?: CallContext): Promise<ChatOutput>;
  /** Optional profile describing model limits; safe to omit for unknown/local models. */
  capabilities?: ChatModelCapabilities;
}

export const ChatCapability = defineCapability<ChatClient>("chat");

export interface EmbeddingInput {
  input: string | string[];
  model?: string;
  dimensions?: number;
  encodingFormat?: "float" | "base64";
}

export interface EmbeddingOutput {
  embeddings: number[][];
  model?: string;
  usage?: { tokens?: number };
  raw?: JsonValue;
}

export interface EmbeddingClient {
  embed(input: EmbeddingInput, context?: CallContext): Promise<EmbeddingOutput>;
}

export const EmbeddingCapability = defineCapability<EmbeddingClient>("embedding");

export interface ImageInput {
  prompt: string;
  model?: string;
  [key: string]: JsonValue | undefined;
}

export interface GeneratedImageItem {
  url?: string;
  base64?: string;
  mimeType?: string;
}

export interface ImageOutput {
  images: GeneratedImageItem[];
  taskId?: string;
  raw?: JsonValue;
}

export type ImageSubmitResult =
  | { status: "completed"; images: GeneratedImageItem[]; taskId?: string; raw?: JsonValue }
  | { status: "pending"; taskId: string; raw?: JsonValue };

export type ImagePollResult =
  | { status: "pending"; taskId: string; raw?: JsonValue }
  | { status: "completed"; taskId: string; images: GeneratedImageItem[]; raw?: JsonValue }
  | { status: "failed"; taskId: string; message: string; raw?: JsonValue };

export interface ImageClient {
  /**
   * One-call image submission. Synchronous providers return `{ status: "completed", images }`;
   * asynchronous providers return `{ status: "pending", taskId }` immediately without polling.
   */
  submit?(input: ImageInput, context?: CallContext): Promise<ImageSubmitResult>;
  /** One-call status check for an asynchronous image task returned by `submit()`. */
  poll?(taskId: string, context?: CallContext): Promise<ImagePollResult>;
  /** Synchronous shorthand for providers that complete in a single HTTP request. */
  generate(input: ImageInput, context?: CallContext): Promise<ImageOutput>;
}

export const ImageCapability = defineCapability<ImageClient>("image");

export interface SourceSearchInput {
  query: string;
  limit?: number;
  timeRange?: SourceTimeRange;
  language?: string;
  includeDomains?: string[];
}

export interface SourceFeedInput {
  feedType: SourceFeedType;
  target: string;
  limit?: number;
  timeRange?: SourceTimeRange;
}

/** A discovery result. Its snippet is never treated as evidence material. */
export interface SourceCandidate {
  id: string;
  title: string;
  url: string;
  snippet?: string;
  publishedAt?: string;
  author?: string;
  score?: number;
  sourceName?: string;
  alreadyCovered?: boolean;
}

export interface SourceDocument {
  id: string;
  mediaType?: "webpage" | "image" | "video" | "audio" | "document";
  title: string;
  content?: string;
  /** Original page HTML for in-call analysis. Callers must not persist or expose it as evidence. */
  rawHtml?: string;
  transcript?: string;
  durationMs?: number;
  url?: string;
  publishedAt?: string;
  author?: string;
  sourceName?: string;
}

export interface SourceSearchClient {
  search(input: SourceSearchInput, context?: CallContext): Promise<SourceCandidate[]>;
}

export const SourceSearchCapability = defineCapability<SourceSearchClient>("source-search");

export interface SourceFeedClient {
  list(input: SourceFeedInput, context?: CallContext): Promise<SourceCandidate[]>;
}

export const SourceFeedCapability = defineCapability<SourceFeedClient>("source-feed");

export interface SourceFetchClient {
  fetch(url: string, context?: CallContext): Promise<SourceDocument[]>;
}

export const SourceFetchCapability = defineCapability<SourceFetchClient>("source-fetch");

export interface AudioTranscribeInput {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
  language?: string;
  prompt?: string;
}

export interface AudioTranscribeOutput {
  text: string;
  language?: string;
  durationMs?: number;
}

export interface AudioTranscribeClient {
  transcribe(input: AudioTranscribeInput, context?: CallContext): Promise<AudioTranscribeOutput>;
}

export const AudioTranscribeCapability =
  defineCapability<AudioTranscribeClient>("audio-transcribe");

export interface NotificationInput {
  title: string;
  content: string;
  level?: "active" | "timeSensitive" | "passive";
  url?: string;
  extras?: JsonObject;
}

export interface NotificationOutput {
  accepted: boolean;
  requestId?: string;
  raw?: JsonValue;
}

export interface NotificationClient {
  send(input: NotificationInput, context?: CallContext): Promise<NotificationOutput>;
}

export const NotificationCapability = defineCapability<NotificationClient>("notification");
