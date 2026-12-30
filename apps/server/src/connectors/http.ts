import {
  ConnectorError,
  ConnectorOutcome,
  connectorErrorFromStatus,
  describeConnectorError,
} from "./errors.ts";
import type {
  CallContext,
  ConnectorOperation,
  JsonObject,
  JsonValue,
  RequestOverrides,
} from "./types.ts";
import {
  createPinnedLookup,
  isPublicHttpUrl,
  resolvePublicHttpUrl,
  type HostLookup,
  type ResolvedPublicHttpUrl,
} from "./url-policy.ts";
import { redactUrlPathSecrets } from "../shared/utils/security/redact.ts";

/** Default buffered response limit for source, PDF and audio fetch operations. */
export const SOURCE_RESPONSE_MAX_BYTES = 25 * 1024 * 1024;

const OPERATION_RESPONSE_MAX_BYTES: Record<string, number> = {
  "source-fetch": SOURCE_RESPONSE_MAX_BYTES,
  "source-feed": SOURCE_RESPONSE_MAX_BYTES,
  "source-search": SOURCE_RESPONSE_MAX_BYTES,
  "audio-transcribe": SOURCE_RESPONSE_MAX_BYTES,
};

export function responseByteLimitForOperation(operation: ConnectorOperation): number | undefined {
  return OPERATION_RESPONSE_MAX_BYTES[operation.capability];
}

export interface HttpRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
}

export class HttpResponse {
  constructor(
    readonly status: number,
    readonly headers: Headers,
    private readonly bytes: Uint8Array,
    readonly statusText = "",
  ) {}
  get ok(): boolean {
    return this.status >= 200 && this.status < 300;
  }

  text(): string {
    return new TextDecoder().decode(this.bytes);
  }

  json<T = JsonValue>(): T {
    const text = this.text();
    if (!text.trim()) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch (cause) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "外部服务返回了无效 JSON",
        cause,
      });
    }
  }

  arrayBuffer(): ArrayBuffer {
    return this.bytes.slice().buffer as ArrayBuffer;
  }
}

export interface TransportContext {
  signal?: AbortSignal;
  traceId?: string;
  /** Maximum accepted buffered response body size; aborts reading early when exceeded. */
  maxResponseBytes?: number;
}

export interface HttpTransport {
  send(request: HttpRequest, context: TransportContext): Promise<HttpResponse>;
  stream?(request: HttpRequest, context: TransportContext): Promise<HttpStreamResponse>;
}

