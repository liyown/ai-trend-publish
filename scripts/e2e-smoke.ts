/**
 * API-level end-to-end smoke test for TrendPublish.
 *
 * Run with:
 *   pnpm exec tsx scripts/e2e-smoke.ts
 *
 * What it verifies (against an in-process Hono app backed by the shared test runtime):
 *   1. Bearer authentication rejects unauthenticated `/api/*` requests.
 *   2. `GET /api/health`, `GET /api/metrics` and `GET /api/health/report` respond with the expected
 *      structured contracts.
 *   3. Config entities can be created over HTTP (`POST /api/identities`, `POST /api/sources`) and
 *      appear in `GET /api/workspace`.
 *   4. A queued run + job can be cancelled through `POST /api/runs/:runId/cancel`, and the
 *      cancellation is reflected in run state and the in-process metrics snapshot.
 *
 * Exits with a non-zero code if any step fails. It intentionally uses no extra dependencies so it
 * can run in local CI or before a release without installing Playwright or a browser.
 */
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { auth, buildTestDeps } from "../apps/server/src/http/app-test-support.ts";
import { createHttpApp } from "../apps/server/src/http/app.ts";
import { createJob } from "../apps/server/src/runtime/index.ts";

const jsonHeaders = { ...auth, "Content-Type": "application/json" };

interface StepResult {
  name: string;
  ok: boolean;
  detail?: string;
}

