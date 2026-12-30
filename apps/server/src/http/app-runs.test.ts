import { test } from "vitest";
import { assert, assertEquals } from "#shared/test";
import { createWorkspaceEntity, MemoryWorkspaceRepository } from "#workspace";
import {
  EventedJobStore,
  MemoryJobStore,
  MemoryTaskStore,
  RuntimeEventHub,
  MemoryRunStore,
  RunManager,
  createJob,
  finishJob,
  startJob,
} from "#runtime";
import {
  ChannelRegistry,
  PublicationRunner,
  PublishingApplication,
  publicationDestinationId,
} from "#publishing";
import { ChannelId, WorkspaceKind, WritingStyleMode } from "@trendpublish/contracts";
import type { ApplicationRuntime } from "../application/runtime.ts";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

test("API requires bearer authentication", async () => {
  const response = await createHttpApp(buildTestDeps()).request("/api/health");
  assertEquals(response.status, 401);
  const body = (await response.json()) as { error: string };
  assertEquals(body.error, "未授权的访问");
});

test("article generation returns a queued job before background execution", async () => {
  const jobs = new MemoryJobStore();
  const workspace = new MemoryWorkspaceRepository();
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account-plan-live",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "weixin-plan-live",
      settings: {},
    }),
  );
  await workspace.save(
    WorkspaceKind.ContentPlan,
    createWorkspaceEntity({
      id: "plan-live",
      name: "可发布方案",
      enabled: true,
      identityId: "identity-live",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      connections: { chat: "chat-live" },
      publishing: {
        destinations: [{ accountId: "account-plan-live", publicationType: "article" }],
      },
    }),
  );
  const scheduled: Array<() => Promise<unknown>> = [];
  const deps = buildTestDeps({
    workspace,
    jobs,
    automations: {
      createRunJob: (input: unknown, options: { runId?: string }) =>
        jobs.create(
          createJob("automation.run", input, new Date("2026-07-18T12:00:00.000Z"), {
            runId: options.runId,
          }),
        ),
      resume: () => Promise.resolve(undefined),
    } as never,
    background: {
      start(_name, task) {
        scheduled.push(task);
      },
    },
  });

  const response = await createHttpApp(deps).request("/api/articles", {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ planId: "plan-live" }),
  });
  const body = (await response.json()) as {
    job: { status: string; id: string };
    run: { id: string; status: string };
  };

  assertEquals(response.status, 202);
  assertEquals(body.job.status, "queued");
  assert(body.run.id.startsWith("run-"));
  assertEquals(body.run.status, "queued");
  assertEquals(scheduled.length, 1);
  assertEquals((await jobs.get(body.job.id))?.status, "queued");
  const detail = await (await deps.getRuntime()).runs.getDetail(body.run.id);
  assertEquals(detail?.sessions.map((session) => session.kind).sort(), ["main", "publication"]);
});

