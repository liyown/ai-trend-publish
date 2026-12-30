import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { zValidator } from "@hono/zod-validator";
import {
  generateArticleSchema,
  jobIdParam,
  JobType,
  objectIdParam,
  publishContentSchema,
  runAutomationSchema,
  RunKind,
  RunTriggerKind,
  WorkspaceKind,
  type RunRecord,
} from "@trendpublish/contracts";
import { finishJob, JobClaimKind, JobStatus, type JobRecord, type RuntimeEvent } from "#runtime";
import type { GenerateArticleInput } from "#article/application";
import type { PublishContentInput } from "#publishing";
import type { RunAutomationInput } from "#automation";
import { createPublicationSessions } from "#automation";
import { type AppVariables, factory } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import type { ApplicationRuntime } from "../../application/runtime.ts";

import { paginate, parsePage } from "./helpers.ts";

const listJobs = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const all = await (await c.var.deps.getRuntime()).jobs.list(undefined, 50000);
  return c.json(paginate(all, page, pageSize));
});

const getJob = factory.createHandlers(zValidator("param", jobIdParam, jsonValidator), async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const { jobId } = c.req.valid("param");
  const job = await runtime.jobs.get(jobId);
  if (!job) throw new HttpError("任务不存在", 404);
  return c.json({ job, tasks: await runtime.tasks.list(jobId) });
});

const streamJobEvents = factory.createHandlers(
  zValidator("param", jobIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { jobId } = c.req.valid("param");
    const job = await runtime.jobs.get(jobId);
    if (!job) throw new HttpError("任务不存在", 404);
    const initialStatus = job.status;
    const afterId = c.req.header("Last-Event-ID") || undefined;
    return streamSSE(c, async (stream) => {
      let replaying = true;
      let terminal = false;
      let failed = false;
      const pending: RuntimeEvent[] = [];
      const delivered = new Set<string>();
      let signalDone = () => {};
      const done = new Promise<void>((resolve) => {
        signalDone = resolve;
      });
      let chain = Promise.resolve();
      const finish = () => {
        terminal = true;
        signalDone();
      };
      const enqueue = (task: () => Promise<void>): void => {
        chain = chain.then(task).catch(() => {
          failed = true;
          finish();
        });
      };
      const deliver = (event: RuntimeEvent, live: boolean): void => {
        enqueue(async () => {
          if (stream.aborted || terminal) return;
          if (delivered.has(event.id)) return;
          delivered.add(event.id);
          await stream.writeSSE({ id: event.id, event: "runtime", data: JSON.stringify(event) });
          if (isTerminalJobEvent(event) && (live || isTerminalInitialStatus(initialStatus))) {
            finish();
          }
        });
      };
      const unsubscribe = runtime.events.subscribe(
        (event) => {
          if (replaying) pending.push(event);
          else deliver(event, true);
        },
        { jobId },
      );
      stream.onAbort(() => {
        unsubscribe();
        signalDone();
      });
      const replay = runtime.events.recent({ jobId, afterId });
      for (const event of replay) deliver(event, false);
      await chain;
      replaying = false;
      for (const event of pending) deliver(event, true);
      await chain;
      if (!failed && !terminal) {
        const latest = await runtime.jobs.get(jobId);
        if (latest && isTerminalJobStatus(latest.status)) finish();
      }
      if (terminal || failed || isTerminalJobStatus(initialStatus)) {
        unsubscribe();
        await stream.close();
        return;
      }
      while (!stream.aborted && !terminal && !failed) {
        await Promise.race([stream.sleep(15_000), done]);
        if (!stream.aborted && !terminal && !failed) await stream.write(": heartbeat\n\n");
      }
      unsubscribe();
      await stream.close();
    });
  },
);

const cancelJob = factory.createHandlers(
  zValidator("param", jobIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const jobId = c.req.valid("param").jobId;
    const job = await runtime.jobs.get(jobId);
    if (!job) throw new HttpError("任务不存在", 404);
    if (job.status !== JobStatus.Queued && job.status !== JobStatus.Running) {
      throw new HttpError("只有等待中或运行中的任务才能取消", 409);
    }
    if (job.runId) {
      const detail = await runtime.runs.cancelRun(job.runId, runtime.cancellations);
      const updated = await runtime.jobs.get(jobId);
      return c.json({ job: updated ?? job, run: detail?.run }, 202);
    }
    const previousStatus = job.status;
    const cancelled = await runtime.jobs.updateWhereStatus(
      job.id,
      [JobStatus.Queued, JobStatus.Running],
      (current) => finishJob(current, JobStatus.Cancelled, { error: "用户取消运行" }, new Date()),
    );
    if (!cancelled) {
      throw new HttpError("任务状态已变化，无法取消", 409);
    }
    if (previousStatus === JobStatus.Running) runtime.cancellations.cancel(job.id);
    return c.json({ job: cancelled }, 202);
  },
);

