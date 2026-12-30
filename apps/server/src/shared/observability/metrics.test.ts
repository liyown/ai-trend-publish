import { expect, test } from "vitest";
import { METRIC_NAMES, MetricsRegistry, defaultMetrics } from "./metrics.ts";

test("metrics registry accumulates counters by normalized labels", () => {
  const metrics = new MetricsRegistry({ now: () => new Date("2026-08-04T12:00:00Z") });
  metrics.increment(METRIC_NAMES.ModelRequests, { outcome: "success" });
  metrics.increment(METRIC_NAMES.ModelRequests, { outcome: "success" }, 2);
  metrics.increment(METRIC_NAMES.ModelRequests, { outcome: "failure", "Bad-Key": "ignored" });
  metrics.increment(METRIC_NAMES.ModelTokens, { direction: "input" }, 0);

  expect(metrics.counterValue(METRIC_NAMES.ModelRequests, { outcome: "success" })).toBe(3);
  expect(metrics.counterValue(METRIC_NAMES.ModelRequests, { outcome: "failure" })).toBe(1);
  expect(metrics.counterValue(METRIC_NAMES.ModelTokens, { direction: "input" })).toBe(0);

  const snapshot = metrics.snapshot();
  expect(snapshot.schemaVersion).toBe("trendpublish.metrics.v1");
  expect(snapshot.generatedAt).toBe("2026-08-04T12:00:00.000Z");
  expect(snapshot.counters).toEqual([
    { name: "model_requests_total", labels: { outcome: "failure" }, value: 1 },
    { name: "model_requests_total", labels: { outcome: "success" }, value: 3 },
  ]);
});

test("metrics registry returns cumulative histogram buckets and summary stats", () => {
  const metrics = new MetricsRegistry({ bucketsMs: [10, 50, 100] });
  metrics.observe("latency_ms", 5);
  metrics.observe("latency_ms", 40);
  metrics.observe("latency_ms", 500);
  metrics.observe("latency_ms", Number.NaN);

  expect(metrics.histogramCount("latency_ms")).toBe(3);
  const histogram = metrics.snapshot().histograms[0]!;
  expect(histogram).toMatchObject({
    name: "latency_ms",
    labels: {},
    count: 3,
    sum: 545,
    min: 5,
    max: 500,
    avg: 545 / 3,
  });
  expect(histogram.buckets).toEqual([
    { le: 10, count: 1 },
    { le: 50, count: 2 },
    { le: 100, count: 2 },
    { le: null, count: 3 },
  ]);
});

test("metrics registry bounds high-cardinality label series", () => {
  const metrics = new MetricsRegistry({ maxSeriesPerMetric: 2 });
  metrics.increment(METRIC_NAMES.ToolFailures, { tool: "search" });
  metrics.increment(METRIC_NAMES.ToolFailures, { tool: "fetch" });
  metrics.increment(METRIC_NAMES.ToolFailures, { tool: "submit" });
  metrics.increment(METRIC_NAMES.ToolFailures, { tool: "submit" });

  const snapshot = metrics.snapshot();
  expect(snapshot.counters).toEqual([
    { name: "tool_failures_total", labels: { __overflow__: "true" }, value: 2 },
    { name: "tool_failures_total", labels: { tool: "fetch" }, value: 1 },
    { name: "tool_failures_total", labels: { tool: "search" }, value: 1 },
  ]);
});

test("metrics registry sanitizes label values and supports reset", () => {
  const metrics = new MetricsRegistry();
  metrics.increment("custom_total", { label: 'bad"quote\nline', empty: "   " });
  metrics.increment("custom_total", { label: 'bad"quote\nline', empty: "   " });

  const [counter] = metrics.snapshot().counters;
  expect(counter?.labels).toEqual({ label: "bad_quote_line", empty: "unknown" });
  expect(counter?.value).toBe(2);

  metrics.reset();
  expect(metrics.snapshot().counters).toEqual([]);
  expect(metrics.snapshot().histograms).toEqual([]);
});

test("default metrics registry is shared by instrumented modules", () => {
  defaultMetrics.reset();
  defaultMetrics.increment(METRIC_NAMES.RunCancellations, { kind: "content" });
  expect(defaultMetrics.counterValue(METRIC_NAMES.RunCancellations, { kind: "content" })).toBe(1);
  defaultMetrics.reset();
});