test("run endpoints replay durable activities and keep raw model output transient", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const run = await runtime.runs.createRun({
    kind: "content",
    trigger: { kind: "debug" },
    planId: "plan-live",
  });
  const session = await runtime.runs.createMainSession(run.id);
  const job = await runtime.jobs.create(
    createJob("article.generate", { planId: "plan-live" }, new Date(), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  await runtime.runs.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/tool/1/1-search_sources",
    attempt: 1,
    effect: "pure",
    input: { query: "AI" },
    status: "running",
    occurredAt: "2026-08-04T12:00:00.000Z",
  });

  const detailResponse = await createHttpApp(deps).request(`/api/runs/${run.id}`, {
    headers: auth,
  });
  const detail = (await detailResponse.json()) as { run: { id: string }; sessions: unknown[] };
  assertEquals(detailResponse.status, 200);
  assertEquals(detail.run.id, run.id);
  assertEquals(detail.sessions.length, 1);

  const activityResponse = await createHttpApp(deps).request(`/api/runs/${run.id}/events`, {
    headers: auth,
  });
  const activityReader = activityResponse.body!.getReader();
  const activityFrame = new TextDecoder().decode((await activityReader.read()).value);
  assert(activityFrame.includes("event: activity"));
  assert(activityFrame.includes("search sources"));
  await runtime.runs.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/tool/1/1-search_sources",
    attempt: 1,
    effect: "pure",
    output: { count: 2 },
    status: "succeeded",
    occurredAt: "2026-08-04T12:00:01.000Z",
  });
  const completedActivityFrame = new TextDecoder().decode((await activityReader.read()).value);
  await activityReader.cancel();
  assert(completedActivityFrame.includes('"status":"succeeded"'));
  assert(completedActivityFrame.includes("id: 2"));

  const modelResponse = await createHttpApp(deps).request(`/api/runs/${run.id}/model-stream`, {
    headers: auth,
  });
  const modelReader = modelResponse.body!.getReader();
  await modelReader.read();
  const lateJob = await runtime.jobs.create(
    createJob("article.generate", { planId: "plan-live" }, new Date(), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  runtime.events.publish({
    type: "agent.response.delta",
    jobId: lateJob.id,
    taskId: "react/agent/turn/1",
    data: { turn: 1, delta: "raw-live-only", accumulatedCharacters: 13 },
  });
  const modelFrame = new TextDecoder().decode((await modelReader.read()).value);
  await modelReader.cancel();
  assert(modelFrame.includes("raw-live-only"));
  assertEquals((await runtime.runs.store.listActivities(run.id)).length, 1);
});

test("run recovery accepts interrupted needs-attention jobs", async () => {
  const jobs = new MemoryJobStore();
  const runs = new RunManager(new MemoryRunStore(), jobs, new RuntimeEventHub());
  const run = await runs.createRun({ kind: "content", trigger: { kind: "manual" } });
  const session = await runs.createMainSession(run.id);
  const interrupted = finishJob(
    createJob("article.generate", { planId: "plan-live" }, new Date(), {
      runId: run.id,
      sessionId: session.id,
    }),
    "needs_attention",
    { error: "服务重启" },
  );
  await jobs.create(interrupted);
  const scheduled: Array<() => Promise<unknown>> = [];
  const deps = buildTestDeps({
    jobs,
    runs,
    articles: {
      async resume(jobId: string) {
        const claim = await jobs.claim({
          id: jobId,
          type: "article.generate",
          now: new Date().toISOString(),
        });
        if (claim.kind !== "claimed") return claim.record;
        return await jobs.update(finishJob(claim.record, "succeeded"));
      },
    } as never,
    background: {
      start(_name, task) {
        scheduled.push(task);
      },
    },
  });

  const response = await createHttpApp(deps).request(`/api/runs/${run.id}/resume`, {
    method: "POST",
    headers: auth,
  });

  assertEquals(response.status, 202);
  assertEquals(scheduled.length, 1);
  await scheduled[0]!();
  assertEquals((await jobs.get(interrupted.id))?.status, "succeeded");
});

