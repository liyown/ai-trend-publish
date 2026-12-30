import {
  JobType,
  PublicationBatchStatus,
  PublicationTargetStatus,
  WorkspaceKind,
} from "@trendpublish/contracts";
import { PublicationRunner, type PreparedPublicationLookupQuery } from "./publication-runner.ts";
import type {
  ChannelAccount as PublishingChannelAccount,
  PreparedPublication,
  PublicationDestination as PublishingDestination,
  PublishReceipt,
} from "./domain.ts";
import { publicationDestinationId } from "./domain.ts";
import {
  createJob,
  describeUnknown,
  finishJob,
  fingerprint,
  JOB_CANCELLED_MESSAGE,
  JobClaimKind,
  JobStatus,
  TaskRunner,
  TaskNeedsAttentionError,
  TaskStatus,
  type JobCancellationRegistry,
  type JobClaim,
  type JobRecord,
  type JobStore,
  type RuntimeEventPublisher,
  type RunManager,
  type TaskStore,
} from "#runtime";
import {
  createWorkspaceEntity,
  reviseWorkspaceEntity,
  type ChannelAccount as WorkspaceChannelAccount,
  type StoredPublication,
} from "../workspace/domain.ts";
import type { PublicationDestinationSelection } from "@trendpublish/contracts";
import type { WorkspaceRepository } from "../workspace/repository.ts";
import { saveFinalArtifact } from "./artifact-persistence.ts";
import { stableStringify } from "#runtime";

export interface PublishContentInput {
  packageId: string;
  destinations: PublicationDestinationSelection[];
  /** Internal retry link: reuse succeeded per-step checkpoints from the failed publish job. */
  retryOfJobId?: string;
}

export interface PublishJobOutput {
  publicationId: string;
  status: StoredPublication["batch"]["status"];
}

export interface PublishingApplicationOptions {
  workspace: WorkspaceRepository;
  jobs: JobStore;
  tasks: TaskStore;
  publishing: PublicationRunner;
  now?: () => Date;
  events?: RuntimeEventPublisher;
  runs?: Pick<RunManager, "onTaskActivity"> & Partial<Pick<RunManager, "attachJob">>;
  cancellations?: JobCancellationRegistry;
}

export class PublishingApplication {
  private readonly taskRunner: TaskRunner;
  private readonly now: () => Date;

  constructor(private readonly options: PublishingApplicationOptions) {
    this.now = options.now ?? (() => new Date());
    this.taskRunner = new TaskRunner(options.tasks, {
      now: this.now,
      events: options.events,
      activities: options.runs,
      resetStaleCheckpoints: true,
      ...(options.cancellations
        ? { signalForJob: (jobId) => options.cancellations!.signal(jobId) }
        : {}),
    });
  }

  async publish(
    input: PublishContentInput,
  ): Promise<JobRecord<PublishContentInput, PublishJobOutput>> {
    const job = await this.createPublishJob(input);
    return await this.resume(job.id);
  }

  createPublishJob(
    input: PublishContentInput,
    options: { jobId?: string; runId?: string; sessionId?: string; parentJobId?: string } = {},
  ): Promise<JobRecord<PublishContentInput, PublishJobOutput>> {
    const job = createJob<PublishContentInput, PublishJobOutput>(
      JobType.PublishContent,
      input,
      this.now(),
      { runId: options.runId, sessionId: options.sessionId, parentJobId: options.parentJobId },
    );
    return this.options.jobs.create(options.jobId ? { ...job, id: options.jobId } : job);
  }

  async resume(jobId: string): Promise<JobRecord<PublishContentInput, PublishJobOutput>> {
    const claim = await this.claimPublishJob(jobId);
    if (claim.kind !== JobClaimKind.Claimed) return claim.record;
    return await this.executeClaimedPublish(claim.record);
  }

  claimPublishJob(jobId: string): Promise<JobClaim<PublishContentInput, PublishJobOutput>> {
    return this.options.jobs.claim({
      id: jobId,
      type: JobType.PublishContent,
      now: this.now().toISOString(),
    });
  }

  executeClaimedPublish(
    job: JobRecord<PublishContentInput, PublishJobOutput>,
  ): Promise<JobRecord<PublishContentInput, PublishJobOutput>> {
    if (job.type !== JobType.PublishContent || job.status !== JobStatus.Running) {
      throw new Error(`任务 ${job.id} 未取得执行权`);
    }
    return this.run(job);
  }

