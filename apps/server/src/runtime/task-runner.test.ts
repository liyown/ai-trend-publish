import { expect, test } from "vitest";
import { JobCancellationRegistry } from "./cancellation.ts";
import { MemoryTaskStore } from "./memory-task-store.ts";
import { TaskRunner } from "./task-runner.ts";
import {
  TaskFingerprintConflictError,
  TaskNeedsAttentionError,
  UnknownTaskOutcomeError,
} from "./task.ts";

test("completed tasks replay without executing again", async () => {
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store).forJob("job-1");
  let calls = 0;
  const execute = async () => ({ value: ++calls });

  expect(await task.run(spec({ value: 1 }), execute)).toEqual({ value: 1 });
  expect(await task.run(spec({ value: 1 }), execute)).toEqual({ value: 1 });
  expect(calls).toBe(1);
});

test("task fingerprint rejects changed input under the same task id", async () => {
  const task = new TaskRunner(new MemoryTaskStore()).forJob("job-1");
  await task.run(spec({ value: 1 }), async () => "first");
  await expect(task.run(spec({ value: 2 }), async () => "second")).rejects.toBeInstanceOf(
    TaskFingerprintConflictError,
  );
});

test("optional task failure is checkpointed as degraded", async () => {
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store).forJob("job-1");
  let calls = 0;
  const optional = {
    ...spec({ value: 1 }),
    optional: true,
    fallback: () => "fallback",
  };

  expect(
    await task.run(optional, async () => {
      calls += 1;
      throw new Error("image provider unavailable");
    }),
  ).toBe("fallback");
  expect(await task.run(optional, async () => "unexpected")).toBe("fallback");
  expect(calls).toBe(1);
  expect((await store.get("job-1", "example"))?.status).toBe("degraded");
});

test("unsafe unknown outcome is never replayed as a retry", async () => {
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store).forJob("job-1");
  let calls = 0;

  await expect(
    task.run({ ...spec({ package: "p1" }), effect: "unsafe" }, async () => {
      calls += 1;
      throw new UnknownTaskOutcomeError("create draft timed out");
    }),
  ).rejects.toBeInstanceOf(TaskNeedsAttentionError);
  await expect(
    task.run({ ...spec({ package: "p1" }), effect: "unsafe" }, async () => "duplicate"),
  ).rejects.toBeInstanceOf(TaskNeedsAttentionError);
  expect(calls).toBe(1);
});

test("manual resolution clears an unknown outcome to failed or succeeded", async () => {
  const now = "2026-07-14T00:00:00.000Z";
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store).forJob("job-1");
  await expect(
    task.run({ ...spec({ package: "p1" }), effect: "unsafe" }, async () => {
      throw new UnknownTaskOutcomeError("create draft timed out");
    }),
  ).rejects.toBeInstanceOf(TaskNeedsAttentionError);

  // 核销为「未发生」→ Failed，解锁重试。
  await store.resolve("job-1", "example", { outcome: "failed", error: "确认未创建" }, now);
  expect(
    await task.run({ ...spec({ package: "p1" }), effect: "unsafe" }, async () => "created"),
  ).toBe("created");

  // 核销为「已发生」→ Succeeded，回放补录结果而非重复执行。
  const store2 = new MemoryTaskStore();
  const task2 = new TaskRunner(store2).forJob("job-2");
  await expect(
    task2.run({ ...spec({ package: "p2" }), effect: "unsafe" }, async () => {
      throw new UnknownTaskOutcomeError("response lost");
    }),
  ).rejects.toBeInstanceOf(TaskNeedsAttentionError);
  await store2.resolve(
    "job-2",
    "example",
    { outcome: "succeeded", output: { mediaId: "m1" } },
    now,
  );
  expect(
    await task2.run({ ...spec({ package: "p2" }), effect: "unsafe" }, async () => "duplicate"),
  ).toEqual({ mediaId: "m1" });

  // 非 Unknown 状态不可核销。
  await expect(
    store2.resolve("job-2", "example", { outcome: "failed", error: "x" }, now),
  ).rejects.toThrow(/不处于未知状态/);
});

test("transient tasks stream lifecycle without persisting input or output", async () => {
  const store = new MemoryTaskStore();
  const activities: unknown[] = [];
  const task = new TaskRunner(store, {
    activities: {
      async onTaskActivity(activity) {
        activities.push(activity);
      },
    },
  }).forJob("job-1");
  let calls = 0;
  const transient = { ...spec({ prompt: "private" }), transient: true };

  expect(await task.run(transient, async () => `raw-${++calls}`)).toBe("raw-1");
  expect(await task.run(transient, async () => `raw-${++calls}`)).toBe("raw-2");
  expect(await store.get("job-1", "example")).toBeNull();
  expect(JSON.stringify(activities)).not.toContain("private");
  expect(JSON.stringify(activities)).not.toContain("raw-");
});

function spec(input: unknown) {
  return { id: "example", version: "1", input };
}

test("resetStaleCheckpoints replaces changed Pure task inputs instead of blocking resume", async () => {
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store, { resetStaleCheckpoints: true }).forJob("job-reset");
  expect(await task.run(spec({ value: 1 }), async () => "first")).toBe("first");
  expect(await task.run(spec({ value: 2 }), async () => "second")).toBe("second");
});