interface BufferedBodyResponse {
  headers: Headers;
  body?: ReadableStream<Uint8Array> | null;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function responseTooLargeError(maxBytes: number): ConnectorError {
  return new ConnectorError({
    kind: "invalid_response",
    message: `外部服务响应体过大，超过大小上限（${maxBytes} 字节）`,
  });
}

/**
 * Reads a buffered response body while enforcing an optional byte cap. Content-Length is checked
 * before reading and streamed chunks are counted so oversized responses are cancelled early
 * instead of being buffered without bound.
 */
export async function readBoundedResponseBytes(
  response: BufferedBodyResponse,
  maxBytes?: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (maxBytes !== undefined) {
    const declared = response.headers.get("content-length");
    if (declared) {
      const length = Number(declared);
      if (Number.isFinite(length) && length > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw responseTooLargeError(maxBytes);
      }
    }
  }
  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (maxBytes !== undefined && bytes.byteLength > maxBytes) {
      throw responseTooLargeError(maxBytes);
    }
    return bytes;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const chunk = await readStreamChunk(reader, signal);
      if (chunk.done) break;
      if (!chunk.value?.byteLength) continue;
      total += chunk.value.byteLength;
      if (maxBytes !== undefined && total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw responseTooLargeError(maxBytes);
      }
      chunks.push(chunk.value);
    }
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  if (!chunks.length) return new Uint8Array(0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function readStreamChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal?: AbortSignal,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (!signal) return reader.read();
  if (signal.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    reader.read().then(
      (result) => {
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

export type ProxyTransportFactory = (proxyUrl: string) => HttpTransport;

export class HttpStreamResponse {
  constructor(
    readonly status: number,
    readonly headers: Headers,
    readonly body: ReadableStream<Uint8Array>,
    readonly statusText = "",
    private readonly semanticOutcome?: HttpStreamSemanticOutcome,
  ) {}

  /**
   * Confirms that the consumer parsed and validated the whole response successfully.
   * Transport EOF alone is not enough to complete a streamed connector operation.
   */
  finalize(): void {
    this.semanticOutcome?.finalize();
  }

  /**
   * Rejects a stream after protocol or provider validation and returns the contextual error
   * that the consumer must throw.
   */
  fail(error: unknown): ConnectorError {
    return this.semanticOutcome?.fail(error) ?? normalizeStreamReadError(error);
  }
}

interface HttpStreamSemanticOutcome {
  finalize(): void;
  fail(error: unknown): ConnectorError;
}

type HttpFetcher = (input: string, init?: RequestInit) => Promise<Response>;

type ReleaseFetcher = () => Promise<void>;

const noopRelease: ReleaseFetcher = async () => {};

interface FetchResult {
  response: Response;
  release: ReleaseFetcher;
}

export class FetchHttpTransport implements HttpTransport {
  private defaultFetcher?: Promise<EnvironmentAwareFetcher>;

  constructor(
    private readonly fetcher?: HttpFetcher,
    /** 缓冲请求默认超时，防止外部服务挂起无限阻塞任务；流式响应不受此限制。 */
    private readonly timeoutMs = 120_000,
    /** Optional DNS resolver override for public URL validation (tests). */
    private readonly publicUrlLookup?: HostLookup,
  ) {}

  private resolveFetcher(): Promise<EnvironmentAwareFetcher> {
    return (this.defaultFetcher ??= createEnvironmentAwareFetcher());
  }

  async send(request: HttpRequest, context: TransportContext): Promise<HttpResponse> {
    const { response, release } = await this.fetch(request, {
      signal: this.withTimeout(context.signal),
      traceId: context.traceId,
    });

    try {
      const result = new HttpResponse(
        response.status,
        response.headers,
        await readBoundedResponseBytes(response, context.maxResponseBytes),
        response.statusText,
      );
      if (!result.ok) {
        const detail = redactHttpDetail(result.text().trim()).slice(0, 4_000);
        const requestId = responseRequestId(result.headers);
        const statusLabel = [result.status, result.statusText].filter(Boolean).join(" ");
        const error = connectorErrorFromStatus(
          result.status,
          [
            `外部服务返回 HTTP ${statusLabel}`,
            `请求：${(request.method ?? "GET").toUpperCase()} ${safeRequestUrl(request.url)}`,
            ...(requestId ? [`请求 ID：${requestId}`] : []),
            ...(detail ? [`响应：${detail}`] : []),
          ].join("\n"),
        );
        throw error.withContext({ requestId });
      }
      return result;
    } finally {
      await release();
    }
  }

  async stream(request: HttpRequest, context: TransportContext): Promise<HttpStreamResponse> {
    const { response, release } = await this.fetch(request, context);
    if (!response.ok) {
      try {
        const bytes = await readBoundedResponseBytes(response, 1 * 1024 * 1024);
        throw httpStatusError(
          request,
          new HttpResponse(response.status, response.headers, bytes, response.statusText),
        );
      } finally {
        await release();
      }
    }
    if (!response.body) {
      await release();
      throw new ConnectorError({
        kind: "invalid_response",
        message: "外部服务没有返回可读取的响应流",
      });
    }
    return new HttpStreamResponse(
      response.status,
      response.headers,
      release === noopRelease ? response.body : releaseBodyOnClose(response.body, release),
      response.statusText,
    );
  }

  private async fetch(request: HttpRequest, context: TransportContext): Promise<FetchResult> {
    const enforcePublicRedirects = isPublicHttpUrl(request.url);
    const maxRedirects = 5;
    let currentUrl = request.url;
    let method = request.method ?? "GET";
    let headers = request.headers;
    let body = request.body;

    try {
      const injectedFetcher = this.fetcher;
      const outbound = injectedFetcher ? undefined : await this.resolveFetcher();
      const fetcher = injectedFetcher ?? outbound!.fetch;
      // Direct (non-proxy) default fetches pin public hosts to the validated DNS answers so a
      // second lookup cannot rebind the socket to a private address. Proxy or injected fetchers
      // still resolve and validate every hop, and the proxy path performs its own connection.
      const usePinnedDirect = !injectedFetcher && outbound?.kind === "direct";
      let target: ResolvedPublicHttpUrl | undefined;
      // Literal-private hosts stay allowed for explicitly configured local connectors, but any
      // public-looking URL must also resolve only to public addresses (blocks DNS rebinding and
      // nip.io-style metadata access) on the initial request and every redirect hop.
      if (enforcePublicRedirects) {
        target = await resolvePublicHttpUrl(currentUrl, this.publicUrlLookup);
      }
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        const init: RequestInit = {
          method,
          headers,
          body,
          signal: context.signal,
          ...(enforcePublicRedirects ? { redirect: "manual" as const } : {}),
        };
        let response: Response;
        let release: ReleaseFetcher = noopRelease;
        if (usePinnedDirect && target) {
          const fetched = await fetchValidatedPublicUrl(target, init);
          response = fetched.response;
          release = fetched.release;
        } else {
          response = await fetcher(currentUrl, init);
        }
        if (!enforcePublicRedirects || response.status < 300 || response.status >= 400) {
          return { response, release };
        }
        const location = response.headers.get("location");
        if (!location) return { response, release };
        await response.body?.cancel().catch(() => undefined);
        await release();
        if (hop === maxRedirects) {
          throw new ConnectorError({
            kind: "invalid_response",
            message: "外部服务重定向次数过多",
          });
        }
        const nextUrl = new URL(location, currentUrl).toString();
        const nextTarget = await resolvePublicHttpUrl(nextUrl, this.publicUrlLookup);
        if (new URL(nextUrl).origin !== new URL(currentUrl).origin && headers) {
          const nextHeaders = { ...headers };
          for (const key of Object.keys(nextHeaders)) {
            if (key.toLowerCase() === "authorization" || key.toLowerCase() === "cookie") {
              delete nextHeaders[key];
            }
          }
          headers = nextHeaders;
        }
        if (
          response.status === 303 ||
          ((response.status === 301 || response.status === 302) && method === "POST")
        ) {
          method = "GET";
          body = undefined;
        }
        currentUrl = nextUrl;
        target = nextTarget;
      }
      throw new ConnectorError({
        kind: "invalid_response",
        message: "外部服务重定向次数过多",
      });
    } catch (cause) {
      if (cause instanceof ConnectorError) throw cause;
      const timedOut =
        context.signal?.aborted &&
        (context.signal.reason instanceof DOMException
          ? context.signal.reason.name === "TimeoutError"
          : false);
      throw new ConnectorError({
        kind: timedOut ? "timeout" : "network",
        message: transportFailureMessage(
          timedOut ? "外部服务请求超时" : "无法连接外部服务",
          request,
          cause,
        ),
        retryable: true,
        outcome: ConnectorOutcome.Unknown,
        cause,
      });
    }
  }

  private withTimeout(signal?: AbortSignal): AbortSignal | undefined {
    if (this.timeoutMs <= 0) return signal;
    const timeout = AbortSignal.timeout(this.timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }
}

function releaseBodyOnClose(
  body: ReadableStream<Uint8Array>,
  release: ReleaseFetcher,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let released = false;
  const releaseOnce = async () => {
    if (released) return;
    released = true;
    await release().catch(() => undefined);
  };
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            await releaseOnce();
            controller.close();
            return;
          }
          controller.enqueue(chunk.value);
        } catch (error) {
          await releaseOnce();
          controller.error(error);
        }
      },
      async cancel(reason) {
        try {
          await reader.cancel(reason);
        } finally {
          await releaseOnce();
        }
      },
    },
    { highWaterMark: 0 },
  );
}