const startArticleGeneration = factory.createHandlers(
  zValidator("json", generateArticleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const input = c.req.valid("json") as GenerateArticleInput;
    const started = await startArticleForPlan(runtime, input);
    return c.json(started, 202);
  },
);

/** Shared by the HTTP route and the MCP `generate_article` tool. */
export async function startArticleForPlan(
  runtime: ApplicationRuntime,
  input: GenerateArticleInput,
): Promise<{ job: JobRecord; run: RunRecord }> {
  const plan = await runtime.workspace.get(WorkspaceKind.ContentPlan, input.planId);
  if (!plan || !plan.enabled) throw new HttpError("内容方案不存在或已停用", 400);
  const run = await runtime.runs.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Debug },
    planId: plan.id,
    planRevision: plan.revision,
    planName: plan.name,
    requestedTopic: input.requestedTopic,
  });
  await runtime.runs.createMainSession(run.id);
  await createPublicationSessions(
    runtime.runs,
    runtime.workspace,
    run.id,
    plan.publishing.destinations,
  );
  const job = await runtime.automations.createRunJob(
    {
      contentPlanId: plan.id,
      requestedTopic: input.requestedTopic,
      metadata: input.metadata,
      destinations: plan.publishing.destinations,
    },
    {
      runId: run.id,
    },
  );
  runtime.background.start(`content-plan:${job.id}`, () => runtime.automations.resume(job.id));
  return { job, run: (await runtime.runs.getDetail(run.id))!.run };
}

const resumeArticle = factory.createHandlers(
  zValidator("param", jobIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { jobId } = c.req.valid("param");
    const job = await runtime.jobs.get(jobId);
    if (!job) throw new HttpError("任务不存在", 404);
    await assertRunNotCancelled(runtime, job.runId);

    if (job.type === JobType.GenerateArticle) {
      const claim = await runtime.articles.claimGenerateJob(jobId);
      if (claim.kind === JobClaimKind.Claimed) {
        runtime.background.start(`article:${claim.record.id}`, () =>
          runtime.articles.executeClaimedGenerate(claim.record),
        );
      }
      return c.json({ job: claim.record }, 202);
    }

    if (job.type === JobType.RunAutomation) {
      const claim = await runtime.automations.claimRunJob(jobId);
      if (claim.kind === JobClaimKind.Claimed) {
        runtime.background.start(`content-plan:${claim.record.id}`, () =>
          runtime.automations.executeClaimedRun(claim.record),
        );
      }
      return c.json({ job: claim.record }, 202);
    }

    throw new HttpError(`任务类型 ${job.type} 不能通过文章接口继续执行`, 400);
  },
);

const startPublication = factory.createHandlers(
  zValidator("json", publishContentSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const input = c.req.valid("json") as PublishContentInput;
    const started = await startPublicationForPackage(runtime, input);
    return c.json(started, 202);
  },
);

/** Shared by the HTTP route and the MCP `publish_content` tool. */
export async function startPublicationForPackage(
  runtime: ApplicationRuntime,
  input: PublishContentInput,
): Promise<{ job: JobRecord; run: RunRecord }> {
  const storedPackage = await runtime.workspace.get(WorkspaceKind.ContentPackage, input.packageId);
  if (!storedPackage) throw new HttpError("内容包不存在", 404);
  const originJob = await runtime.jobs.get(storedPackage.jobId);
  const plan = await runtime.workspace.get(WorkspaceKind.ContentPlan, storedPackage.planId);
  const run = await runtime.runs.createRun({
    kind: RunKind.Publication,
    trigger: { kind: RunTriggerKind.Manual },
    packageId: input.packageId,
    originRunId: originJob?.runId,
    planId: plan?.id,
    planRevision: plan?.revision,
    planName: plan?.name,
  });
  const publicationSessions = await createPublicationSessions(
    runtime.runs,
    runtime.workspace,
    run.id,
    input.destinations,
  );
  const job = await runtime.publishing.createPublishJob(input, { runId: run.id });
  await Promise.all(
    publicationSessions.map((session) => runtime.runs.attachJob(run.id, session.id, job.id)),
  );
  runtime.background.start(`publication:${job.id}`, () => runtime.publishing.resume(job.id));
  return { job, run: (await runtime.runs.getDetail(run.id))!.run };
}

