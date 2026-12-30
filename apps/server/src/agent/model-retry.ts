import type { CallContext, ChatClient, ChatInput, ChatOutput } from "#connectors";
import { defaultMetrics, METRIC_NAMES, type MetricsRegistry } from "#shared/observability";

export interface ModelRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  /** Optional registry override; defaults to the process-wide metrics registry. */
  metrics?: MetricsRegistry;
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 4_000;

/**
 * Runs one chat completion with bounded exponential backoff for retryable connector failures
 * (rate limits, network/timeout errors, 5xx). Failures after visible streaming progress are never
 * retried because re-running would duplicate deltas in the activity stream; those surface directly.
 */
export async function completeWithRetry(
  model: ChatClient,
  input: ChatInput,
  context: CallContext = {},
  options: ModelRetryOptions = {},
): Promise<ChatOutput> {
  const metrics = options.metrics ?? defaultMetrics;
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  let attempt = 1;
  for (;;) {
    let emittedProgress = false;
    let firstTokenRecorded = false;
    const startedAt = Date.now();
    const attemptContext: CallContext = {
      ...context,
      onEvent: (event) => {
        if (
          !firstTokenRecorded &&
          (event.type === "response.started" ||
            event.type === "response.delta" ||
            event.type === "response.tool_delta")
        ) {
          firstTokenRecorded = true;
          metrics.observe(METRIC_NAMES.ModelFirstTokenLatency, Date.now() - startedAt);
        }
        if (event.type !== "response.started") emittedProgress = true;
        context.onEvent?.(event);
      },
    };
    try {
      const output = await model.complete(input, attemptContext);
      const durationMs = Date.now() - startedAt;
      metrics.observe(METRIC_NAMES.ModelLatency, durationMs);
      metrics.increment(METRIC_NAMES.ModelRequests, { outcome: "success" });
      recordUsage(metrics, output);
      return output;
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      metrics.observe(METRIC_NAMES.ModelLatency, durationMs);
      metrics.increment(METRIC_NAMES.ModelRequests, { outcome: "failure" });
      const retryableFailure = isRetryableModelFailure(error);
      metrics.increment(METRIC_NAMES.ModelFailures, {
        retryable: retryableFailure ? "true" : "false",
      });
      const willRetry =
        attempt < maxAttempts && !emittedProgress && !context.signal?.aborted && retryableFailure;
      if (!willRetry) throw error;
      metrics.increment(METRIC_NAMES.ModelRetries);
      await delay(Math.min(baseDelayMs * 2 ** (attempt - 1), MAX_DELAY_MS), context.signal);
      attempt += 1;
    }
  }
}

function recordUsage(metrics: MetricsRegistry, output: ChatOutput): void {
  const usage = output.usage;
  if (!usage) return;
  const inputTokens = finiteTokenCount(usage.inputTokens);
  const outputTokens = finiteTokenCount(usage.outputTokens);
  if (inputTokens > 0)
    metrics.increment(METRIC_NAMES.ModelTokens, { direction: "input" }, inputTokens);
  if (outputTokens > 0) {
    metrics.increment(METRIC_NAMES.ModelTokens, { direction: "output" }, outputTokens);
  }
  const cachedInputTokens = finiteTokenCount(usage.cachedInputTokens);
  if (cachedInputTokens > 0) {
    metrics.increment(METRIC_NAMES.ModelTokens, { direction: "cached_input" }, cachedInputTokens);
  }
  if (inputTokens === 0 && outputTokens === 0) {
    const totalTokens = finiteTokenCount(usage.totalTokens);
    if (totalTokens > 0) {
      metrics.increment(METRIC_NAMES.ModelTokens, { direction: "total" }, totalTokens);
    }
  }
}

function finiteTokenCount(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

function isRetryableModelFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { retryable?: unknown; statusCode?: unknown };
  if (candidate.retryable === true) return true;
  return (
    typeof candidate.statusCode === "number" &&
    (candidate.statusCode === 429 || candidate.statusCode >= 500)
  );
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new DOMException("请求已取消", "AbortError"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("请求已取消", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