const undiciModuleName = "undici";

interface UndiciProxyModule {
  ProxyAgent: new (uri: string) => {
    close(): Promise<void>;
  };
  EnvHttpProxyAgent: new (options?: {
    httpProxy?: string;
    httpsProxy?: string;
    noProxy?: string;
  }) => {
    close(): Promise<void>;
  };
  fetch(
    input: string,
    init: RequestInit & { dispatcher: unknown },
  ): Promise<{
    status: number;
    statusText: string;
    headers: Headers;
    body?: ReadableStream<Uint8Array> | null;
    arrayBuffer(): Promise<ArrayBuffer>;
  }>;
}

interface UndiciAgent {
  close(): Promise<void>;
  destroy(): Promise<void>;
}

interface UndiciModule extends UndiciProxyModule {
  Agent: new (options?: { connect?: { lookup?: unknown } }) => UndiciAgent;
}

interface EnvironmentAwareFetcher {
  kind: "proxy" | "direct";
  fetch: HttpFetcher;
}

let sharedEnvironmentAwareFetcher:
  | { key: string; promise: Promise<EnvironmentAwareFetcher> }
  | undefined;

/**
 * When the deployment sits behind an outbound HTTP proxy (common for China-hosted servers reaching
 * OpenAI-compatible models or Jina), Node's built-in fetch ignores HTTPS_PROXY unless the process
 * was started with NODE_USE_ENV_PROXY. Resolve standard proxy env vars explicitly so every
 * connector (buffered and streaming) routes through the configured proxy.
 */