test("reconcile confirms an unknown publication side effect and records a ledger receipt", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const jobs = new MemoryJobStore();
  const tasks = new MemoryTaskStore();
  const events = new RuntimeEventHub();
  const runs = new RunManager(new MemoryRunStore(), jobs, events);
  const publishing = new PublishingApplication({
    workspace,
    jobs,
    tasks,
    publishing: new PublicationRunner(new ChannelRegistry([])),
    events,
    runs,
  });
  const deps = buildTestDeps({ workspace, jobs, tasks, events, runs, publishing });
  const runtime = await deps.getRuntime();
  const now = "2026-08-04T12:00:00.000Z";

  const run = await runtime.runs.createRun({
    kind: "publication",
    trigger: { kind: "manual" },
    packageId: "package-reconcile",
  });
  const destinationId = "destination-reconcile";
  const session = await runtime.runs.ensurePublicationSession(run.id, {
    destinationId,
    accountId: "account-reconcile",
    accountName: "核销公众号",
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
  });
  const job = await runtime.jobs.create(
    createJob("content.publish", { packageId: "package-reconcile", destinations: [] }, new Date(), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  await runtime.runs.attachJob(run.id, session.id, job.id);
  await runtime.jobs.update(finishJob(job, "needs_attention", { error: "微信返回 -1" }));
  const attached = (await runtime.runs.store.getSession(session.id))!;
  await runtime.runs.store.updateSession({
    ...attached,
    status: "needs_attention",
    error: "微信返回 -1",
    updatedAt: now,
  });
  const taskId = `destination:${destinationId}/publish/create-draft`;
  await runtime.tasks.claim({
    jobId: job.id,
    taskId,
    fingerprint: "reconcile-fp",
    version: "4",
    effect: "unsafe",
    leaseMs: 60_000,
    now,
  });
  await runtime.tasks.markUnknown(job.id, taskId, "微信返回 -1", now);

  const app = createHttpApp(deps);
  const response = await app.request(
    `/api/runs/${run.id}/destinations/${destinationId}/reconcile`,
    {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ outcome: "created", externalId: "media-1" }),
    },
  );

  assertEquals(response.status, 200);
  assertEquals(((await response.json()) as { status: string }).status, "succeeded");
  assertEquals((await runtime.tasks.get(job.id, taskId))?.status, "succeeded");
  const detail = await runtime.runs.getDetail(run.id);
  assertEquals(
    detail?.sessions.find((item) => item.destination?.destinationId === destinationId)?.status,
    "succeeded",
  );
  assertEquals(detail?.run.status, "succeeded");
  assertEquals(detail?.run.error, undefined);
  const publications = await runtime.workspace.list(WorkspaceKind.Publication);
  assert(
    publications.some(
      (publication) =>
        publication.packageId === "package-reconcile" &&
        publication.batch.destinations.some(
          (destination) =>
            destination.destinationId === destinationId &&
            destination.status === "succeeded" &&
            destination.receipt?.externalId === "media-1",
        ),
    ),
  );

  // 已核销的目的地不再处于需要确认状态，重复核销被拒绝。
  const again = await app.request(`/api/runs/${run.id}/destinations/${destinationId}/reconcile`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ outcome: "not_created" }),
  });
  assertEquals(again.status, 409);
});

test("publication session preview exposes complete safe HTML and its selected cover", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const run = await runtime.runs.createRun({
    kind: "publication",
    trigger: { kind: "manual" },
    packageId: "package-preview",
  });
  const destinationId = "destination-preview";
  const session = await runtime.runs.ensurePublicationSession(run.id, {
    destinationId,
    accountId: "account-preview",
    accountName: "预览公众号",
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
  });
  const job = await runtime.jobs.create(
    createJob("content.publish", { packageId: "package-preview", destinations: [] }, new Date(), {
      runId: run.id,
    }),
  );
  await runtime.runs.attachJob(run.id, session.id, job.id);
  const taskId = `destination:${destinationId}/prepare`;
  await runtime.tasks.claim({
    jobId: job.id,
    taskId,
    fingerprint: "preview-fingerprint",
    version: "1",
    effect: "pure",
    leaseMs: 60_000,
    now: "2026-08-04T12:00:00.000Z",
  });
  const fullHtml = `<section>${"完整微信正文".repeat(180)}<img src="asset://cover-image"></section>`;
  const coverSource = "data:image/png;base64,aW1hZ2U=";
  await runtime.objects.put({
    key: "assets/preview-cover.png",
    body: new TextEncoder().encode("image"),
    contentType: "image/png",
    metadata: { internal: "must-not-leak" },
  });
  await runtime.tasks.succeed(
    job.id,
    taskId,
    {
      title: "微信渠道稿",
      digest: "渠道摘要",
      body: { format: "html", content: fullHtml },
      assets: [
        {
          id: "cover-image",
          mediaType: "image",
          source: { uri: "object://assets/preview-cover.png" },
          mimeType: "image/png",
          checksum: "cover-checksum",
          alt: "渠道封面",
        },
      ],
      metadata: {
        coverAssetId: "cover-image",
        connectorConfig: "must-not-leak",
      },
    },
    "2026-08-04T12:00:01.000Z",
  );

  const response = await createHttpApp(deps).request(
    `/api/runs/${run.id}/sessions/${encodeURIComponent(session.id)}/preview`,
    { headers: auth },
  );
  const body = (await response.json()) as {
    body: { content: string };
    cover: { assetId: string; source: string; mimeType: string; alt: string };
  };

  assertEquals(response.status, 200);
  assert(body.body.content.includes("完整微信正文".repeat(180)));
  assert(body.body.content.includes(coverSource));
  assertEquals(body.cover, {
    source: coverSource,
    alt: "渠道封面",
    assetId: "cover-image",
    mimeType: "image/png",
  });
  assert(!JSON.stringify(body).includes("must-not-leak"));
  assert(!JSON.stringify(body).includes("object://"));
});

