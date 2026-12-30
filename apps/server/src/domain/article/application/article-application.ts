import {
  ArticlePipeline,
  type ArticlePipelineResult,
  type ArticleExecutionPlan,
} from "../pipeline.ts";
import type { ArticleInput, ArticleMetadataValue, MaterialSnapshot } from "../domain.ts";
import type { PreGatherOutcome } from "../extensions.ts";
import {
  ArticleResultKind,
  EmptySignalPolicy,
  JobType,
  MaterialMediaType,
  WorkspaceKind,
} from "@trendpublish/contracts";
import type { SourceGatherer } from "./source-gatherer.ts";
import {
  createJob,
  describeUnknown,
  fingerprint,
  finishJob,
  JobClaimKind,
  JobStatus,
  JOB_CANCELLED_MESSAGE,
  TaskNeedsAttentionError,
  TaskRunner,
  type JobClaim,
  type JobCancellationRegistry,
  type JobRecord,
  type JobStore,
  type RuntimeEventPublisher,
  type RunManager,
  type TaskStore,
} from "#runtime";
import type { ConsumedSourceStore } from "#db";
import {
  createWorkspaceEntity,
  type ContentPlan,
  type StoredContentPackage,
  type WorkspaceRepository,
  saveFinalArtifact,
} from "./workspace.ts";

export interface ContentPlanResolver {
  resolve(plan: ContentPlan): Promise<ArticleExecutionPlan>;
}

export interface GenerateArticleInput {
  planId: string;
  requestedTopic?: string;
  metadata?: Record<string, ArticleMetadataValue>;
}

export type ArticleJobOutput =
  | {
      resultKind: typeof ArticleResultKind.ContentPackage;
      artifactId: string;
    }
  | {
      resultKind: typeof ArticleResultKind.NoContent;
      reason: string;
    };

export interface ArticleApplicationOptions {
  workspace: WorkspaceRepository;
  jobs: JobStore;
  tasks: TaskStore;
  planResolver: ContentPlanResolver;
  consumedSources?: ConsumedSourceStore;
  sourceGatherer?: SourceGatherer;
  pipeline?: ArticlePipeline;
  now?: () => Date;
  events?: RuntimeEventPublisher;
  runs?: Pick<RunManager, "onTaskActivity" | "completeContent" | "completeWithoutPublication">;
  cancellations?: JobCancellationRegistry;
}

export class ArticleApplication {
  private readonly pipeline: ArticlePipeline;
  private readonly now: () => Date;
  private readonly taskRunner: TaskRunner;