function createEnvironmentAwareFetcher(): Promise<EnvironmentAwareFetcher> {
  const proxy = resolveProxyEnvironment();
  const key = JSON.stringify(proxy);
  if (sharedEnvironmentAwareFetcher?.key !== key) {
    sharedEnvironmentAwareFetcher = { key, promise: buildEnvironmentAwareFetcher(proxy) };
  }
  return sharedEnvironmentAwareFetcher.promise;
}

async function buildEnvironmentAwareFetcher(
  proxy: ProxyEnvironmentOptions | null,
): Promise<EnvironmentAwareFetcher> {
  if (!proxy) return { kind: "direct", fetch: (input, init) => fetch(input, init) };
  try {
    const module = (await import(undiciModuleName)) as unknown as UndiciProxyModule;
    const dispatcher = new module.EnvHttpProxyAgent(proxy);
    return {
      kind: "proxy",
      fetch: (input, init) =>
        module.fetch(input, { ...init, dispatcher }) as unknown as Promise<Response>,
    };
  } catch {
    return { kind: "direct", fetch: (input, init) => fetch(input, init) };
  }
}

export interface PublicFetchResult {
  response: Response;
  /** Releases the request-scoped pinned dispatcher. Call after the response body is consumed. */
  release: ReleaseFetcher;
}

/**
 * Executes a request whose URL and DNS answers were already validated by
 * `resolvePublicHttpUrl`. In proxy mode the proxy fetch is used (still validated); in direct mode
 * an undici Agent pins the TCP/TLS connection to the validated IPs via a fixed lookup while
 * keeping the original hostname for Host and SNI.
 */
export async function fetchValidatedPublicUrl(
  target: ResolvedPublicHttpUrl,
  init: RequestInit = {},
): Promise<PublicFetchResult> {
  const outbound = await createEnvironmentAwareFetcher();
  if (outbound.kind === "proxy") {
    const response = await outbound.fetch(target.url.toString(), init);
    return { response, release: noopRelease };
  }
  const dispatcher = await createPinnedDispatcher(target.hostname, target.addresses);
  try {
    const response = await dispatcher.fetch(target.url.toString(), init);
    let released = false;
    const release: ReleaseFetcher = async () => {
      if (released) return;
      released = true;
      await dispatcher.destroy();
    };
    return { response, release };
  } catch (error) {
    await dispatcher.destroy().catch(() => undefined);
    throw error;
  }
}

interface PinnedDispatcher {
  fetch(input: string, init?: RequestInit): Promise<Response>;
  destroy(): Promise<void>;
}

async function createPinnedDispatcher(
  hostname: string,
  addresses: readonly string[],
): Promise<PinnedDispatcher> {
  let module: UndiciModule;
  try {
    module = (await import(undiciModuleName)) as unknown as UndiciModule;
  } catch (cause) {
    throw new ConnectorError({
      kind: "configuration",
      message: "当前运行环境不支持固定 DNS 的安全直连请求",
      cause,
    });
  }
  const dispatcher = new module.Agent({
    connect: { lookup: createPinnedLookup(hostname, addresses) },
  });
  return {
    fetch: (input, init) =>
      module.fetch(input, { ...init, dispatcher }) as unknown as Promise<Response>,
    destroy: async () => {
      await dispatcher.destroy().catch(() => undefined);
    },
  };
}

/**
 * Shared fetch entrypoint for non-Connector downloads (e.g. publication asset/image URLs) so they
 * follow the same outbound proxy configuration as connector traffic.
 */
export async function environmentAwareFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (typeof input !== "string" && !(input instanceof URL)) return await fetch(input, init);
  const outbound = await createEnvironmentAwareFetcher();
  return await outbound.fetch(typeof input === "string" ? input : input.href, init);
}

export interface ProxyEnvironmentOptions {
  httpProxy?: string;
  httpsProxy?: string;
  noProxy?: string;
}