test("resetStaleCheckpoints never overrides Unsafe checkpoints", async () => {
  const store = new MemoryTaskStore();
  const task = new TaskRunner(store, { resetStaleCheckpoints: true }).forJob("job-unsafe");
  await task.run({ ...spec({ value: 1 }), effect: "unsafe" }, async () => "first");
  await expect(
    task.run({ ...spec({ value: 2 }), effect: "unsafe" }, async () => "second"),
  ).rejects.toBeInstanceOf(TaskFingerprintConflictError);
});

test("cancelling a job aborts its running task and records a cancelled activity", async () => {
  const registry = new JobCancellationRegistry();
  const store = new MemoryTaskStore();
  const activities: Array<{ status?: string; error?: string }> = [];
  const runner = new TaskRunner(store, {
    signalForJob: (jobId) => registry.signal(jobId),
    activities: {
      async onTaskActivity(activity) {
        activities.push(activity);
      },
    },
  });
  let markStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const execution = runner.forJob("job-cancel").run(spec({ value: 1 }), async (signal) => {
    markStarted();
    return await new Promise<string>((_resolve, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  });

  await started;
  registry.cancel("job-cancel");
  await expect(execution).rejects.toBeTruthy();

  const record = await store.get("job-cancel", "example");
  expect(record?.status).toBe("failed");
  expect(record?.error).toBe("任务已取消");
  expect(activities.at(-1)).toMatchObject({ status: "cancelled", error: "任务已取消" });
});

test("cancelling an unsafe task marks its outcome unknown for manual confirmation", async () => {
  const registry = new JobCancellationRegistry();
  const store = new MemoryTaskStore();
  const runner = new TaskRunner(store, {
    signalForJob: (jobId) => registry.signal(jobId),
  });
  let markStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const execution = runner
    .forJob("job-cancel-unsafe")
    .run({ ...spec({ value: 1 }), effect: "unsafe" }, async (signal) => {
      markStarted();
      return await new Promise<string>((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason);
        else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });

  await started;
  registry.cancel("job-cancel-unsafe");
  await expect(execution).rejects.toBeInstanceOf(TaskNeedsAttentionError);

  const record = await store.get("job-cancel-unsafe", "example");
  expect(record?.status).toBe("unknown");
  expect(record?.error).toContain("无法确认外部副作用");
});

test("a task whose job was cancelled before execution is failed as cancelled, not unknown", async () => {
  const registry = new JobCancellationRegistry();
  const store = new MemoryTaskStore();
  const activities: Array<{ status?: string; error?: string }> = [];
  const runner = new TaskRunner(store, {
    signalForJob: (jobId) => registry.signal(jobId),
    activities: {
      async onTaskActivity(activity) {
        activities.push(activity);
      },
    },
  });
  registry.cancel("job-pre-cancelled");
  let executed = 0;
  await expect(
    runner
      .forJob("job-pre-cancelled")
      .run({ ...spec({ package: "p1" }), effect: "unsafe" }, async () => {
        executed += 1;
        return "unexpected";
      }),
  ).rejects.toBeTruthy();
  expect(executed).toBe(0);
  const record = await store.get("job-pre-cancelled", "example");
  expect(record?.status).toBe("failed");
  expect(record?.error).toBe("任务已取消");
  expect(activities.at(-1)).toMatchObject({ status: "cancelled" });
});

test("a stale task attempt cannot overwrite a newer checkpoint", async () => {
  const store = new MemoryTaskStore();
  const base = {
    jobId: "stale-job",
    taskId: "task",
    fingerprint: "fp",
    version: "1",
    effect: "pure" as const,
    leaseMs: 1,
  };
  const first = await store.claim({ ...base, now: "2026-01-01T00:00:00.000Z" });
  expect(first.kind).toBe("claimed");
  await store.expireLeases("stale-job", "2026-01-01T00:00:01.000Z");
  const second = await store.claim({ ...base, now: "2026-01-01T00:00:02.000Z" });
  expect(second.kind).toBe("claimed");
  expect(second.record.attempt).toBe(2);
  await store.succeed("stale-job", "task", "newer", "2026-01-01T00:00:03.000Z", 2);
  await expect(
    store.fail("stale-job", "task", "stale", "2026-01-01T00:00:04.000Z", 1),
  ).rejects.toThrow(/没有处于运行状态|尝试版本/);
  expect((await store.get("stale-job", "task"))?.output).toBe("newer");
});

test("copyCheckpoints reuses succeeded tasks under a new job id", async () => {
  const store = new MemoryTaskStore();
  await new TaskRunner(store).forJob("old-job").run(spec({ value: 1 }), async () => "original");
  const copied = await store.copyCheckpoints?.(
    "old-job",
    "new-job",
    (task) => task.taskId === "example",
    "2026-01-01T00:00:00.000Z",
  );
  expect(copied).toBe(1);
  const output = await new TaskRunner(store)
    .forJob("new-job")
    .run(spec({ value: 1 }), async () => "must-not-run");
  expect(output).toBe("original");
});
