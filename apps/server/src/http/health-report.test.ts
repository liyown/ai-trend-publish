import { expect, test } from "vitest";
import { WorkspaceKind, type Source } from "@trendpublish/contracts";
import { createWorkspaceEntity } from "#workspace";
import { createJob } from "#runtime";
import { METRIC_NAMES, defaultMetrics, type MetricsSnapshot } from "#shared/observability";
import type { HealthReport } from "../ops/health-report.ts";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

test("metrics and health report endpoints require bearer authentication", async () => {
  const app = createHttpApp(buildTestDeps());
  for (const path of ["/api/metrics", "/api/health/report"]) {
    const response = await app.request(path);
    expect(response.status).toBe(401);
  }
});

test("metrics endpoint exposes counters/histograms and records run cancellations", async () => {
  defaultMetrics.reset();
  try {
    const deps = buildTestDeps();
    const runtime = await deps.getRuntime();
    const app = createHttpApp(deps);
    const run = await runtime.runs.createRun({ kind: "content", trigger: { kind: "manual" } });
    const session = await runtime.runs.createMainSession(run.id);
    await runtime.jobs.create(
      createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
    );

    const cancelled = await app.request(`/api/runs/${run.id}/cancel`, {
      method: "POST",
      headers: auth,
    });
    expect(cancelled.status).toBe(202);

    const response = await app.request("/api/metrics", { headers: auth });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const snapshot = (await response.json()) as MetricsSnapshot;
    expect(snapshot.schemaVersion).toBe("trendpublish.metrics.v1");
    expect(Array.isArray(snapshot.counters)).toBe(true);
    expect(Array.isArray(snapshot.histograms)).toBe(true);
    expect(
      snapshot.counters.some(
        (counter) =>
          counter.name === METRIC_NAMES.RunCancellations &&
          counter.labels["kind"] === "content" &&
          counter.value >= 1,
      ),
    ).toBe(true);
  } finally {
    defaultMetrics.reset();
  }
});

test("health report endpoint returns structured checks with Chinese suggestions", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    WorkspaceKind.Source,
    createWorkspaceEntity({
      id: "source-health-check",
      name: "测试源",
      enabled: true,
      tags: [],
      priorityWeight: 1,
      kind: "rss",
      config: { url: "https://example.com/feed.xml" },
      health: {
        status: "error",
        consecutiveFailures: 3,
        lastCheckedAt: new Date().toISOString(),
        lastError: "upstream 503",
      },
    }) as Source,
  );
  const app = createHttpApp(deps);
  const response = await app.request("/api/health/report", { headers: auth });

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const report = (await response.json()) as HealthReport;
  expect(typeof report.ok).toBe("boolean");
  expect(Number.isFinite(Date.parse(report.generatedAt))).toBe(true);
  expect(Array.isArray(report.checks)).toBe(true);
  expect(report.summary.total).toBe(report.checks.length);
  expect(report.summary.ok + report.summary.warning + report.summary.error).toBe(
    report.checks.length,
  );
  for (const id of ["runtime", "database", "storage", "server"]) {
    expect(
      report.checks.some((check) => check.id === id),
      `missing ${id}`,
    ).toBe(true);
  }
  const sourceHealth = report.checks.find((check) => check.id === "sources.health");
  expect(sourceHealth?.severity).toBe("warning");
  expect(sourceHealth?.detail).toContain("测试源");
  expect(sourceHealth?.suggestion).toBeTruthy();
  const sourceAlerts = report.checks.find((check) => check.id === "sources.alerts");
  expect(sourceAlerts?.severity).toBe("warning");
  expect(sourceAlerts?.suggestion).toBeTruthy();
});
