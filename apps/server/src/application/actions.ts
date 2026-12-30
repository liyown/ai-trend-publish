import { RunKind, RunTriggerKind, WorkspaceKind, type RunRecord } from "@trendpublish/contracts";
import type { JobRecord } from "#runtime";
import { createPublicationSessions } from "#automation";
import type { GenerateArticleInput } from "#article/application";
import type { PublishContentInput } from "#publishing";
import { HttpError } from "../http/middleware/errors.ts";
import type { ApplicationRuntime } from "./runtime.ts";

/** Shared by HTTP routes, MCP tools and the publication schedule dispatcher. */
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

/**
 * Shared by HTTP routes, MCP tools and the publication schedule dispatcher.
 * Optional deterministic runId/jobId let callers make dispatch idempotent across crash recovery.
 */
export async function startPublicationForPackage(
  runtime: ApplicationRuntime,
  input: PublishContentInput,
  options: { runId?: string; jobId?: string } = {},
): Promise<{ job: JobRecord; run: RunRecord }> {
  if (options.jobId) {
    const existingJob = await runtime.jobs.get(options.jobId);
    if (existingJob) {
      const existingRun = existingJob.runId
        ? await runtime.runs.store.getRun(existingJob.runId)
        : null;
      if (existingRun) return { job: existingJob, run: existingRun };
    }
  }
  const storedPackage = await runtime.workspace.get(WorkspaceKind.ContentPackage, input.packageId);
  if (!storedPackage) throw new HttpError("内容包不存在", 404);
  const originJob = await runtime.jobs.get(storedPackage.jobId);
  const plan = await runtime.workspace.get(WorkspaceKind.ContentPlan, storedPackage.planId);
  const existingRun = options.runId ? await runtime.runs.store.getRun(options.runId) : null;
  const run =
    existingRun ??
    (await runtime.runs.createRun({
      ...(options.runId ? { id: options.runId } : {}),
      kind: RunKind.Publication,
      trigger: { kind: RunTriggerKind.Manual },
      packageId: input.packageId,
      originRunId: originJob?.runId,
      planId: plan?.id,
      planRevision: plan?.revision,
      planName: plan?.name,
    }));
  const publicationSessions = await createPublicationSessions(
    runtime.runs,
    runtime.workspace,
    run.id,
    input.destinations,
  );
  let job: JobRecord;
  try {
    job = await runtime.publishing.createPublishJob(input, {
      runId: run.id,
      ...(options.jobId ? { jobId: options.jobId } : {}),
    });
  } catch (error) {
    if (options.jobId) {
      const existing = await runtime.jobs.get(options.jobId);
      if (existing) {
        const existingRun2 = existing.runId
          ? await runtime.runs.store.getRun(existing.runId)
          : null;
        if (existingRun2) return { job: existing, run: existingRun2 };
      }
    }
    throw error;
  }
  await Promise.all(
    publicationSessions.map((session) => runtime.runs.attachJob(run.id, session.id, job.id)),
  );
  runtime.background.start(`publication:${job.id}`, () => runtime.publishing.resume(job.id));
  return { job, run: (await runtime.runs.getDetail(run.id))?.run ?? run };
}