  /**
   * 人工核销一个 Unknown 发布目的地：确认副作用未发生（解锁重试）或已发生（补录成功回执）。
   * 回执台账以内容包+目的地为键；补录的成功回执会被后续发布请求复用，避免重复发布。
   */
  async reconcileDestination(input: {
    jobId: string;
    packageId: string;
    destinationId: string;
    accountId: string;
    resolution:
      | { outcome: "not_created" }
      | { outcome: "created"; externalId: string; url?: string };
  }): Promise<{
    status: typeof JobStatus.Succeeded | typeof JobStatus.Failed | typeof JobStatus.NeedsAttention;
    publicationId?: string;
  }> {
    const now = this.now();
    const timestamp = now.toISOString();
    const tasks = await this.options.tasks.list(input.jobId);
    const destinationPrefix = `destination:${input.destinationId}/`;
    for (const task of tasks) {
      if (task.status !== TaskStatus.Unknown) continue;
      if (!task.taskId.startsWith(destinationPrefix)) continue;
      if (input.resolution.outcome === "not_created") {
        await this.options.tasks.resolve(
          input.jobId,
          task.taskId,
          { outcome: "failed", error: "人工核销：确认外部副作用未发生" },
          timestamp,
        );
      } else {
        const isDraftTask =
          task.taskId.endsWith("create-draft") || task.taskId.endsWith("create-newspic-draft");
        const output = isDraftTask
          ? { mediaId: input.resolution.externalId, url: input.resolution.url }
          : null;
        await this.options.tasks.resolve(
          input.jobId,
          task.taskId,
          { outcome: "succeeded", output },
          timestamp,
        );
      }
    }

    let publicationId: string | undefined;
    if (input.resolution.outcome === "created") {
      const requestId = await fingerprint({
        reconcile: true,
        packageId: input.packageId,
        destinationId: input.destinationId,
        externalId: input.resolution.externalId,
      });
      const receipt: PublishReceipt = {
        status: PublicationTargetStatus.Succeeded,
        externalId: input.resolution.externalId,
        ...(input.resolution.url ? { url: input.resolution.url } : {}),
        publishedAt: timestamp,
        metadata: { reconciled: true },
      };
      const savedPublication = await savePublicationRecord(
        this.options.workspace,
        {
          id: `publication-${requestId.slice(0, 24)}`,
          jobId: input.jobId,
          packageId: input.packageId,
          batch: {
            requestId,
            packageId: input.packageId,
            status: PublicationBatchStatus.Succeeded,
            destinations: [
              {
                destinationId: input.destinationId,
                accountId: input.accountId,
                status: PublicationTargetStatus.Succeeded,
                receipt,
              },
            ],
          },
        },
        now,
      );
      publicationId = savedPublication.id;
    }

    const remainingTasks = await this.options.tasks.list(input.jobId);
    const remainingUnknown = remainingTasks.filter((task) => task.status === TaskStatus.Unknown);
    const status:
      | typeof JobStatus.Succeeded
      | typeof JobStatus.Failed
      | typeof JobStatus.NeedsAttention =
      remainingUnknown.length > 0
        ? JobStatus.NeedsAttention
        : input.resolution.outcome === "created"
          ? JobStatus.Succeeded
          : JobStatus.Failed;
    const job = await this.options.jobs.get(input.jobId);
    if (job && job.status !== status) {
      await this.options.jobs.updateWhereStatus(
        input.jobId,
        [JobStatus.Running, JobStatus.NeedsAttention, JobStatus.Failed, JobStatus.Succeeded],
        (current) =>
          finishJob(
            current,
            status,
            {
              output:
                status === JobStatus.Succeeded && publicationId
                  ? { publicationId, status: PublicationBatchStatus.Succeeded }
                  : undefined,
              error:
                status === JobStatus.NeedsAttention
                  ? `仍有 ${remainingUnknown.length} 个目的地副作用待人工核销`
                  : status === JobStatus.Failed
                    ? "人工核销：确认外部副作用未发生"
                    : undefined,
            },
            now,
          ),
      );
    }
    return { status, ...(publicationId ? { publicationId } : {}) };
  }