async function main(): Promise<number> {
  const results: StepResult[] = [];
  const record = (name: string, ok: boolean, detail?: string) => {
    results.push({ name, ok, ...(detail ? { detail } : {}) });
    console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`);
  };

  try {
    const deps = buildTestDeps();
    const app = createHttpApp(deps);
    const runtime = await deps.getRuntime();

    const unauthenticated = await app.request("/api/metrics");
    record(
      "metrics endpoint requires bearer authentication",
      unauthenticated.status === 401,
      `status ${unauthenticated.status}`,
    );

    const healthResponse = await app.request("/api/health", { headers: auth });
    const healthBody = (await healthResponse.json()) as {
      ok?: boolean;
      checks?: Record<string, { ok?: boolean }>;
    };
    record(
      "GET /api/health is ok",
      healthResponse.status === 200 &&
        healthBody.ok === true &&
        Boolean(healthBody.checks?.["runtime"]?.ok) &&
        Boolean(healthBody.checks?.["storage"]?.ok),
      `status ${healthResponse.status}`,
    );

    const metricsResponse = await app.request("/api/metrics", { headers: auth });
    const metricsBody = (await metricsResponse.json()) as {
      schemaVersion?: string;
      counters?: unknown[];
      histograms?: unknown[];
    };
    record(
      "GET /api/metrics returns structured snapshot",
      metricsResponse.status === 200 &&
        metricsBody.schemaVersion === "trendpublish.metrics.v1" &&
        Array.isArray(metricsBody.counters) &&
        Array.isArray(metricsBody.histograms),
      `status ${metricsResponse.status}`,
    );

    const reportResponse = await app.request("/api/health/report", { headers: auth });
    const reportBody = (await reportResponse.json()) as {
      ok?: boolean;
      generatedAt?: string;
      checks?: Array<{ id?: string; severity?: string; suggestion?: string }>;
      summary?: { total?: number; ok?: number; warning?: number; error?: number };
    };
    const checkIds = new Set((reportBody.checks ?? []).map((check) => check.id));
    const summary = reportBody.summary;
    record(
      "GET /api/health/report returns structured checks and summary",
      reportResponse.status === 200 &&
        typeof reportBody.ok === "boolean" &&
        typeof reportBody.generatedAt === "string" &&
        Array.isArray(reportBody.checks) &&
        Boolean(summary) &&
        summary?.total === reportBody.checks?.length &&
        (summary?.ok ?? 0) + (summary?.warning ?? 0) + (summary?.error ?? 0) === summary?.total &&
        ["runtime", "database", "storage", "server", "sources.health", "proxy"].every((id) =>
          checkIds.has(id),
        ),
      `status ${reportResponse.status}, checks ${reportBody.checks?.length ?? 0}`,
    );

    const identityResponse = await app.request("/api/identities", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        name: "冒烟测试身份",
        enabled: true,
        positioning: "验证 API 端到端链路",
        audience: "工程团队",
        tone: "直接、清晰",
        forbiddenTopics: [],
      }),
    });
    const identityBody = (await identityResponse.json()) as {
      identity?: { id?: string; name?: string };
    };
    record(
      "POST /api/identities creates a config entity",
      identityResponse.status === 201 && Boolean(identityBody.identity?.id),
      `status ${identityResponse.status}`,
    );

    const sourceResponse = await app.request("/api/sources", {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({
        name: "冒烟测试 RSS",
        enabled: true,
        tags: ["smoke"],
        priorityWeight: 1,
        kind: "rss",
        config: { url: "https://example.com/feed.xml" },
      }),
    });
    const sourceBody = (await sourceResponse.json()) as { source?: { id?: string } };
    record(
      "POST /api/sources creates a config entity",
      sourceResponse.status === 201 && Boolean(sourceBody.source?.id),
      `status ${sourceResponse.status}`,
    );

    const workspaceResponse = await app.request("/api/workspace", { headers: auth });
    const workspaceBody = (await workspaceResponse.json()) as {
      workspace?: {
        identities?: Array<{ name?: string }>;
        sources?: Array<{ name?: string }>;
      };
    };
    record(
      "GET /api/workspace reflects created entities",
      workspaceResponse.status === 200 &&
        Boolean(
          workspaceBody.workspace?.identities?.some((item) => item.name === "冒烟测试身份"),
        ) &&
        Boolean(workspaceBody.workspace?.sources?.some((item) => item.name === "冒烟测试 RSS")),
      `status ${workspaceResponse.status}`,
    );

    const run = await runtime.runs.createRun({ kind: "content", trigger: { kind: "manual" } });
    const session = await runtime.runs.createMainSession(run.id);
    await runtime.jobs.create(
      createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
    );

    const cancelResponse = await app.request(`/api/runs/${run.id}/cancel`, {
      method: "POST",
      headers: auth,
    });
    const cancelBody = (await cancelResponse.json()) as {
      run?: { status?: string };
    };
    record(
      "POST /api/runs/:runId/cancel cancels an active run",
      cancelResponse.status === 202 && cancelBody.run?.status === "cancelled",
      `status ${cancelResponse.status}, run ${cancelBody.run?.status ?? "unknown"}`,
    );

    const detailResponse = await app.request(`/api/runs/${run.id}`, { headers: auth });
    const detailBody = (await detailResponse.json()) as { run?: { status?: string } };
    record(
      "GET /api/runs/:runId shows the cancelled state",
      detailResponse.status === 200 && detailBody.run?.status === "cancelled",
      `status ${detailResponse.status}`,
    );

    const metricsAfter = await app.request("/api/metrics", { headers: auth });
    const metricsAfterBody = (await metricsAfter.json()) as {
      counters?: Array<{ name?: string; labels?: Record<string, string>; value?: number }>;
    };
    const cancellationCounter = metricsAfterBody.counters?.find(
      (counter) =>
        counter.name === "run_cancellations_total" &&
        counter.labels?.["kind"] === "content" &&
        (counter.value ?? 0) >= 1,
    );
    record(
      "GET /api/metrics records run cancellation",
      metricsAfter.status === 200 && Boolean(cancellationCounter),
      `value ${cancellationCounter?.value ?? 0}`,
    );
  } catch (error) {
    record("smoke test completed without exceptions", false, describeError(error));
  }

  const failed = results.filter((result) => !result.ok);
  console.log(
    `\n${results.length - failed.length}/${results.length} smoke checks passed${
      failed.length ? ` (${failed.length} failed)` : ""
    }`,
  );
  return failed.length === 0 ? 0 : 1;
}

function describeError(error: unknown): string {
  return error instanceof Error ? (error.stack ?? error.message) : String(error);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