const resumePublication = factory.createHandlers(
  zValidator("param", jobIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const jobId = c.req.valid("param").jobId;
    const existing = await runtime.jobs.get(jobId);
    if (!existing) throw new HttpError("任务不存在", 404);
    await assertRunNotCancelled(runtime, existing.runId);
    const claim = await runtime.publishing.claimPublishJob(jobId);
    if (claim.kind === JobClaimKind.Claimed) {
      runtime.background.start(`publication:${claim.record.id}`, () =>
        runtime.publishing.executeClaimedPublish(claim.record),
      );
    }
    return c.json({ job: claim.record }, 202);
  },
);

const startAutomationRun = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", runAutomationSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const automationId = c.req.valid("param").id;
    const automation = await runtime.workspace.get(WorkspaceKind.Automation, automationId);
    if (!automation) throw new HttpError("自动化任务不存在", 404);
    const plan = await runtime.workspace.get(WorkspaceKind.ContentPlan, automation.contentPlanId);
    if (!plan) throw new HttpError("自动化任务绑定的内容方案不存在", 400);
    const input = {
      automationId: c.req.valid("param").id,
      ...c.req.valid("json"),
      destinations: plan.publishing.destinations,
    } as RunAutomationInput;
    const run = await runtime.runs.createRun({
      kind: RunKind.Content,
      trigger: { kind: RunTriggerKind.Automation, automationId },
      planId: plan.id,
      planRevision: plan.revision,
      planName: plan.name,
      requestedTopic: input.requestedTopic,
    });
    await runtime.runs.createMainSession(run.id);
    await createPublicationSessions(
      runtime.runs,
      runtime.workspace,
      run.id,
      plan.publishing.destinations,
    );
    const job = await runtime.automations.createRunJob(input, { runId: run.id });
    runtime.background.start(`automation:${job.id}`, () => runtime.automations.resume(job.id));
    return c.json({ job, run: (await runtime.runs.getDetail(run.id))!.run }, 202);
  },
);

const resumeAutomationRun = factory.createHandlers(
  zValidator("param", jobIdParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const jobId = c.req.valid("param").jobId;
    const existing = await runtime.jobs.get(jobId);
    if (!existing) throw new HttpError("任务不存在", 404);
    await assertRunNotCancelled(runtime, existing.runId);
    const claim = await runtime.automations.claimRunJob(jobId);
    if (claim.kind === JobClaimKind.Claimed) {
      runtime.background.start(`automation:${claim.record.id}`, () =>
        runtime.automations.executeClaimedRun(claim.record),
      );
    }
    return c.json({ job: claim.record }, 202);
  },
);

export const executionRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/jobs", ...listJobs)
  .get("/api/jobs/:jobId", ...getJob)
  .get("/api/jobs/:jobId/events", ...streamJobEvents)
  .post("/api/jobs/:jobId/cancel", ...cancelJob)
  .post("/api/articles", ...startArticleGeneration)
  .post("/api/articles/:jobId/resume", ...resumeArticle)
  .post("/api/publications", ...startPublication)
  .post("/api/publications/:jobId/resume", ...resumePublication)
  .post("/api/automations/:id/run", ...startAutomationRun)
  .post("/api/automation-runs/:jobId/resume", ...resumeAutomationRun);

function isTerminalJobEvent(event: RuntimeEvent): boolean {
  if (event.type !== "job.status.changed" || !event.data || typeof event.data !== "object") {
    return false;
  }
  const data = event.data as { sourceJobId?: unknown; status?: unknown };
  if (typeof data.sourceJobId === "string" && data.sourceJobId) return false;
  return isTerminalJobStatus(data.status);
}

function isTerminalJobStatus(status: unknown): boolean {
  return (
    status === JobStatus.Succeeded ||
    status === JobStatus.Degraded ||
    status === JobStatus.Failed ||
    status === JobStatus.NeedsAttention ||
    status === JobStatus.Cancelled
  );
}

async function assertRunNotCancelled(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  runId: string | undefined,
): Promise<void> {
  if (!runId) return;
  const run = await runtime.runs.store.getRun(runId);
  if (run?.status === "cancelled") {
    throw new HttpError("已取消的运行不能继续执行", 409);
  }
}

function isTerminalInitialStatus(status: string): boolean {
  return (
    status === JobStatus.Succeeded ||
    status === JobStatus.Degraded ||
    status === JobStatus.Failed ||
    status === JobStatus.NeedsAttention ||
    status === JobStatus.Cancelled
  );
}