/** Resolves standard proxy environment variables, falling back to ALL_PROXY. */
export function resolveProxyEnvironment(
  env: Record<string, string | undefined> = typeof process !== "undefined" ? process.env : {},
): ProxyEnvironmentOptions | null {
  const fallback = firstNonEmpty(env.all_proxy, env.ALL_PROXY);
  const httpProxy = firstNonEmpty(env.http_proxy, env.HTTP_PROXY) ?? fallback;
  const httpsProxy = firstNonEmpty(env.https_proxy, env.HTTPS_PROXY) ?? fallback;
  const noProxy = firstNonEmpty(env.no_proxy, env.NO_PROXY);
  if (!httpProxy && !httpsProxy) return null;
  return {
    ...(httpProxy ? { httpProxy } : {}),
    ...(httpsProxy ? { httpsProxy } : {}),
    ...(noProxy ? { noProxy } : {}),
  };
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

/** Node-only HTTP CONNECT transport, loaded lazily so non-Node runtimes can still use connectors. */
export class HttpProxyTransport implements HttpTransport {
  private client?: Promise<{
    module: UndiciProxyModule;
    dispatcher: InstanceType<UndiciProxyModule["ProxyAgent"]>;
  }>;

  constructor(private readonly proxyUrl: string) {
    assertHttpProxyUrl(proxyUrl);
  }

  async send(request: HttpRequest, context: TransportContext): Promise<HttpResponse> {
    try {
      const { module, dispatcher } = await (this.client ??= this.createClient());
      const response = await module.fetch(request.url, {
        method: request.method ?? "GET",
        headers: request.headers,
        body: request.body,
        signal: context.signal,
        dispatcher,
      });
      const result = new HttpResponse(
        response.status,
        new Headers(Array.from(response.headers)),
        await readBoundedResponseBytes(response, context.maxResponseBytes),
        response.statusText,
      );
      if (!result.ok) throw httpStatusError(request, result);
      return result;
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      const timedOut =
        context.signal?.aborted &&
        (context.signal.reason instanceof DOMException
          ? context.signal.reason.name === "TimeoutError"
          : false);
      throw new ConnectorError({
        kind: timedOut ? "timeout" : "network",
        message: transportFailureMessage(
          timedOut ? "HTTP 代理请求超时" : "无法通过 HTTP 代理连接外部服务",
          request,
          error,
        ),
        retryable: true,
        outcome: ConnectorOutcome.Unknown,
        cause: error,
      });
    }
  }

  async close(): Promise<void> {
    if (!this.client) return;
    const { dispatcher } = await this.client;
    await dispatcher.close();
  }

  private async createClient(): Promise<{
    module: UndiciProxyModule;
    dispatcher: InstanceType<UndiciProxyModule["ProxyAgent"]>;
  }> {
    const module = (await import(undiciModuleName)) as unknown as UndiciProxyModule;
    return { module, dispatcher: new module.ProxyAgent(this.proxyUrl) };
  }
}

function assertHttpProxyUrl(value: string): void {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConnectorError({ kind: "configuration", message: "HTTP 代理地址无效" });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConnectorError({
      kind: "configuration",
      message: "HTTP 代理地址只支持 http:// 或 https://",
    });
  }
}

export interface ConnectorObserver {
  onOperationStart?(event: OperationEvent): void;
  onOperationEnd?(event: OperationEndEvent): void;
}

export interface OperationEvent {
  connectorId: string;
  connectionId: string;
  operation: ConnectorOperation;
  traceId?: string;
  taskId?: string;
  startedAt: number;
}

export interface OperationEndEvent extends OperationEvent {
  durationMs: number;
  success: boolean;
  statusCode?: number;
  errorKind?: string;
}

export class ConnectorExecutor {
  constructor(
    private readonly connectorId: string,
    private readonly connectionId: string,
    private readonly transport: HttpTransport,
    private readonly observer?: ConnectorObserver,
  ) {}

  async send(
    operation: ConnectorOperation,
    request: HttpRequest,
    context: CallContext = {},
  ): Promise<HttpResponse> {
    const startedAt = Date.now();
    const event: OperationEvent = {
      connectorId: this.connectorId,
      connectionId: this.connectionId,
      operation,
      traceId: context.traceId,
      taskId: context.taskId,
      startedAt,
    };
    this.observer?.onOperationStart?.(event);

    try {
      const maxResponseBytes = responseByteLimitForOperation(operation);
      const response = await this.transport.send(request, {
        signal: context.signal,
        traceId: context.traceId,
        ...(maxResponseBytes !== undefined ? { maxResponseBytes } : {}),
      });
      this.observer?.onOperationEnd?.({
        ...event,
        durationMs: Date.now() - startedAt,
        success: true,
        statusCode: response.status,
      });
      return response;
    } catch (error) {
      const normalized = addConnectorContext(error, this.connectorId, this.connectionId, operation);
      this.observer?.onOperationEnd?.({
        ...event,
        durationMs: Date.now() - startedAt,
        success: false,
        statusCode: normalized.statusCode,
        errorKind: normalized.kind,
      });
      throw normalized;
    }
  }