test("content package context resolves its generation run and later publication runs", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const generationRun = await runtime.runs.createRun({
    kind: "content",
    trigger: { kind: "manual" },
    planId: "plan-context",
  });
  const generationJob = await runtime.jobs.create(
    createJob("article.generate", { planId: "plan-context" }, new Date(), {
      runId: generationRun.id,
    }),
  );
  await runtime.runs.completeContent(generationRun.id, {
    packageId: "package-context",
    title: "已生成文章",
  });
  await runtime.workspace.save(
    "content-package",
    createWorkspaceEntity({
      id: "package-context",
      jobId: generationJob.id,
      planId: "plan-context",
      contentPackage: { schemaVersion: "content-package.v5" },
    }) as never,
  );
  const publicationRun = await runtime.runs.createRun({
    kind: "publication",
    trigger: { kind: "manual" },
    packageId: "package-context",
    originRunId: generationRun.id,
  });

  const response = await createHttpApp(deps).request(
    "/api/content-packages/package-context/run-context",
    { headers: auth },
  );
  const body = (await response.json()) as {
    generationRun?: { id: string };
    publicationRuns: Array<{ id: string }>;
    contentPackage: { id: string };
  };

  assertEquals(response.status, 200);
  assertEquals(body.contentPackage.id, "package-context");
  assertEquals(body.generationRun?.id, generationRun.id);
  assertEquals(
    body.publicationRuns.map((run) => run.id),
    [publicationRun.id],
  );
});

test("content packages expose a paginated list contract", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  for (let index = 0; index < 23; index++) {
    await runtime.workspace.save(
      WorkspaceKind.ContentPackage,
      createWorkspaceEntity({
        id: `package-page-${index}`,
        jobId: `job-page-${index}`,
        planId: "plan-page",
        contentPackage: { schemaVersion: "content-package.v5" },
      }) as never,
    );
  }

  const response = await createHttpApp(deps).request("/api/content-packages?page=2&pageSize=10", {
    headers: auth,
  });
  const body = (await response.json()) as {
    items: Array<{ id: string }>;
    total: number;
    page: number;
    pageSize: number;
  };

  assertEquals(response.status, 200);
  assertEquals(body.items.length, 10);
  assertEquals(body.total, 23);
  assertEquals(body.page, 2);
  assertEquals(body.pageSize, 10);
});

test("article resume returns the claimed running job before background execution", async () => {
  const jobs = new MemoryJobStore();
  const queued = await jobs.create(createJob("article.generate", { planId: "plan-live" }));
  const failed = await jobs.update(finishJob(startJob(queued), "failed", { error: "retry me" }));
  const scheduled: Array<() => Promise<unknown>> = [];
  const deps = buildTestDeps({
    jobs,
    articles: {
      claimGenerateJob: (jobId: string) =>
        jobs.claim({
          id: jobId,
          type: "article.generate",
          now: "2026-07-18T12:00:00.000Z",
        }),
      executeClaimedGenerate: (job: unknown) => Promise.resolve(job),
    } as never,
    background: {
      start(_name, task) {
        scheduled.push(task);
      },
    },
  });

  const response = await createHttpApp(deps).request(`/api/articles/${failed.id}/resume`, {
    method: "POST",
    headers: auth,
  });
  const body = (await response.json()) as {
    job: { status: string; error?: string; finishedAt?: string };
  };

  assertEquals(response.status, 202);
  assertEquals(body.job.status, "running");
  assertEquals(body.job.error, undefined);
  assertEquals(body.job.finishedAt, undefined);
  assertEquals(scheduled.length, 1);
  assertEquals((await jobs.get(failed.id))?.status, "running");
});