  private async run(
    job: JobRecord<PublishContentInput, PublishJobOutput>,
  ): Promise<JobRecord<PublishContentInput, PublishJobOutput>> {
    const running = job;
    this.options.cancellations?.begin(job.id);
    try {
      if (await this.cancellationRequested(job.id)) {
        return await this.finishCancelledPublishJob(running);
      }
      const storedPackage = await this.options.workspace.get(
        WorkspaceKind.ContentPackage,
        job.input.packageId,
      );
      if (!storedPackage) throw new Error("内容包不存在");
      const accountIds = [...new Set(job.input.destinations.map((item) => item.accountId))];
      const accounts = await Promise.all(
        accountIds.map((id) => this.options.workspace.get(WorkspaceKind.ChannelAccount, id)),
      );
      const resolvedAccounts = accounts.filter(
        (account): account is NonNullable<typeof account> => account !== null,
      );
      if (resolvedAccounts.length !== accounts.length) throw new Error("发布账号不存在");
      if (resolvedAccounts.some((account) => account.enabled === false))
        throw new Error("发布账号已停用");
      const destinations = await Promise.all(
        job.input.destinations.map(async (selection) => {
          const account = resolvedAccounts.find((item) => item.id === selection.accountId)!;
          return await toPublishingDestination(selection, account);
        }),
      );
      // Link the publish job to its pre-created destination sessions so early failures can still
      // be retried/reconciled from the run UI.
      if (job.runId && this.options.runs?.attachJob) {
        for (const destination of destinations) {
          try {
            await this.options.runs.attachJob(
              job.runId,
              `${job.runId}:destination:${destination.id}`,
              job.id,
            );
          } catch {
            // Ad-hoc publication jobs may not have pre-created sessions; task activities resolve them.
          }
        }
      }
      const parent = job.parentJobId ? await this.options.jobs.get(job.parentJobId) : null;
      // Automation also has parent jobs. Only an explicit publication retry reuses frozen preparation.
      const isRetry = parent?.type === JobType.PublishContent;
      if (job.input.retryOfJobId && this.options.tasks.copyCheckpoints) {
        const now = this.now().toISOString();
        for (const destination of destinations) {
          await this.options.tasks.copyCheckpoints(
            job.input.retryOfJobId,
            job.id,
            (task) =>
              task.taskId.startsWith(`destination:${destination.id}/`) &&
              (task.status === TaskStatus.Succeeded || task.status === TaskStatus.Degraded),
            now,
          );
        }
      }
      const batch = await this.options.publishing.publish(
        {
          contentPackage: storedPackage.contentPackage,
          destinations,
          accounts: resolvedAccounts.map(toPublishingAccount),
        },
        this.taskRunner.forJob(job.id),
        isRetry
          ? {
              lookupPrepared: (query) => lookupPreparedPublication(this.options.workspace, query),
            }
          : undefined,
      );
      const publication = await savePublicationRecord(
        this.options.workspace,
        {
          id: `publication-${batch.requestId.slice(0, 24)}`,
          jobId: job.id,
          packageId: storedPackage.id,
          batch,
        },
        this.now(),
      );
      let status: (typeof JobStatus)[keyof typeof JobStatus] =
        batch.status === PublicationBatchStatus.Succeeded ||
        batch.status === PublicationBatchStatus.Pending
          ? JobStatus.Succeeded
          : batch.status === PublicationBatchStatus.NeedsAttention
            ? JobStatus.NeedsAttention
            : batch.status === PublicationBatchStatus.Partial
              ? JobStatus.Degraded
              : JobStatus.Failed;
      let error = status === JobStatus.Succeeded ? undefined : "部分或全部发布目的地未成功";
      if (
        status !== JobStatus.Succeeded &&
        status !== JobStatus.NeedsAttention &&
        (await this.cancellationRequested(job.id))
      ) {
        status = JobStatus.Cancelled;
        error = JOB_CANCELLED_MESSAGE;
      }
      const output = { publicationId: publication.id, status: batch.status };
      if (status === JobStatus.Cancelled) {
        return await this.finishCancelledPublishJob(running, output);
      }
      const expectedStatuses =
        status === JobStatus.Succeeded || status === JobStatus.NeedsAttention
          ? [JobStatus.Running, JobStatus.Cancelled]
          : [JobStatus.Running];
      const updated = await this.options.jobs.updateWhereStatus<
        PublishContentInput,
        PublishJobOutput
      >(running.id, expectedStatuses, (current) =>
        finishJob(
          current,
          status as
            | typeof JobStatus.Succeeded
            | typeof JobStatus.Degraded
            | typeof JobStatus.Failed
            | typeof JobStatus.NeedsAttention,
          { output, error },
          this.now(),
        ),
      );
      return (
        updated ??
        (await this.options.jobs.get<PublishContentInput, PublishJobOutput>(running.id)) ??
        running
      );
    } catch (error) {
      if (error instanceof TaskNeedsAttentionError) {
        const updated = await this.options.jobs.updateWhereStatus<
          PublishContentInput,
          PublishJobOutput
        >(running.id, [JobStatus.Running, JobStatus.Cancelled], (current) =>
          finishJob(
            current,
            JobStatus.NeedsAttention,
            { error: describeUnknown(error) },
            this.now(),
          ),
        );
        return (
          updated ??
          (await this.options.jobs.get<PublishContentInput, PublishJobOutput>(running.id)) ??
          running
        );
      }
      if (await this.cancellationRequested(job.id)) {
        return await this.finishCancelledPublishJob(running);
      }
      const updated = await this.options.jobs.updateWhereStatus<
        PublishContentInput,
        PublishJobOutput
      >(running.id, [JobStatus.Running], (current) =>
        finishJob(current, JobStatus.Failed, { error: describeUnknown(error) }, this.now()),
      );
      return (
        updated ??
        (await this.options.jobs.get<PublishContentInput, PublishJobOutput>(running.id)) ??
        running
      );
    } finally {
      this.options.cancellations?.release(job.id);
    }
  }

