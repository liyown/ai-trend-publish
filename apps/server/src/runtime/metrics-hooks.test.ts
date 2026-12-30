import { expect, test } from "vitest";
import { METRIC_NAMES, MetricsRegistry } from "#shared/observability";
import { MemoryJobStore, createJob } from "./job.ts";
import { MemoryTaskStore } from "./memory-task-store.ts";
import { RuntimeEventHub } from "./events.ts";
import { MemoryRunStore, RunKind, RunManager, RunTriggerKind } from "./run.ts";
import { TaskRunner } from "./task-runner.ts";
import { UnknownTaskOutcomeError } from "./task.ts";

test("RunManager cancelRun increments the run cancellation counter once", async () => {
  const metrics = new MetricsRegistry();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(
    new MemoryRunStore(),
    jobs,
    new RuntimeEventHub(),
    () => new Date("2026-08-04T12:00:00.000Z"),
    metrics,
  );
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  await jobs.create(
    createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
  );

  const detail = await manager.cancelRun(run.id);
  expect(detail?.run.status).toBe("cancelled");
  expect(metrics.counterValue(METRIC_NAMES.RunCancellations, { kind: RunKind.Content })).toBe(1);
});

test("TaskRunner records task failures and successful retry recoveries", async () => {
  const metrics = new MetricsRegistry();
  const runner = new TaskRunner(new MemoryTaskStore(), { metrics });
  const spec = { id: "render", version: "1", input: { value: 1 } };

  await expect(
    runner.forJob("job-fail").run(spec, async () => {
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");
  expect(metrics.counterValue(METRIC_NAMES.TaskFailures, { outcome: "failed" })).toBe(1);

  expect(await runner.forJob("job-fail").run(spec, async () => "ok")).toBe("ok");
  expect(metrics.counterValue(METRIC_NAMES.TaskRecoveries, { kind: "retry" })).toBe(1);
});

test("TaskRunner records unknown unsafe outcomes and optional fallbacks", async () => {
  const metrics = new MetricsRegistry();
  const runner = new TaskRunner(new MemoryTaskStore(), { metrics });

  await expect(
    runner
      .forJob("job-unsafe")
      .run({ id: "publish", version: "1", input: {}, effect: "unsafe" }, async () => {
        throw new UnknownTaskOutcomeError("timeout");
      }),
  ).rejects.toThrow();
  expect(metrics.counterValue(METRIC_NAMES.TaskFailures, { outcome: "needs_attention" })).toBe(1);

  const fallback = {
    id: "image",
    version: "1",
    input: {},
    optional: true,
    fallback: () => "placeholder",
  };
  expect(
    await runner.forJob("job-fallback").run(fallback, async () => {
      throw new Error("provider down");
    }),
  ).toBe("placeholder");
  expect(metrics.counterValue(METRIC_NAMES.TaskRecoveries, { kind: "fallback" })).toBe(1);

  await expect(
    runner
      .forJob("job-transient")
      .run({ id: "stream", version: "1", input: {}, transient: true }, async () => {
        throw new Error("stream failed");
      }),
  ).rejects.toThrow("stream failed");
  expect(metrics.counterValue(METRIC_NAMES.TaskFailures, { outcome: "failed" })).toBe(1);
});