test("article resume rejects retired manual-completion jobs", async () => {
  const jobs = new MemoryJobStore();
  const queued = await jobs.create(
    createJob("article.complete", {
      planId: "plan-live",
      reviewRequestId: "review-1",
      source: { format: "article-markdown.v1", title: "Revised", body: "Body" },
      assetRequests: [],
    }),
  );
  const failed = await jobs.update(
    finishJob(startJob(queued), "failed", { error: "retry completion" }),
  );
  const scheduled: Array<() => Promise<unknown>> = [];
  const deps = buildTestDeps({
    jobs,
    articles: {
      claimCompletionJob: (jobId: string) =>
        jobs.claim({
          id: jobId,
          type: "article.complete",
          now: "2026-07-18T12:00:00.000Z",
        }),
      executeClaimedCompletion: (job: unknown) => Promise.resolve(job),
    } as never,
    background: {
      start(_name, task) {
        scheduled.push(task);
      },
    },
  });

  const response = await createHttpApp(deps).request(`/api/articles/${failed.id}/resume`, {
    method: "POST",
    headers: auth,
  });
  assertEquals(response.status, 400);
  assertEquals(scheduled.length, 0);
  assertEquals((await jobs.get(failed.id))?.status, "failed");
});

test("automation resume returns the same claimed run before background execution", async () => {
  const jobs = new MemoryJobStore();
  const queued = await jobs.create(createJob("automation.run", { automationId: "automation-1" }));
  const failed = await jobs.update(
    finishJob(startJob(queued), "failed", { error: "retry automation" }),
  );
  const scheduled: Array<() => Promise<unknown>> = [];
  const deps = buildTestDeps({
    jobs,
    automations: {
      claimRunJob: (jobId: string) =>
        jobs.claim({
          id: jobId,
          type: "automation.run",
          now: "2026-07-18T12:00:00.000Z",
        }),
      executeClaimedRun: (job: unknown) => Promise.resolve(job),
    } as never,
    background: {
      start(_name, task) {
        scheduled.push(task);
      },
    },
  });

  const response = await createHttpApp(deps).request(`/api/automation-runs/${failed.id}/resume`, {
    method: "POST",
    headers: auth,
  });
  const body = (await response.json()) as { job: { id: string; status: string } };

  assertEquals(response.status, 202);
  assertEquals(body.job.id, failed.id);
  assertEquals(body.job.status, "running");
  assertEquals(scheduled.length, 1);
  assertEquals((await jobs.get(failed.id))?.status, "running");
});

test("job event endpoint streams replayable runtime events as SSE", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const job = await runtime.jobs.create({
    id: "job-events",
    type: "test",
    status: "running",
    input: {},
    createdAt: "2026-07-18T12:00:00.000Z",
    updatedAt: "2026-07-18T12:00:00.000Z",
  });
  runtime.events.publish({
    type: "model.response.delta",
    jobId: job.id,
    taskId: "compose",
    data: { delta: "hello", accumulatedCharacters: 5 },
  });
  const response = await createHttpApp(deps).request(`/api/jobs/${job.id}/events`, {
    headers: auth,
  });
  assertEquals(response.status, 200);
  assertEquals(response.headers.get("content-type"), "text/event-stream");
  const reader = response.body!.getReader();
  const first = await reader.read();
  await reader.cancel();
  const frame = new TextDecoder().decode(first.value);
  assert(frame.includes("event: runtime"));
  assert(frame.includes('"type":"model.response.delta"'));
  assert(frame.includes('"taskId":"compose"'));
});

