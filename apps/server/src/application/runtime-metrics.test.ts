import { expect, test } from "vitest";
import { RuntimeEventHub } from "#runtime";
import { METRIC_NAMES, MetricsRegistry } from "#shared/observability";
import { connectorEventObserver } from "./runtime.ts";

test("connector observer records requests, duration and failures by connector and kind", () => {
  const metrics = new MetricsRegistry();
  const events = new RuntimeEventHub();
  const observed: string[] = [];
  events.subscribe((event) => observed.push(event.type));
  const observer = connectorEventObserver(events, metrics);
  const base = {
    connectorId: "openai-compatible",
    connectionId: "model-main",
    operation: { name: "chat.complete", capability: "chat" },
    startedAt: Date.now(),
  };

  observer.onOperationStart?.(base);
  observer.onOperationEnd?.({
    ...base,
    durationMs: 120,
    success: false,
    statusCode: 429,
    errorKind: "rate_limited",
  });
  observer.onOperationEnd?.({
    ...base,
    operation: { name: "chat.complete", capability: "chat" },
    durationMs: 80,
    success: true,
    statusCode: 200,
  });

  expect(observed).toEqual([
    "connector.operation.started",
    "connector.operation.completed",
    "connector.operation.completed",
  ]);
  expect(
    metrics.counterValue(METRIC_NAMES.ConnectorFailures, {
      connector: "openai-compatible",
      kind: "rate_limited",
    }),
  ).toBe(1);
  expect(
    metrics.counterValue(METRIC_NAMES.ConnectorRequests, {
      connector: "openai-compatible",
      capability: "chat",
      outcome: "failure",
    }),
  ).toBe(1);
  expect(
    metrics.counterValue(METRIC_NAMES.ConnectorRequests, {
      connector: "openai-compatible",
      capability: "chat",
      outcome: "success",
    }),
  ).toBe(1);
  expect(
    metrics.histogramCount(METRIC_NAMES.ConnectorDuration, { connector: "openai-compatible" }),
  ).toBe(2);
});
