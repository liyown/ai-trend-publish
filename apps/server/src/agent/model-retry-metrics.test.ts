import { expect, test } from "vitest";
import type { ChatClient } from "#connectors";
import { METRIC_NAMES, MetricsRegistry } from "#shared/observability";
import { completeWithRetry } from "./model-retry.ts";

function retryableError(): Error & { retryable: boolean } {
  return Object.assign(new Error("rate limited"), { retryable: true });
}

test("model retry records requests, tokens, latency and first-token latency", async () => {
  const metrics = new MetricsRegistry();
  const model: ChatClient = {
    async complete(_input, context) {
      context?.onEvent?.({ type: "response.started", model: "test-model" });
      context?.onEvent?.({ type: "response.delta", delta: "你好", accumulatedCharacters: 2 });
      context?.onEvent?.({
        type: "response.completed",
        model: "test-model",
        accumulatedCharacters: 2,
        usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
      });
      return {
        content: "你好",
        usage: { inputTokens: 12, outputTokens: 4, totalTokens: 16 },
      };
    },
  };

  const output = await completeWithRetry(
    model,
    { messages: [] },
    { onEvent: () => undefined },
    { baseDelayMs: 0, metrics },
  );

  expect(output.content).toBe("你好");
  expect(metrics.counterValue(METRIC_NAMES.ModelRequests, { outcome: "success" })).toBe(1);
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "input" })).toBe(12);
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "output" })).toBe(4);
  expect(metrics.histogramCount(METRIC_NAMES.ModelLatency)).toBe(1);
  expect(metrics.histogramCount(METRIC_NAMES.ModelFirstTokenLatency)).toBe(1);
});

test("model retry counts retryable failures and retries separately from fatal failures", async () => {
  const metrics = new MetricsRegistry();
  let calls = 0;
  const flaky: ChatClient = {
    async complete() {
      calls += 1;
      if (calls < 3) throw retryableError();
      return { content: "ok" };
    },
  };
  await completeWithRetry(flaky, { messages: [] }, {}, { baseDelayMs: 0, metrics });

  expect(metrics.counterValue(METRIC_NAMES.ModelRequests, { outcome: "success" })).toBe(1);
  expect(metrics.counterValue(METRIC_NAMES.ModelRequests, { outcome: "failure" })).toBe(2);
  expect(metrics.counterValue(METRIC_NAMES.ModelFailures, { retryable: "true" })).toBe(2);
  expect(metrics.counterValue(METRIC_NAMES.ModelRetries)).toBe(2);
  expect(metrics.histogramCount(METRIC_NAMES.ModelLatency)).toBe(3);

  const fatal = new MetricsRegistry();
  const failing: ChatClient = {
    async complete() {
      throw new Error("bad request");
    },
  };
  await expect(
    completeWithRetry(failing, { messages: [] }, {}, { baseDelayMs: 0, metrics: fatal }),
  ).rejects.toThrow("bad request");
  expect(fatal.counterValue(METRIC_NAMES.ModelRequests, { outcome: "failure" })).toBe(1);
  expect(fatal.counterValue(METRIC_NAMES.ModelFailures, { retryable: "false" })).toBe(1);
  expect(fatal.counterValue(METRIC_NAMES.ModelRetries)).toBe(0);
});

test("model retry records cached input tokens separately from total input", async () => {
  const metrics = new MetricsRegistry();
  const model: ChatClient = {
    async complete() {
      return {
        content: "ok",
        usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110, cachedInputTokens: 70 },
      };
    },
  };
  await completeWithRetry(model, { messages: [] }, {}, { baseDelayMs: 0, metrics });
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "input" })).toBe(100);
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "cached_input" })).toBe(70);
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "output" })).toBe(10);
});

test("model retry records total tokens when only total usage is provided", async () => {
  const metrics = new MetricsRegistry();
  const model: ChatClient = {
    async complete() {
      return { content: "ok", usage: { totalTokens: 9 } };
    },
  };
  await completeWithRetry(model, { messages: [] }, {}, { baseDelayMs: 0, metrics });
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "total" })).toBe(9);
});
