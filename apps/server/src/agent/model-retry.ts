import type { CallContext, ChatClient, ChatInput, ChatOutput } from "#connectors";

export interface ModelRetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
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
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS));
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  let attempt = 1;
  for (;;) {
    let emittedProgress = false;
    const attemptContext: CallContext = context.onEvent
      ? {
          ...context,
          onEvent: (event) => {
            if (event.type !== "response.started") emittedProgress = true;
            context.onEvent?.(event);
          },
        }
      : context;
    try {
      return await model.complete(input, attemptContext);
    } catch (error) {
      if (
        attempt >= maxAttempts ||
        emittedProgress ||
        context.signal?.aborted ||
        !isRetryableModelFailure(error)
      ) {
        throw error;
      }
      await delay(Math.min(baseDelayMs * 2 ** (attempt - 1), MAX_DELAY_MS), context.signal);
      attempt += 1;
    }
  }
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
