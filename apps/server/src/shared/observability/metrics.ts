/**
 * Small, dependency-free in-process metrics registry for the local server.
 *
 * Counters and histograms are kept in memory and exposed as a structured JSON snapshot through
 * `GET /api/metrics`. Labels are validated and bounded so high-cardinality inputs (tool names,
 * error kinds, connection names) cannot grow memory without limit.
 */
export type MetricLabels = Readonly<Record<string, string>>;

export interface CounterSnapshot {
  name: string;
  labels: Record<string, string>;
  value: number;
}

export interface HistogramBucketSnapshot {
  /** Upper bound in milliseconds (inclusive); the last bucket is +Inf represented as null. */
  le: number | null;
  count: number;
}

export interface HistogramSnapshot {
  name: string;
  labels: Record<string, string>;
  count: number;
  sum: number;
  min: number;
  max: number;
  avg: number;
  buckets: HistogramBucketSnapshot[];
}

export interface MetricsSnapshot {
  schemaVersion: "trendpublish.metrics.v1";
  generatedAt: string;
  counters: CounterSnapshot[];
  histograms: HistogramSnapshot[];
}

export const METRIC_NAMES = {
  ModelRequests: "model_requests_total",
  ModelTokens: "model_tokens_total",
  ModelLatency: "model_latency_ms",
  ModelFirstTokenLatency: "model_first_token_latency_ms",
  ModelFailures: "model_failures_total",
  ModelRetries: "model_retries_total",
  ToolFailures: "tool_failures_total",
  ConnectorRequests: "connector_requests_total",
  ConnectorFailures: "connector_failures_total",
  ConnectorDuration: "connector_operation_duration_ms",
  RunCancellations: "run_cancellations_total",
  TaskFailures: "task_failures_total",
  TaskRecoveries: "task_recoveries_total",
} as const;

export type MetricName = (typeof METRIC_NAMES)[keyof typeof METRIC_NAMES];

const DEFAULT_LATENCY_BUCKETS_MS = [
  5, 10, 25, 50, 100, 250, 500, 1_000, 2_500, 5_000, 10_000, 30_000, 60_000,
] as const;

const MAX_SERIES_PER_METRIC = 200;
const MAX_LABEL_COUNT = 8;
const MAX_LABEL_VALUE_LENGTH = 64;
const LABEL_KEY_PATTERN = /^[a-z_][a-z0-9_]*$/;
const EDGE_TAG = "__overflow__";

export interface MetricsRegistryOptions {
  now?: () => Date;
  bucketsMs?: readonly number[];
  maxSeriesPerMetric?: number;
}

interface MetricSeries {
  name: string;
  labels: Record<string, string>;
  key: string;
}

interface CounterSeries extends MetricSeries {
  value: number;
}

interface HistogramSeries extends MetricSeries {
  count: number;
  sum: number;
  min: number;
  max: number;
  bucketCounts: number[];
}

export class MetricsRegistry {
  private readonly counters = new Map<string, CounterSeries>();
  private readonly histograms = new Map<string, HistogramSeries>();
  private readonly seriesCountByFamily = new Map<string, number>();
  private readonly now: () => Date;
  private readonly buckets: readonly number[];
  private readonly maxSeriesPerMetric: number;

  constructor(options: MetricsRegistryOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.buckets = [...(options.bucketsMs ?? DEFAULT_LATENCY_BUCKETS_MS)].sort((a, b) => a - b);
    this.maxSeriesPerMetric = Math.max(1, options.maxSeriesPerMetric ?? MAX_SERIES_PER_METRIC);
  }

  increment(name: string, labels: MetricLabels = {}, value = 1): void {
    if (!Number.isFinite(value) || value === 0) return;
    const series = this.resolveSeries("counter", name, labels);
    const existing = this.counters.get(series.key);
    if (existing) {
      existing.value += value;
      return;
    }
    this.counters.set(series.key, { ...series, value });
  }

  observe(name: string, value: number, labels: MetricLabels = {}): void {
    if (!Number.isFinite(value)) return;
    const sample = Math.max(0, value);
    const series = this.resolveSeries("histogram", name, labels);
    const index = bucketIndex(this.buckets, sample);
    const existing = this.histograms.get(series.key);
    if (existing) {
      existing.count += 1;
      existing.sum += sample;
      existing.min = Math.min(existing.min, sample);
      existing.max = Math.max(existing.max, sample);
      existing.bucketCounts[index] += 1;
      return;
    }
    const counts = this.buckets.map(() => 0);
    counts.push(0);
    counts[index] = 1;
    this.histograms.set(series.key, {
      ...series,
      count: 1,
      sum: sample,
      min: sample,
      max: sample,
      bucketCounts: counts,
    });
  }