  constructor(private readonly options: ArticleApplicationOptions) {
    this.now = options.now ?? (() => new Date());
    this.pipeline = options.pipeline ?? new ArticlePipeline({ now: this.now });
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

  async generate(
    input: GenerateArticleInput,
  ): Promise<JobRecord<GenerateArticleInput, ArticleJobOutput>> {
    const job = await this.createGenerateJob(input);
    return await this.resume(job.id);
  }

  createGenerateJob(
    input: GenerateArticleInput,
    options: { jobId?: string; runId?: string; sessionId?: string; parentJobId?: string } = {},
  ): Promise<JobRecord<GenerateArticleInput, ArticleJobOutput>> {
    const job = createJob<GenerateArticleInput, ArticleJobOutput>(
      JobType.GenerateArticle,
      input,
      this.now(),
      { runId: options.runId, sessionId: options.sessionId, parentJobId: options.parentJobId },
    );
    return this.options.jobs.create(options.jobId ? { ...job, id: options.jobId } : job);
  }

  async resume(jobId: string): Promise<JobRecord<GenerateArticleInput, ArticleJobOutput>> {
    const claim = await this.claimGenerateJob(jobId);
    if (claim.kind !== JobClaimKind.Claimed) return claim.record;
    return await this.executeClaimedGenerate(claim.record);
  }

  claimGenerateJob(jobId: string): Promise<JobClaim<GenerateArticleInput, ArticleJobOutput>> {
    return this.options.jobs.claim({
      id: jobId,
      type: JobType.GenerateArticle,
      now: this.now().toISOString(),
    });
  }

  executeClaimedGenerate(
    job: JobRecord<GenerateArticleInput, ArticleJobOutput>,
  ): Promise<JobRecord<GenerateArticleInput, ArticleJobOutput>> {
    this.assertClaimed(job, JobType.GenerateArticle);
    return this.runGenerate(job);
  }

  private async runGenerate(
    job: JobRecord<GenerateArticleInput, ArticleJobOutput>,
  ): Promise<JobRecord<GenerateArticleInput, ArticleJobOutput>> {
    const running = job;
    this.options.cancellations?.begin(job.id);
    try {
      const plan = await this.requirePlan(job.input.planId);
      const identity = await this.options.workspace.get(WorkspaceKind.Identity, plan.identityId);
      if (!identity || !identity.enabled) throw new Error("内容方案绑定的内容身份不存在或已禁用");
      const executionPlan = await this.options.planResolver.resolve(plan);
      const knowledgeMaterials = await this.loadKnowledgeMaterials(plan);
      const taskContext = this.taskRunner.forJob(job.id);

      let preGather: PreGatherOutcome | undefined;
      const hasBoundSources =
        (plan.sourceIds?.length ?? 0) > 0 || (plan.sourceTags?.length ?? 0) > 0;
      if (this.options.sourceGatherer && hasBoundSources) {
        const metadataKeywords = Array.isArray(job.input.metadata?.keywords)
          ? job.input.metadata.keywords.filter(
              (item): item is string => typeof item === "string" && item.trim().length > 0,
            )
          : [];
        const focusTopic = job.input.requestedTopic?.trim();
        const focus =
          focusTopic || metadataKeywords.length
            ? {
                ...(focusTopic ? { topic: focusTopic } : {}),
                ...(metadataKeywords.length ? { keywords: metadataKeywords } : {}),
              }
            : undefined;
        const sourceSnapshot = await this.sourceRevisionSnapshot(plan);
        preGather = await taskContext.run(
          {
            id: "research/pre-gather",
            version: "3",
            input: {
              planId: plan.id,
              planRevision: plan.revision,
              sourceIds: plan.sourceIds ?? [],
              sourceTags: plan.sourceTags ?? [],
              focus: focus ?? null,
              sources: sourceSnapshot,
            },
          },
          async (signal) =>
            await this.options.sourceGatherer!.gatherForPlan(
              plan,
              {
                task: taskContext,
                signal,
                now: this.now,
              },
              focus ? { focus } : {},
            ),
        );

        const emptyPolicy = plan.emptySignalPolicy ?? EmptySignalPolicy.Skip;
        if (
          emptyPolicy === EmptySignalPolicy.Skip &&
          !job.input.requestedTopic?.trim() &&
          preGather.resolvedSourceIds.length > 0 &&
          preGather.briefing.freshSignals.length === 0 &&
          preGather.preFetchedMaterials.length === 0
        ) {
          const allFailed =
            preGather.briefing.failedSourceCount === preGather.briefing.totalSourcesChecked;
          const failureDetail = preGather.briefing.sourceReports
            .filter((report) => report.status === "error")
            .slice(0, 5)
            .map((report) => `${report.sourceName}：${(report.error ?? "未知错误").slice(0, 240)}`)
            .join("；");
          if (await this.cancellationRequested(running.id)) {
            return await this.finishCancelledArticleJob(running);
          }
          const reason = allFailed
            ? `所有数据源本次拉取均失败，已跳过写稿${failureDetail ? `：${failureDetail}` : ""}（可前往「数据源」检查健康状态）`
            : "今日数据源去重后无新增高价值信号，已静默跳过本次生成";
          const finished = await this.finishRunningJob(running, JobStatus.Succeeded, {
            output: { resultKind: ArticleResultKind.NoContent, reason },
          });
          if (finished.status === JobStatus.Succeeded) {
            if (running.runId) {
              await this.options.runs?.completeWithoutPublication?.(running.runId, reason);
            }
          }
          return finished;
        }
      }

      const materials = [...knowledgeMaterials, ...(preGather?.preFetchedMaterials ?? [])];
      const articleInput: ArticleInput = {
        identity: {
          id: identity.id,
          name: identity.name,
          positioning: identity.positioning,
          audience: identity.audience,
          tone: identity.tone,
          forbiddenTopics: identity.forbiddenTopics,
          revision: identity.revision,
        },
        sourceSetId: [
          ...(plan.knowledgeBaseIds ?? []),
          ...(plan.sourceIds ?? []),
          ...(plan.sourceTags ?? []).map((tag) => `#${tag}`),
        ].join(","),
        materials,
        requestedTopic: job.input.requestedTopic,
        requestedAt: job.createdAt,
        metadata: {
          ...job.input.metadata,
          ...(preGather
            ? {
                preGatheredBriefing: preGather.briefing as unknown as ArticleMetadataValue,
              }
            : {}),
        },
      };
      const result = await this.pipeline.run({
        input: articleInput,
        plan: executionPlan,
        task: taskContext,
      });
      return await this.finishArticleJob(running, plan, result);
    } catch (error) {
      return await this.failArticleJob(running, error);
    } finally {
      this.options.cancellations?.release(job.id);
    }
  }

  private async sourceRevisionSnapshot(plan: ContentPlan): Promise<string[]> {
    const ids = new Set(plan.sourceIds ?? []);
    const tags = new Set((plan.sourceTags ?? []).map((tag) => tag.toLowerCase()));
    if (!ids.size && !tags.size) return [];
    const sources = await this.options.workspace.list(WorkspaceKind.Source);
    return sources
      .filter(
        (source) => ids.has(source.id) || source.tags.some((tag) => tags.has(tag.toLowerCase())),
      )
      .map((source) => `${source.id}@${source.revision}:${source.enabled ? "1" : "0"}`)
      .sort();
  }

  private async cancellationRequested(jobId: string): Promise<boolean> {
    if (this.options.cancellations?.isCancelled(jobId)) return true;
    const current = await this.options.jobs.get(jobId);
    return current?.status === JobStatus.Cancelled;
  }

  private async finishRunningJob<TInput>(
    running: JobRecord<TInput, ArticleJobOutput>,
    status:
      | typeof JobStatus.Succeeded
      | typeof JobStatus.Failed
      | typeof JobStatus.Cancelled
      | typeof JobStatus.NeedsAttention,
    options: { output?: ArticleJobOutput; error?: string },
    expectedStatuses: JobStatus[] = [JobStatus.Running],
  ): Promise<JobRecord<TInput, ArticleJobOutput>> {
    const updated = await this.options.jobs.updateWhereStatus<TInput, ArticleJobOutput>(
      running.id,
      expectedStatuses,
      (current) => finishJob(current, status, options, this.now()),
    );
    return (
      updated ?? (await this.options.jobs.get<TInput, ArticleJobOutput>(running.id)) ?? running
    );
  }

  private async finishCancelledArticleJob<TInput>(
    running: JobRecord<TInput, ArticleJobOutput>,
  ): Promise<JobRecord<TInput, ArticleJobOutput>> {
    const current = await this.options.jobs.get<TInput, ArticleJobOutput>(running.id);
    if (current?.status === JobStatus.Cancelled) return current;
    if (current?.status === JobStatus.NeedsAttention || current?.status === JobStatus.Succeeded) {
      return current;
    }
    return await this.finishRunningJob(
      running,
      JobStatus.Cancelled,
      { error: JOB_CANCELLED_MESSAGE },
      [JobStatus.Running, JobStatus.Failed],
    );
  }

  private assertClaimed(job: JobRecord, type: string): void {
    if (job.type !== type || job.status !== JobStatus.Running) {
      throw new Error(`任务 ${job.id} 未取得执行权`);
    }
  }

  private async finishArticleJob<TInput>(
    running: JobRecord<TInput, ArticleJobOutput>,
    plan: ContentPlan,
    result: ArticlePipelineResult,
  ): Promise<JobRecord<TInput, ArticleJobOutput>> {
    if (await this.cancellationRequested(running.id)) {
      return await this.finishCancelledArticleJob(running);
    }
    const stored = createWorkspaceEntity<
      Omit<StoredContentPackage, "revision" | "createdAt" | "updatedAt">
    >(
      {
        id: result.contentPackage.id,
        jobId: running.id,
        planId: plan.id,
        contentPackage: result.contentPackage,
      },
      this.now(),
    );
    await saveFinalArtifact(this.options.workspace, WorkspaceKind.ContentPackage, stored);
    if (await this.cancellationRequested(running.id)) {
      await this.options.workspace
        .remove?.(WorkspaceKind.ContentPackage, stored.id)
        .catch(() => false);
      return await this.finishCancelledArticleJob(running);
    }
    if (this.options.sourceGatherer) {
      await this.options.sourceGatherer.recordConsumedMaterials(
        plan,
        result.contentPackage,
        running.id,
        stored.id,
        this.now().toISOString(),
      );
    } else if (this.options.consumedSources) {
      const urls = result.contentPackage.materials
        .filter((material) => typeof material.sourceUrl === "string" && material.sourceUrl.trim())
        .map((material) => ({
          url: material.sourceUrl!,
          title: material.title,
        }));
      await this.options.consumedSources.record({
        scopes: [
          { kind: "identity", id: plan.identityId },
          { kind: "plan", id: plan.id },
        ],
        urls,
        jobId: running.id,
        packageId: stored.id,
        consumedAt: this.now().toISOString(),
      });
    }
    if (await this.cancellationRequested(running.id)) {
      await this.options.workspace
        .remove?.(WorkspaceKind.ContentPackage, stored.id)
        .catch(() => false);
      return await this.finishCancelledArticleJob(running);
    }
    const finished = await this.finishRunningJob(running, JobStatus.Succeeded, {
      output: { resultKind: ArticleResultKind.ContentPackage, artifactId: stored.id },
    });
    if (finished.status === JobStatus.Succeeded && running.runId) {
      await this.options.runs?.completeContent(running.runId, {
        packageId: stored.id,
        title: result.contentPackage.document.title,
      });
    } else if (finished.status !== JobStatus.Succeeded) {
      await this.options.workspace
        .remove?.(WorkspaceKind.ContentPackage, stored.id)
        .catch(() => false);
    }
    return finished;
  }

  private async loadKnowledgeMaterials(plan: ContentPlan): Promise<MaterialSnapshot[]> {
    const knowledgeBases = await Promise.all(
      (plan.knowledgeBaseIds ?? []).map((id) =>
        this.options.workspace.get(WorkspaceKind.KnowledgeBase, id),
      ),
    );
    const missingKnowledgeBase = (plan.knowledgeBaseIds ?? []).find(
      (_, index) => !knowledgeBases[index],
    );
    if (missingKnowledgeBase) {
      throw new Error(`内容方案绑定的知识库不存在：${missingKnowledgeBase}`);
    }
    const materials: MaterialSnapshot[] = [];
    for (const knowledgeBase of knowledgeBases.filter((value) => value?.enabled)) {
      for (const document of knowledgeBase!.documents.filter((value) => value.content.trim())) {
        materials.push({
          id: `knowledge:${knowledgeBase!.id}:${document.id}`,
          mediaType: knowledgeMaterialType(document.mediaType),
          title: document.title,
          content: document.content,
          sourceName: knowledgeBase!.name,
          retrievedAt: knowledgeBase!.updatedAt,
          contentHash: await fingerprint({
            title: document.title,
            content: document.content,
            mediaType: document.mediaType,
          }),
          snapshotRef: `workspace:knowledge-base:${knowledgeBase!.id}@${knowledgeBase!.revision}:${document.id}`,
          metadata: {
            knowledgeBaseId: knowledgeBase!.id,
            fileName: document.fileName ?? null,
          },
        });
      }
    }
    return materials;
  }

  private async failArticleJob<TInput>(
    running: JobRecord<TInput, ArticleJobOutput>,
    error: unknown,
  ): Promise<JobRecord<TInput, ArticleJobOutput>> {
    if (error instanceof TaskNeedsAttentionError) {
      return await this.finishRunningJob(
        running,
        JobStatus.NeedsAttention,
        { error: describeUnknown(error) },
        [JobStatus.Running, JobStatus.Cancelled],
      );
    }
    if (await this.cancellationRequested(running.id)) {
      return await this.finishCancelledArticleJob(running);
    }
    return await this.finishRunningJob(running, JobStatus.Failed, {
      error: describeUnknown(error),
    });
  }

  private async requirePlan(id: string): Promise<ContentPlan> {
    const plan = await this.options.workspace.get(WorkspaceKind.ContentPlan, id);
    if (!plan || !plan.enabled) throw new Error("内容方案不存在或已禁用");
    return plan;
  }
}

function knowledgeMaterialType(mediaType?: string): MaterialSnapshot["mediaType"] {
  if (mediaType?.startsWith("image/")) return MaterialMediaType.Image;
  if (mediaType?.startsWith("video/")) return MaterialMediaType.Video;
  if (mediaType?.startsWith("audio/")) return MaterialMediaType.Audio;
  return MaterialMediaType.Document;
}