test("job event stream subscribes before replay without duplicating event IDs", async () => {
  const hub = new RuntimeEventHub();
  const jobs = new MemoryJobStore();
  const job = await jobs.create({
    id: "job-replay-boundary",
    type: "test",
    status: "running",
    input: {},
    createdAt: "2026-07-18T12:00:00.000Z",
    updatedAt: "2026-07-18T12:00:00.000Z",
  });
  hub.publish({ type: "task.started", jobId: job.id, taskId: "research" });
  let injected = false;
  const events: ApplicationRuntime["events"] = {
    publish: (event) => hub.publish(event),
    subscribe: (listener, filter) => hub.subscribe(listener, filter),
    recent(filter) {
      const replay = hub.recent(filter);
      if (!injected) {
        injected = true;
        hub.publish({
          type: "model.response.delta",
          jobId: job.id,
          taskId: "research",
          data: { delta: "during replay" },
        });
      }
      return replay;
    },
  };
  const response = await createHttpApp(buildTestDeps({ jobs, events })).request(
    `/api/jobs/${job.id}/events`,
    { headers: auth },
  );
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const first = decoder.decode((await reader.read()).value);
  const second = decoder.decode((await reader.read()).value);
  await reader.cancel();
  const frames = first + second;

  assertEquals(frames.match(/"type":"task.started"/g)?.length, 1);
  assertEquals(frames.match(/during replay/g)?.length, 1);
});

test("job event stream closes after a terminal job status event", async () => {
  const events = new RuntimeEventHub();
  const jobs = new EventedJobStore(new MemoryJobStore(), events);
  const deps = buildTestDeps({ jobs, events });
  const queued = await jobs.create(
    createJob("article.generate", { planId: "plan" }, new Date("2026-07-18T12:00:00.000Z")),
  );
  const running = await jobs.update(startJob(queued, new Date("2026-07-18T12:00:01.000Z")));
  const response = await createHttpApp(deps).request(`/api/jobs/${running.id}/events`, {
    headers: auth,
  });
  const reader = response.body!.getReader();
  await reader.read();
  await reader.read();

  await jobs.update(finishJob(running, "succeeded", {}, new Date("2026-07-18T12:00:02.000Z")));

  const terminal = await reader.read();
  const closed = await reader.read();
  assert(new TextDecoder().decode(terminal.value).includes('"status":"succeeded"'));
  assertEquals(closed.done, true);
});

test("job event stream stays open for a bridged child terminal transition", async () => {
  const events = new RuntimeEventHub();
  const jobs = new EventedJobStore(new MemoryJobStore(), events);
  const deps = buildTestDeps({ jobs, events });
  const queued = await jobs.create(
    createJob(
      "automation.run",
      { automationId: "automation-1" },
      new Date("2026-07-18T12:00:00.000Z"),
    ),
  );
  const running = await jobs.update(startJob(queued, new Date("2026-07-18T12:00:01.000Z")));
  const response = await createHttpApp(deps).request(`/api/jobs/${running.id}/events`, {
    headers: auth,
  });
  const reader = response.body!.getReader();
  await reader.read();
  await reader.read();

  events.publish({
    type: "job.status.changed",
    jobId: running.id,
    data: {
      type: "article.generate",
      status: "succeeded",
      sourceJobId: "job-child-article",
      sourceJobType: "article.generate",
    },
  });
  const childTerminal = await reader.read();
  assert(
    new TextDecoder().decode(childTerminal.value).includes('"sourceJobId":"job-child-article"'),
  );

  events.publish({
    type: "model.response.delta",
    jobId: running.id,
    taskId: "publication/write",
    data: { delta: "still running" },
  });
  const activityAfterChild = await reader.read();
  assert(new TextDecoder().decode(activityAfterChild.value).includes("still running"));

  await jobs.update(finishJob(running, "succeeded", {}, new Date("2026-07-18T12:00:02.000Z")));
  const outerTerminal = await reader.read();
  const closed = await reader.read();
  assert(new TextDecoder().decode(outerTerminal.value).includes('"status":"succeeded"'));
  assertEquals(closed.done, true);
});

