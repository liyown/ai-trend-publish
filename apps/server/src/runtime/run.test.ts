import { expect, test } from "vitest";
import { EventedJobStore, MemoryJobStore, createJob, finishJob, startJob } from "./job.ts";
import { JobCancellationRegistry } from "./cancellation.ts";
import { RuntimeEventHub } from "./events.ts";
import { MemoryRunStore, RunKind, RunManager, RunStatus, RunTriggerKind } from "./run.ts";

test("run manager persists task activity before publishing it", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const events = new RuntimeEventHub();
  const manager = new RunManager(store, jobs, events, () => new Date("2026-08-04T12:00:00Z"));
  const appendActivity = store.appendActivity.bind(store);
  let persisted = false;
  store.appendActivity = async (activity) => {
    const saved = await appendActivity(activity);
    persisted = true;
    return saved;
  };
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Debug },
    planId: "plan-1",
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", { planId: "plan-1" }, new Date("2026-08-04T12:00:00Z"), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  let persistedWhenPublished = false;
  events.subscribe((event) => {
    if (event.type !== "run.activity") return;
    persistedWhenPublished = persisted;
  });

  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/tool/1/1-search_sources",
    attempt: 1,
    effect: "pure",
    input: { query: "AI", apiKey: "must-not-leak" },
    status: "running",
    occurredAt: "2026-08-04T12:00:01Z",
  });

  const activity = (await store.listActivities(run.id))[0]!;
  expect(persistedWhenPublished).toBe(true);
  expect(activity.kind).toBe("tool_call");
  expect(JSON.stringify(activity.input)).not.toContain("must-not-leak");
});

test("content run becomes partial when generation succeeds and a publication fails", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Automation, automationId: "automation-1" },
  });
  const main = await manager.createMainSession(run.id);
  await store.updateSession({
    ...main,
    status: RunStatus.Succeeded,
    updatedAt: new Date().toISOString(),
  });
  const publication = await manager.ensurePublicationSession(run.id, {
    destinationId: "destination-1",
    accountId: "account-1",
    accountName: "公众号",
    channel: "weixin",
    publicationType: "article",
  });
  await store.updateSession({
    ...publication,
    status: RunStatus.Failed,
    updatedAt: new Date().toISOString(),
  });
  const outer = await jobs.create(createJob("automation.run", {}, new Date(), { runId: run.id }));
  await manager.onJobChanged({ ...outer, status: "degraded", updatedAt: new Date().toISOString() });

  expect((await store.getRun(run.id))?.status).toBe(RunStatus.Partial);
});

test("model turn activity keeps lifecycle state without persisting raw model payload", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Debug },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
  );

  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/turn/1",
    attempt: 1,
    effect: "idempotent",
    input: { messages: [{ role: "user", content: "private prompt" }] },
    status: "running",
    occurredAt: "2026-08-04T12:00:00.000Z",
  });
  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/turn/1",
    attempt: 1,
    effect: "idempotent",
    output: { content: "raw assistant text", toolCalls: [{ arguments: "secret args" }] },
    status: "succeeded",
    occurredAt: "2026-08-04T12:00:01.000Z",
  });

  const activity = (await store.listActivities(run.id))[0]!;
  expect(activity.kind).toBe("model_turn");
  expect(activity.status).toBe("succeeded");
  expect(activity.input).toBeUndefined();
  expect(activity.output).toBeUndefined();
  expect(JSON.stringify(activity)).not.toContain("raw assistant text");
  expect(JSON.stringify(activity)).not.toContain("secret args");
});

test("interrupted jobs close model activities that were left running", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const events = new RuntimeEventHub();
  const manager = new RunManager(store, jobs, events);
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date("2026-08-04T12:00:00Z"), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/turn/2",
    attempt: 1,
    effect: "idempotent",
    status: "running",
    occurredAt: "2026-08-04T12:00:01.000Z",
  });

  await manager.onJobChanged(
    finishJob(
      job,
      "needs_attention",
      { error: "本地服务在任务执行期间重启" },
      new Date("2026-08-04T12:00:02Z"),
    ),
  );

  const activity = (await store.listActivities(run.id))[0]!;
  expect(activity.status).toBe("needs_attention");
  expect(activity.finishedAt).toBe("2026-08-04T12:00:02.000Z");
  expect(activity.error).toBe("服务重启，本轮执行已中断");
});