  private async cancellationRequested(jobId: string): Promise<boolean> {
    if (this.options.cancellations?.isCancelled(jobId)) return true;
    const current = await this.options.jobs.get(jobId);
    return current?.status === JobStatus.Cancelled;
  }

  private async finishCancelledPublishJob(
    running: JobRecord<PublishContentInput, PublishJobOutput>,
    output?: PublishJobOutput,
  ): Promise<JobRecord<PublishContentInput, PublishJobOutput>> {
    const current = await this.options.jobs.get<PublishContentInput, PublishJobOutput>(running.id);
    if (!current) return running;
    if (
      current.status === JobStatus.Cancelled ||
      current.status === JobStatus.NeedsAttention ||
      current.status === JobStatus.Succeeded
    ) {
      return current;
    }
    const updated = await this.options.jobs.updateWhereStatus<
      PublishContentInput,
      PublishJobOutput
    >(running.id, [JobStatus.Running, JobStatus.Failed], (job) =>
      finishJob(
        job,
        JobStatus.Cancelled,
        { ...(output ? { output } : {}), error: JOB_CANCELLED_MESSAGE },
        this.now(),
      ),
    );
    return (
      updated ??
      (await this.options.jobs.get<PublishContentInput, PublishJobOutput>(running.id)) ??
      running
    );
  }
}

async function toPublishingDestination(
  selection: PublicationDestinationSelection,
  account: WorkspaceChannelAccount,
): Promise<PublishingDestination> {
  const id = await publicationDestinationId({
    accountId: account.id,
    channel: account.channel,
    publicationType: selection.publicationType,
    ...(selection.layout ? { layout: selection.layout } : {}),
    ...(selection.writingStyle ? { writingStyle: selection.writingStyle } : {}),
    options: selection.options,
  });
  return {
    id,
    channel: account.channel,
    accountId: account.id,
    publicationType: selection.publicationType,
    ...(selection.layout ? { layout: selection.layout } : {}),
    ...(selection.writingStyle ? { writingStyle: selection.writingStyle } : {}),
    options: selection.options,
  };
}

function toPublishingAccount(account: WorkspaceChannelAccount): PublishingChannelAccount {
  return {
    id: account.id,
    channel: account.channel,
    name: account.name,
    connectionId: account.connectionId,
    revision: account.revision,
    config: account.settings,
    publisher: account.publisher,
  };
}

/**
 * Publications are keyed by deterministic `(packageId, destinations)` requestId,
 * so retries, reconciliations, and subsequent manual republishes advance the
 * existing publication's revision instead of colliding on revision 1.
 */
async function savePublicationRecord(
  workspace: WorkspaceRepository,
  payload: Omit<StoredPublication, "revision" | "createdAt" | "updatedAt">,
  now: Date,
): Promise<StoredPublication> {
  const existing = await workspace.get(WorkspaceKind.Publication, payload.id);
  if (!existing) {
    return await saveFinalArtifact(
      workspace,
      WorkspaceKind.Publication,
      createWorkspaceEntity(payload, now),
    );
  }
  const mergedBatch = {
    ...payload.batch,
    destinations: payload.batch.destinations.map((dest) => {
      if (dest.prepared) return dest;
      const prior = existing.batch.destinations.find(
        (item) => item.destinationId === dest.destinationId,
      );
      return prior?.prepared ? { ...dest, prepared: prior.prepared } : dest;
    }),
  };
  const mergedPayload = { ...payload, batch: mergedBatch };
  const existingPayload = {
    id: existing.id,
    jobId: existing.jobId,
    packageId: existing.packageId,
    batch: existing.batch,
  };
  if (stableStringify(existingPayload) === stableStringify(mergedPayload)) {
    return existing;
  }
  const { id: _id, ...patch } = mergedPayload;
  return await workspace.save(
    WorkspaceKind.Publication,
    reviseWorkspaceEntity(existing, patch, now),
  );
}

async function lookupPreparedPublication(
  workspace: WorkspaceRepository,
  query: PreparedPublicationLookupQuery,
): Promise<PreparedPublication | undefined> {
  const publications = (await workspace.list(WorkspaceKind.Publication))
    .filter((publication) => publication.packageId === query.packageId)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  for (const publication of publications) {
    const match = publication.batch.destinations.find(
      (item) =>
        item.destinationId === query.destinationId &&
        item.prepared?.preparationKey === query.preparationKey,
    );
    if (match?.prepared) return match.prepared;
  }
  return undefined;
}