test("job event stream closes when a terminal transition is already in replay", async () => {
  const events = new RuntimeEventHub();
  const storedJobs = new MemoryJobStore();
  const jobs = new EventedJobStore(storedJobs, events);
  const deps = buildTestDeps({ jobs, events });
  const queued = await jobs.create(
    createJob("article.generate", { planId: "plan" }, new Date("2026-07-18T12:00:00.000Z")),
  );
  const running = await jobs.update(startJob(queued, new Date("2026-07-18T12:00:01.000Z")));
  await jobs.update(finishJob(running, "succeeded", {}, new Date("2026-07-18T12:00:02.000Z")));

  const response = await createHttpApp(deps).request(`/api/jobs/${running.id}/events`, {
    headers: auth,
  });
  const body = await response.text();

  assert(body.includes('"status":"succeeded"'));
});

test("health verifies the modular application runtime", async () => {
  const response = await createHttpApp(buildTestDeps()).request("/api/health", {
    headers: auth,
  });
  assertEquals(response.status, 200);
  const body = (await response.json()) as { ok: boolean; checks: Record<string, unknown> };
  assert(body.ok);
  assert("runtime" in body.checks);
  assert("storage" in body.checks);
});

test("run diagnostics export bundles redacted failures for support", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const run = await runtime.runs.createRun({ kind: "content", trigger: { kind: "manual" } });
  const session = await runtime.runs.createMainSession(run.id);
  const job = await runtime.jobs.create(
    createJob(
      "article.generate",
      { planId: "plan-live", apiKey: "sk-job-secret-1234567890" },
      new Date("2026-08-04T12:00:00.000Z"),
      { runId: run.id, sessionId: session.id },
    ),
  );
  await runtime.connectionManager.save({
    connectorId: "openai-compatible",
    name: "模型连接",
    settings: { baseUrl: "https://api.example.com/v1", model: "gpt-x" },
    credentials: { apiKey: "sk-connection-secret-1234567890" },
  });
  await runtime.runs.onTaskActivity({
    jobId: job.id,
    taskId: "react/agent/tool/1/1-read_material_content",
    attempt: 1,
    effect: "pure",
    input: { materialId: "tavily-search-0-abc", authorization: "Bearer top-secret-token" },
    error:
      "材料不存在：tavily-search-0-abc；Authorization: Bearer top-secret-token；sk-live-1234567890abcdef",
    status: "failed",
    occurredAt: "2026-08-04T12:00:00.000Z",
  });

  const app = createHttpApp(deps);
  const response = await app.request(`/api/runs/${run.id}/diagnostics`, { headers: auth });
  assertEquals(response.status, 200);
  assert(
    response.headers.get("content-disposition")?.includes(`trendpublish-diagnostics-${run.id}-`) ===
      true,
  );
  const bundle = (await response.json()) as {
    schemaVersion: string;
    run: { id: string };
    sessions: Array<{ id: string }>;
    activities: Array<{ error?: string; input?: { materialId?: string } }>;
    jobs: Array<{ id: string; type: string }>;
    tasks: unknown[];
    connections: Array<{
      connectorId: string;
      credentialState: Record<string, boolean>;
      settings: Record<string, unknown>;
    }>;
    notes: string[];
  };
  assertEquals(bundle.schemaVersion, "trendpublish.run-diagnostics.v1");
  assertEquals(bundle.run.id, run.id);
  assertEquals(bundle.sessions[0]?.id, session.id);
  assertEquals(bundle.activities[0]?.error?.includes("材料不存在：tavily-search-0-abc"), true);
  assertEquals(bundle.activities[0]?.error?.includes("sk-live-1234567890abcdef"), false);
  assertEquals(bundle.jobs[0]?.type, "article.generate");
  assertEquals(bundle.connections[0]?.connectorId, "openai-compatible");
  assertEquals(bundle.connections[0]?.credentialState, { apiKey: true });
  assertEquals(bundle.connections[0]?.settings.baseUrl, "https://api.example.com/v1");
  assert(bundle.notes.length > 0);
  const serialized = JSON.stringify(bundle);
  assert(!serialized.includes("sk-connection-secret-1234567890"));
  assert(!serialized.includes("sk-job-secret-1234567890"));
  assert(!serialized.includes("top-secret-token"));
  assert(!serialized.includes("sk-live-1234567890abcdef"));

  const missing = await app.request("/api/runs/run-missing/diagnostics", { headers: auth });
  assertEquals(missing.status, 404);
});