test("startup reconciliation repairs stale interrupted activities", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
  );
  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/turn/1",
    attempt: 1,
    effect: "idempotent",
    status: "running",
    occurredAt: "2026-08-04T12:00:01.000Z",
  });
  await store.updateSession({
    ...(await store.getSession(session.id))!,
    status: RunStatus.NeedsAttention,
    finishedAt: "2026-08-04T12:00:03.000Z",
    updatedAt: "2026-08-04T12:00:03.000Z",
  });

  await manager.reconcileInterruptedActivities();

  expect((await store.listActivities(run.id))[0]).toMatchObject({
    status: "needs_attention",
    finishedAt: "2026-08-04T12:00:03.000Z",
  });
});

test("resuming an interrupted job clears stale run and session errors", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date("2026-08-04T12:00:00Z"), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  const interrupted = finishJob(
    job,
    "needs_attention",
    { error: "本地服务在任务执行期间重启" },
    new Date("2026-08-04T12:00:01Z"),
  );
  await manager.onJobChanged(interrupted);

  await manager.onJobChanged(startJob(interrupted, new Date("2026-08-04T12:00:02Z")));

  expect(await store.getRun(run.id)).toMatchObject({ status: RunStatus.Running });
  expect((await store.getRun(run.id))?.error).toBeUndefined();
  expect((await store.getSession(session.id))?.error).toBeUndefined();
});

test("content run fails when the outer automation job fails before starting the main session", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Automation, automationId: "automation-1" },
  });
  await manager.createMainSession(run.id);
  const outer = await jobs.create(createJob("automation.run", {}, new Date(), { runId: run.id }));
  await manager.onJobChanged(finishJob(outer, "failed", { error: "自动化任务不存在或已停用" }));

  const updated = await store.getRun(run.id);
  expect(updated?.status).toBe(RunStatus.Failed);
  expect(updated?.error).toBe("自动化任务不存在或已停用");
});

test("recoverable tool failures keep the session running without leaving a stale error", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date("2026-08-04T12:00:00Z"), {
      runId: run.id,
      sessionId: session.id,
    }),
  );

  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/tool/1/1-browse_feed/abc",
    attempt: 1,
    effect: "pure",
    status: "failed",
    error: "无法连接外部服务",
    occurredAt: "2026-08-04T12:00:01Z",
  });

  const failedSession = await store.getSession(session.id);
  expect(failedSession?.status).toBe(RunStatus.Running);
  expect(failedSession?.error).toBeUndefined();
  const activities = await store.listActivities(run.id);
  expect(activities[0]?.error).toBe("无法连接外部服务");

  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/turn/2",
    attempt: 1,
    effect: "pure",
    status: "running",
    occurredAt: "2026-08-04T12:00:02Z",
  });
  const runningSession = await store.getSession(session.id);
  expect(runningSession?.status).toBe(RunStatus.Running);
  expect(runningSession?.error).toBeUndefined();
});