  using(transport: HttpTransport): ConnectorExecutor {
    return new ConnectorExecutor(this.connectorId, this.connectionId, transport, this.observer);
  }

  async stream(
    operation: ConnectorOperation,
    request: HttpRequest,
    context: CallContext = {},
  ): Promise<HttpStreamResponse> {
    const startedAt = Date.now();
    const event: OperationEvent = {
      connectorId: this.connectorId,
      connectionId: this.connectionId,
      operation,
      traceId: context.traceId,
      taskId: context.taskId,
      startedAt,
    };
    this.observer?.onOperationStart?.(event);
    let operationEnded = false;
    let semanticFinalized = false;
    const endOperation = (result: {
      success: boolean;
      statusCode?: number;
      errorKind?: string;
    }) => {
      if (operationEnded) return;
      operationEnded = true;
      this.observer?.onOperationEnd?.({
        ...event,
        durationMs: Date.now() - startedAt,
        ...result,
      });
    };
    const failOperation = (error: unknown): ConnectorError => {
      const normalized = addConnectorContext(
        normalizeStreamReadError(error, context.signal),
        this.connectorId,
        this.connectionId,
        operation,
      );
      endOperation({
        success: false,
        statusCode: normalized.statusCode,
        errorKind: normalized.kind,
      });
      return normalized;
    };

    try {
      if (!this.transport.stream) {
        throw new ConnectorError({
          kind: "configuration",
          message: "当前 HTTP Transport 不支持流式响应",
        });
      }
      const response = await this.transport.stream(request, context);
      const source = response.body.getReader();
      const finalizeOperation = () => {
        if (semanticFinalized) return;
        semanticFinalized = true;
        endOperation({ success: true, statusCode: response.status });
      };
      const observedBody = new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            try {
              const chunk = await source.read();
              if (chunk.done) {
                controller.close();
                return;
              }
              controller.enqueue(chunk.value);
            } catch (error) {
              const normalized = failOperation(error);
              controller.error(normalized);
            }
          },
          async cancel(reason) {
            if (semanticFinalized) {
              try {
                await source.cancel(reason);
              } catch {
                // Protocol completion is authoritative. Cancellation only releases the
                // transport and must not turn a completed operation into a failure.
              }
              return;
            }
            try {
              await source.cancel(reason);
            } catch (error) {
              const normalized = failOperation(error);
              throw normalized;
            }
            failOperation(
              reason ??
                new ConnectorError({
                  kind: "network",
                  message: "外部服务响应流在读取完成前被取消",
                  retryable: true,
                  outcome: ConnectorOutcome.Unknown,
                }),
            );
          },
        },
        // Do not read ahead: a consumer must be able to reject a provider error in the last chunk
        // before the transport is reported as successfully completed.
        { highWaterMark: 0 },
      );
      return new HttpStreamResponse(
        response.status,
        response.headers,
        observedBody,
        response.statusText,
        { finalize: finalizeOperation, fail: failOperation },
      );
    } catch (error) {
      const normalized = failOperation(error);
      throw normalized;
    }
  }
}

function normalizeStreamReadError(error: unknown, signal?: AbortSignal): ConnectorError {
  if (error instanceof ConnectorError) return error;
  const timedOut =
    signal?.aborted &&
    (signal.reason instanceof DOMException ? signal.reason.name === "TimeoutError" : false);
  const detail = describeTransportFailure(error);
  return new ConnectorError({
    kind: timedOut ? "timeout" : "network",
    message: `${timedOut ? "读取外部服务响应流超时" : "读取外部服务响应流失败"}${detail ? `：${detail}` : ""}`,
    retryable: true,
    outcome: ConnectorOutcome.Unknown,
    cause: error,
  });
}

/** Builds a user-actionable transport error that keeps the underlying socket/DNS/TLS cause. */
function transportFailureMessage(headline: string, request: HttpRequest, cause: unknown): string {
  const detail = describeTransportFailure(cause);
  const hint = transportFailureHint(`${headline}\n${detail}`);
  return [
    headline,
    `请求：${(request.method ?? "GET").toUpperCase()} ${safeRequestUrl(request.url)}`,
    ...(detail ? [`原因：${detail}${hint ? `（${hint}）` : ""}`] : hint ? [`提示：${hint}`] : []),
  ].join("\n");
}