test("destination retry requires a failed session and matches layout-aware destination ids", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const jobs = new MemoryJobStore();
  const tasks = new MemoryTaskStore();
  const events = new RuntimeEventHub();
  const runs = new RunManager(new MemoryRunStore(), jobs, events);
  const publishing = new PublishingApplication({
    workspace,
    jobs,
    tasks,
    publishing: new PublicationRunner(new ChannelRegistry([])),
    events,
    runs,
  });
  const deps = buildTestDeps({
    workspace,
    jobs,
    tasks,
    events,
    runs,
    publishing,
    background: { start() {}, async waitForIdle() {} } as never,
  });
  const runtime = await deps.getRuntime();
  await workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account-retry",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "wx-retry",
      settings: {},
    }),
  );
  const run = await runtime.runs.createRun({
    kind: "publication",
    trigger: { kind: "manual" },
    packageId: "package-retry",
  });
  const selection = {
    accountId: "account-retry",
    publicationType: "article",
    writingStyle: { mode: WritingStyleMode.None },
  };
  const destinationId = await publicationDestinationId({
    accountId: "account-retry",
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    writingStyle: selection.writingStyle,
    options: {},
  });
  const session = await runtime.runs.ensurePublicationSession(run.id, {
    destinationId,
    accountId: "account-retry",
    accountName: "公众号",
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
  });
  const job = await publishing.createPublishJob(
    { packageId: "package-retry", destinations: [selection] },
    { runId: run.id },
  );
  await runtime.runs.attachJob(run.id, session.id, job.id);
  await runtime.runs.store.updateSession({
    ...(await runtime.runs.store.getSession(session.id))!,
    status: "failed",
    error: "旧失败",
    updatedAt: "2026-08-04T12:00:00.000Z",
  });

  const app = createHttpApp(deps);
  const response = await app.request(`/api/runs/${run.id}/destinations/${destinationId}/retry`, {
    method: "POST",
    headers: auth,
  });
  assertEquals(response.status, 202);
  assert(Boolean(((await response.json()) as { job: { id: string } }).job.id));

  const again = await app.request(`/api/runs/${run.id}/destinations/${destinationId}/retry`, {
    method: "POST",
    headers: auth,
  });
  assertEquals(again.status, 409);
});

test("run cancellation endpoint cancels active jobs, sessions and activities", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  const run = await runtime.runs.createRun({
    kind: "content",
    trigger: { kind: "debug" },
    planId: "plan-cancel",
  });
  const session = await runtime.runs.createMainSession(run.id);
  const created = await runtime.jobs.create(
    createJob("article.generate", { planId: "plan-cancel" }, new Date(), {
      runId: run.id,
      sessionId: session.id,
    }),
  );
  const claim = await runtime.jobs.claim({
    id: created.id,
    type: "article.generate",
    now: new Date().toISOString(),
  });
  await runtime.runs.onJobChanged(claim.record);
  await runtime.runs.onTaskActivity({
    jobId: created.id,
    taskId: "react/agent/turn/1",
    attempt: 1,
    effect: "pure",
    status: "running",
    occurredAt: new Date().toISOString(),
  });
  const app = createHttpApp(deps);
  const response = await app.request(`/api/runs/${run.id}/cancel`, {
    method: "POST",
    headers: auth,
  });
  const body = (await response.json()) as {
    run: { status: string };
    sessions: Array<{ status: string }>;
  };

  assertEquals(response.status, 202);
  assertEquals(body.run.status, "cancelled");
  assertEquals(body.sessions[0]?.status, "cancelled");
  assertEquals((await runtime.jobs.get(created.id))?.status, "cancelled");
  const activities = await runtime.runs.store.listActivities(run.id);
  assertEquals(activities[0]?.status, "cancelled");
  assertEquals(runtime.cancellations.signal(created.id).aborted, true);

  const again = await app.request(`/api/runs/${run.id}/cancel`, {
    method: "POST",
    headers: auth,
  });
  assertEquals(again.status, 409);
});