test("cancelling a run marks active jobs, sessions and activities cancelled and aborts signals", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const events = new RuntimeEventHub();
  const manager = new RunManager(store, jobs, events);
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const created = await jobs.create(
    createJob("article.generate", {}, new Date("2026-08-04T12:00:00Z"), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  const claim = await jobs.claim({
    id: created.id,
    type: "article.generate",
    now: "2026-08-04T12:00:01Z",
  });
  await manager.onJobChanged(claim.record);
  await manager.onTaskActivity({
    jobId: created.id,
    taskId: "react/agent/tool/1/1-search_web/abc",
    attempt: 1,
    effect: "pure",
    status: "running",
    occurredAt: "2026-08-04T12:00:02Z",
  });
  const registry = new JobCancellationRegistry();

  const detail = await manager.cancelRun(run.id, registry);

  expect(detail?.run.status).toBe(RunStatus.Cancelled);
  expect(detail?.sessions[0]?.status).toBe(RunStatus.Cancelled);
  expect((await jobs.get(created.id))?.status).toBe("cancelled");
  expect(registry.signal(created.id).aborted).toBe(true);
  const activities = await store.listActivities(run.id);
  expect(activities[0]?.status).toBe("cancelled");
  const claimAgain = await jobs.claim({
    id: created.id,
    type: "article.generate",
    now: "2026-08-04T12:00:03Z",
  });
  expect(claimAgain.kind).toBe("terminal");
});

test("cancelRun publishes job lifecycle events through the evented job store", async () => {
  const runStore = new MemoryRunStore();
  const storedJobs = new MemoryJobStore();
  const events = new RuntimeEventHub();
  let managerRef: RunManager | undefined;
  const jobs = new EventedJobStore(storedJobs, events, {
    onJobChanged: async (job) => {
      await managerRef?.onJobChanged(job);
    },
  });
  const manager = new RunManager(runStore, jobs, events);
  managerRef = manager;
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date(), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  await jobs.claim({ id: job.id, type: "article.generate", now: new Date().toISOString() });
  const lifecycle: Array<{ status?: unknown }> = [];
  events.subscribe((event) => {
    if (event.type === "job.status.changed" && event.jobId === job.id) {
      lifecycle.push(event.data as { status?: unknown });
    }
  });
  const registry = new JobCancellationRegistry();

  await manager.cancelRun(run.id, registry);

  expect(lifecycle.at(-1)?.status).toBe("cancelled");
  expect(registry.signal(job.id).aborted).toBe(true);
  // An already-settled job status cannot be overwritten by a stale transition.
  const stale = await jobs.updateWhereStatus(job.id, ["running"], (current) => ({
    ...current,
    status: "failed",
  }));
  expect(stale).toBeNull();
});

test("a late running activity cannot resurrect a cancelled session or run", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const events = new RuntimeEventHub();
  const manager = new RunManager(store, jobs, events);
  const run = await manager.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const session = await manager.createMainSession(run.id);
  const job = await jobs.create(
    createJob("article.generate", {}, new Date(), { runId: run.id, sessionId: session.id }),
  );
  await jobs.claim({ id: job.id, type: "article.generate", now: new Date().toISOString() });
  await manager.onJobChanged(await jobs.get(job.id));
  const registry = new JobCancellationRegistry();
  await manager.cancelRun(run.id, registry);

  await manager.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/tool/9/1-search_web/late",
    attempt: 1,
    effect: "pure",
    status: "running",
    occurredAt: new Date().toISOString(),
  });

  expect((await store.getSession(session.id))?.status).toBe(RunStatus.Cancelled);
  expect((await store.getRun(run.id))?.status).toBe(RunStatus.Cancelled);
});

test("a publication run with one succeeded destination stays partial after a failed retry job", async () => {
  const store = new MemoryRunStore();
  const jobs = new MemoryJobStore();
  const manager = new RunManager(store, jobs, new RuntimeEventHub());
  const run = await manager.createRun({
    kind: RunKind.Publication,
    trigger: { kind: RunTriggerKind.Manual },
  });
  const succeeded = await manager.ensurePublicationSession(run.id, {
    destinationId: "a",
    accountId: "acc-a",
    accountName: "A",
    channel: "weixin",
    publicationType: "article",
  });
  const failed = await manager.ensurePublicationSession(run.id, {
    destinationId: "b",
    accountId: "acc-b",
    accountName: "B",
    channel: "weixin",
    publicationType: "article",
  });
  await store.updateSession({
    ...succeeded,
    status: RunStatus.Succeeded,
    updatedAt: new Date().toISOString(),
  });
  await store.updateSession({
    ...failed,
    status: RunStatus.Failed,
    updatedAt: new Date().toISOString(),
  });
  const job = await jobs.create(createJob("content.publish", {}, new Date(), { runId: run.id }));
  await manager.onJobChanged(finishJob(job, "failed", { error: "retry failed" }));

  expect((await store.getRun(run.id))?.status).toBe(RunStatus.Partial);
});