const TRANSPORT_FAILURE_HINTS: Array<[RegExp, string]> = [
  [/ENOTFOUND|EAI_AGAIN/i, "域名解析失败，请检查网络、DNS 或代理设置"],
  [/ECONNREFUSED/i, "目标拒绝连接，请检查服务地址、端口或代理设置"],
  [
    /ECONNRESET|EPIPE|UND_ERR_SOCKET|UND_ERR_CLOSED/i,
    "连接被重置，可能是网络不稳定、防火墙阻断或代理限制",
  ],
  [
    /ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_HEADERS_TIMEOUT|UND_ERR_BODY_TIMEOUT|TIMEOUT/i,
    "连接超时，请检查网络、代理或防火墙出口",
  ],
  [
    /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/i,
    "TLS/证书校验失败，请检查系统时间、证书或代理",
  ],
];

function transportFailureHint(text: string): string | undefined {
  return TRANSPORT_FAILURE_HINTS.find(([pattern]) => pattern.test(text))?.[1];
}

/**
 * Extracts a concise, redacted chain of network error codes/messages (fetch `TypeError` hides the
 * real cause in `.cause` or an `AggregateError`). Without this, every connection failure only
 * shows "无法连接外部服务", leaving users and support unable to tell DNS, TLS, proxy and timeout
 * problems apart.
 */
function describeTransportFailure(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  const visit = (current: unknown, depth: number) => {
    if (depth > 4 || parts.length >= 4 || !current || seen.has(current)) return;
    if (typeof current !== "object" && typeof current !== "string") return;
    if (typeof current === "object") seen.add(current);
    const label = transportCauseLabel(current);
    if (label && !parts.includes(label)) parts.push(label);
    if (typeof current !== "object") return;
    const record = current as { cause?: unknown; errors?: unknown };
    if (Array.isArray(record.errors)) {
      for (const nested of record.errors.slice(0, 3)) visit(nested, depth + 1);
    }
    visit(record.cause, depth + 1);
  };
  visit(error, 0);
  return redactHttpDetail(parts.join("；")).slice(0, 600);
}

function transportCauseLabel(error: unknown): string {
  if (typeof error === "string") return error.trim();
  const record = error as { code?: unknown; message?: unknown };
  const code = typeof record.code === "string" ? record.code.trim() : "";
  const message = typeof record.message === "string" ? record.message.trim() : "";
  if (message && message !== "fetch failed" && message !== "failed") {
    return code && !message.includes(code) ? `${code} ${message}` : message;
  }
  return code;
}

export function httpStatusError(request: HttpRequest, result: HttpResponse): ConnectorError {
  const detail = redactHttpDetail(result.text().trim()).slice(0, 4_000);
  const requestId = responseRequestId(result.headers);
  const statusLabel = [result.status, result.statusText].filter(Boolean).join(" ");
  return connectorErrorFromStatus(
    result.status,
    [
      `外部服务返回 HTTP ${statusLabel}`,
      `请求：${(request.method ?? "GET").toUpperCase()} ${safeRequestUrl(request.url)}`,
      ...(requestId ? [`请求 ID：${requestId}`] : []),
      ...(detail ? [`响应：${detail}`] : []),
    ].join("\n"),
  ).withContext({ requestId });
}

const protectedHeaders = new Set([
  "authorization",
  "host",
  "content-length",
  "x-goog-api-key",
  "x-auth-token",
  "x-trendpublish-signature",
  "api-key",
]);
/** 凭证常以查询参数携带（如微信 access_token、钉钉加签 sign）；禁止覆盖以免替换/泄露凭证。 */
const protectedQueryParams = new Set([
  "access_token",
  "authorization",
  "token",
  "secret",
  "appid",
  "appsecret",
  "client_secret",
  "key",
  "api_key",
  "apikey",
  "password",
  "sign",
]);
/** 请求体顶层敏感字段同样禁止覆盖。 */
const protectedBodyKeys = new Set([
  "authorization",
  "token",
  "secret",
  "password",
  "api_key",
  "apikey",
  "access_token",
  "client_secret",
  "appsecret",
]);