  counterValue(name: string, labels: MetricLabels = {}): number {
    return this.counters.get(seriesKey("counter", name, normalizeLabels(labels)))?.value ?? 0;
  }

  histogramCount(name: string, labels: MetricLabels = {}): number {
    return this.histograms.get(seriesKey("histogram", name, normalizeLabels(labels)))?.count ?? 0;
  }

  snapshot(): MetricsSnapshot {
    const counters = [...this.counters.values()]
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((series) => ({
        name: series.name,
        labels: { ...series.labels },
        value: series.value,
      }));
    const histograms = [...this.histograms.values()]
      .sort((left, right) => left.key.localeCompare(right.key))
      .map((series) => {
        let cumulative = 0;
        const buckets: HistogramBucketSnapshot[] = this.buckets.map((le, index) => {
          cumulative += series.bucketCounts[index] ?? 0;
          return { le, count: cumulative };
        });
        cumulative += series.bucketCounts[this.buckets.length] ?? 0;
        buckets.push({ le: null, count: cumulative });
        return {
          name: series.name,
          labels: { ...series.labels },
          count: series.count,
          sum: series.sum,
          min: series.min,
          max: series.max,
          avg: series.count > 0 ? series.sum / series.count : 0,
          buckets,
        };
      });
    return {
      schemaVersion: "trendpublish.metrics.v1",
      generatedAt: this.now().toISOString(),
      counters,
      histograms,
    };
  }

  reset(): void {
    this.counters.clear();
    this.histograms.clear();
    this.seriesCountByFamily.clear();
  }

  private resolveSeries(
    kind: "counter" | "histogram",
    name: string,
    labels: MetricLabels,
  ): { name: string; labels: Record<string, string>; key: string } {
    const store = kind === "counter" ? this.counters : this.histograms;
    const normalized = normalizeLabels(labels);
    const key = seriesKey(kind, name, normalized);
    if (store.has(key)) return { name, labels: normalized, key };
    const family = `${kind}:${name}`;
    const count = this.seriesCountByFamily.get(family) ?? 0;
    if (count >= this.maxSeriesPerMetric) {
      const overflowLabels = { [EDGE_TAG]: "true" };
      return { name, labels: overflowLabels, key: seriesKey(kind, name, overflowLabels) };
    }
    this.seriesCountByFamily.set(family, count + 1);
    return { name, labels: normalized, key };
  }
}

export const defaultMetrics = new MetricsRegistry();

function normalizeLabels(labels: MetricLabels): Record<string, string> {
  const entries = Object.entries(labels)
    .filter(([key]) => LABEL_KEY_PATTERN.test(key))
    .slice(0, MAX_LABEL_COUNT)
    .map(([key, value]) => [key, normalizeLabelValue(value)] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  return Object.fromEntries(entries);
}

function normalizeLabelValue(value: string): string {
  const trimmed = String(value).trim();
  let cleaned = "";
  let lastWasSeparator = false;
  for (const char of trimmed) {
    const code = char.charCodeAt(0);
    const invalid = code < 0x20 || code === 0x7f || char === '"' || char === "/" || char === "\\";
    if (invalid) {
      if (!lastWasSeparator) cleaned += "_";
      lastWasSeparator = true;
      continue;
    }
    cleaned += char;
    lastWasSeparator = false;
  }
  if (!cleaned) return "unknown";
  return cleaned.length > MAX_LABEL_VALUE_LENGTH
    ? cleaned.slice(0, MAX_LABEL_VALUE_LENGTH)
    : cleaned;
}

function seriesKey(
  kind: "counter" | "histogram",
  name: string,
  labels: Record<string, string>,
): string {
  const parts = Object.entries(labels).map(([key, value]) => `${key}=${value}`);
  return `${kind}:${name}{${parts.join(",")}}`;
}

function bucketIndex(buckets: readonly number[], value: number): number {
  for (let index = 0; index < buckets.length; index += 1) {
    if (value <= buckets[index]!) return index;
  }
  return buckets.length;
}