export function buildConnectorRequest(
  request: HttpRequest,
  overrides: RequestOverrides | undefined,
  credentialHeaders: Record<string, string> = {},
): HttpRequest {
  const url = new URL(request.url);
  for (const [key, value] of Object.entries(overrides?.query ?? {})) {
    if (protectedQueryParams.has(key.toLowerCase())) {
      throw new ConnectorError({
        kind: "configuration",
        message: `请求覆盖不允许修改保留查询参数：${key}`,
      });
    }
    url.searchParams.set(key, value);
  }

  const headers = { ...request.headers };
  for (const [key, value] of Object.entries(overrides?.headers ?? {})) {
    if (protectedHeaders.has(key.toLowerCase())) {
      throw new ConnectorError({
        kind: "configuration",
        message: `请求覆盖不允许修改保留 Header：${key}`,
      });
    }
    headers[key] = value;
  }
  Object.assign(headers, credentialHeaders);

  let body = request.body;
  if (overrides?.body) {
    for (const key of Object.keys(overrides.body)) {
      if (protectedBodyKeys.has(key.toLowerCase())) {
        throw new ConnectorError({
          kind: "configuration",
          message: `请求覆盖不允许修改保留请求体字段：${key}`,
        });
      }
    }
    const contentType = findHeader(headers, "content-type");
    if (contentType?.includes("application/json") && typeof body === "string") {
      try {
        const parsed = JSON.parse(body) as unknown;
        if (!isJsonObject(parsed)) throw new Error("not-object");
        body = JSON.stringify(deepMerge(parsed, overrides.body));
      } catch (cause) {
        throw new ConnectorError({
          kind: "configuration",
          message: "只有 JSON 对象请求体可以应用 Body 覆盖",
          cause,
        });
      }
    }
  }

  return { ...request, url: url.toString(), headers, body };
}

function addConnectorContext(
  error: unknown,
  connectorId: string,
  connectionId: string,
  operation: ConnectorOperation,
): ConnectorError {
  const normalized =
    error instanceof ConnectorError
      ? error
      : new ConnectorError({
          kind: "provider",
          message: describeConnectorError(error),
          cause: error,
        });
  if (
    normalized.connectorId === connectorId &&
    normalized.connectionId === connectionId &&
    normalized.capability === operation.capability &&
    normalized.operation === operation.name
  ) {
    return normalized;
  }
  return normalized.withContext({
    message: [
      normalized.message,
      `Connector：${connectorId}`,
      `连接：${connectionId}`,
      `操作：${operation.name}（${operation.capability}）`,
    ].join("\n"),
    connectorId,
    connectionId,
    capability: operation.capability,
    operation: operation.name,
  });
}

function responseRequestId(headers: Headers): string | undefined {
  for (const name of ["x-request-id", "request-id", "x-trace-id", "cf-ray"]) {
    const value = headers.get(name)?.trim();
    if (value) return value.slice(0, 300);
  }
  return undefined;
}

function safeRequestUrl(value: string): string {
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    for (const key of url.searchParams.keys()) url.searchParams.set(key, "[REDACTED]");
    url.pathname = redactUrlPathSecrets(url.pathname);
    return url.toString();
  } catch {
    return "[invalid-url]";
  }
}

function redactHttpDetail(value: string): string {
  const redacted = value
    .replace(
      /((?:access_token|api_key|apikey|apiKey|x-goog-api-key|x-auth-token|secret|token|password)["'=:\s]+)[^\s"'&,}]+/gi,
      "$1[REDACTED]",
    )
    .replace(/(Authorization\s*[:=]\s*(?:Bearer|Ghost|Basic)\s+)[^\s"']+/gi, "$1[REDACTED]")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/g, "$1[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-[REDACTED]");
  return redactPathSecretsInText(redacted);
}

function redactPathSecretsInText(value: string): string {
  const withWebhookPaths = value
    .replace(/(\/api\/(?:v\d+\/)?webhooks\/)[^?#\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/(\/services\/)[^?#\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/(\/open-apis\/bot\/v2\/hook\/)[^?#\s"'<>]+/gi, "$1[REDACTED]")
    .replace(/\/bot[^/\s"'<>]+\//gi, "/bot[REDACTED]/");
  return withWebhookPaths.replace(
    /(\/)([A-Za-z0-9._~-]{20,})(?=\/|[\s"'<>?#]|$)/g,
    (match, prefix: string, segment: string) =>
      isTokenLikePathSegment(segment) ? `${prefix}[REDACTED]` : match,
  );
}

function isTokenLikePathSegment(segment: string): boolean {
  if (segment.length < 20) return false;
  if (/^[a-f0-9]+$/i.test(segment)) return true;
  if (/[A-Za-z]/.test(segment) && /\d/.test(segment)) return true;
  return segment.length >= 32;
}

function findHeader(headers: Record<string, string>, name: string): string | undefined {
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
  return entry?.[1];
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepMerge(base: JsonObject, override: JsonObject): JsonObject {
  const result = structuredClone(base);
  for (const [key, value] of Object.entries(override)) {
    const existing = result[key];
    result[key] =
      isJsonObject(existing) && isJsonObject(value)
        ? deepMerge(existing, value)
        : structuredClone(value);
  }
  return result;
}
