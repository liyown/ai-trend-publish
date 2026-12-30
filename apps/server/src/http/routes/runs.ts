import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { zValidator } from "@hono/zod-validator";
import {
  JobType,
  runActivitiesQuerySchema,
  RunStatus,
  WorkspaceKind,
  type ChannelPublicationPreview,
  type ContentAsset,
  type ModelStreamEvent,
  type PreparedPublicationInput,
  type RunActivity,
  type RunSession,
} from "@trendpublish/contracts";
import type { JobRecord, RuntimeEvent } from "#runtime";
import { finishJob, JobStatus } from "#runtime";
import { publicationDestinationId, type PublishContentInput } from "#publishing";
import { encodeContentDataUri } from "#article";
import { parseObjectStorageUri, type ObjectStorageReader } from "#storage";
import { type AppVariables, factory } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import { paginate, parsePage } from "./helpers.ts";
import { keepSseAlive } from "./sse.ts";
import { buildRunDiagnostics } from "../../ops/run-diagnostics.ts";

const runParam = z.object({ runId: z.string().min(1) });
const sessionParam = z.object({ runId: z.string().min(1), sessionId: z.string().min(1) });
const destinationParam = z.object({ runId: z.string().min(1), destinationId: z.string().min(1) });
const reconcileBody = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("not_created") }),
  z.object({
    outcome: z.literal("created"),
    externalId: z.string().min(1),
    url: z.string().url().optional(),
  }),
]);

const listRuns = factory.createHandlers(async (c) => {
  const { page, pageSize } = parsePage(c.req.queries());
  const runtime = await c.var.deps.getRuntime();
  const filter = {
    planId: c.req.query("planId") || undefined,
    kind: runKind(c.req.query("kind")),
    status: runStatus(c.req.query("status")),
  };
  if (runtime.runs.store.countRuns) {
    const offset = (page - 1) * pageSize;
    const [items, total] = await Promise.all([
      runtime.runs.store.listRuns(filter, pageSize, offset),
      runtime.runs.store.countRuns(filter),
    ]);
    return c.json({ items, page, pageSize, total });
  }
  const all = await runtime.runs.store.listRuns(filter, 50_000);
  return c.json(paginate(all, page, pageSize));
});

const getRun = factory.createHandlers(zValidator("param", runParam, jsonValidator), async (c) => {
  const detail = await (await c.var.deps.getRuntime()).runs.getDetail(c.req.valid("param").runId);
  if (!detail) throw new HttpError("运行不存在", 404);
  return c.json(detail);
});

const listActivities = factory.createHandlers(
  zValidator("param", runParam, jsonValidator),
  zValidator("query", runActivitiesQuerySchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const runId = c.req.valid("param").runId;
    if (!(await runtime.runs.store.getRun(runId))) throw new HttpError("运行不存在", 404);
    const query = c.req.valid("query");
    const afterSequence = nonNegativeInteger(query.afterSequence);
    const activities = await runtime.runs.store.listActivities(
      runId,
      query.sessionId || undefined,
      afterSequence,
    );
    return c.json({ activities, afterSequence });
  },
);

const getSessionPreview = factory.createHandlers(
  zValidator("param", sessionParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { runId, sessionId } = c.req.valid("param");
    const detail = await runtime.runs.getDetail(runId);
    if (!detail) throw new HttpError("运行不存在", 404);
    const session = detail.sessions.find((item) => item.id === sessionId);
    if (!session || session.kind !== "publication" || !session.destination) {
      throw new HttpError("发布会话不存在", 404);
    }
    const prepared = await resolvePreparedPublication(runtime, session);
    if (!prepared) throw new HttpError("渠道内容尚未准备完成", 409);
    return c.json(await toChannelPublicationPreview(session, prepared, runtime.objects));
  },
);

const exportRunDiagnostics = factory.createHandlers(
  zValidator("param", runParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const runId = c.req.valid("param").runId;
    const bundle = await buildRunDiagnostics(runtime, runId, { mode: c.var.deps.mode });
    if (!bundle) throw new HttpError("运行不存在", 404);
    const safeRunId = runId.replace(/[^a-zA-Z0-9._-]+/g, "-");
    const stamp = bundle.exportedAt.replace(/[:.]/g, "-");
    c.header(
      "Content-Disposition",
      `attachment; filename="trendpublish-diagnostics-${safeRunId}-${stamp}.json"`,
    );
    c.header("Cache-Control", "no-store");
    return c.json(bundle);
  },
);

const streamRunActivities = factory.createHandlers(
  zValidator("param", runParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const runId = c.req.valid("param").runId;
    if (!(await runtime.runs.store.getRun(runId))) throw new HttpError("运行不存在", 404);
    const headerSequence = nonNegativeInteger(c.req.header("Last-Event-ID"));
    const querySequence = nonNegativeInteger(c.req.query("afterSequence"));
    const afterSequence = Math.max(headerSequence, querySequence);
    return streamSSE(c, async (stream) => {
      let replaying = true;
      let closed = false;
      const pending: RunActivity[] = [];
      const delivered = new Map<string, number>();
      let chain = Promise.resolve();
      const enqueue = (task: () => Promise<void>): Promise<void> => {
        chain = chain.then(task).catch(() => {
          closed = true;
        });
        return chain;
      };
      const deliver = (activity: RunActivity): Promise<void> =>
        enqueue(async () => {
          if (stream.aborted || closed) return;
          if (activity.sequence <= afterSequence) return;
          const previous = delivered.get(activity.id) ?? 0;
          if (activity.sequence <= previous) return;
          delivered.set(activity.id, activity.sequence);
          await stream.writeSSE({
            id: String(activity.sequence),
            event: "activity",
            data: JSON.stringify(activity),
          });
        });
      const unsubscribe = runtime.events.subscribe(
        (event) => {
          if (event.type !== "run.activity" || !isRunActivity(event.data)) return;
          if (replaying) pending.push(event.data);
          else void deliver(event.data);
        },
        { runId },
      );
      stream.onAbort(() => unsubscribe());
      for (const activity of await runtime.runs.store.listActivities(
        runId,
        undefined,
        afterSequence,
      )) {
        await deliver(activity);
      }
      replaying = false;
      for (const activity of pending) await deliver(activity);
      await chain;
      if (closed || stream.aborted) {
        unsubscribe();
        return;
      }
      await keepSseAlive(stream);
    });
  },
);

const streamModelOutput = factory.createHandlers(
  zValidator("param", runParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const runId = c.req.valid("param").runId;
    const detail = await runtime.runs.getDetail(runId);
    if (!detail) throw new HttpError("运行不存在", 404);
    const jobs = (await runtime.jobs.list(undefined, 50_000)).filter((job) => job.runId === runId);
    const jobsById = new Map(jobs.map((job) => [job.id, job]));
    return streamSSE(c, async (stream) => {
      let sequence = 0;
      let closed = false;
      let chain = Promise.resolve();
      const enqueue = (task: () => Promise<void>): void => {
        chain = chain.then(task).catch(() => {
          closed = true;
        });
      };
      const unsubscribe = runtime.events.subscribe((event) => {
        if (!event.jobId || !isModelRuntimeEvent(event)) return;
        enqueue(async () => {
          const cached = jobsById.get(event.jobId!);
          const job = cached ?? (await runtime.jobs.get(event.jobId!));
          if (!job || job.runId !== runId || stream.aborted || closed) return;
          jobsById.set(job.id, job);
          const sessionId = sessionIdForEvent(runId, job, event);
          const modelEvent: ModelStreamEvent = {
            id: `model-${++sequence}`,
            runId,
            sessionId,
            jobId: job.id,
            ...(event.taskId ? { taskId: event.taskId } : {}),
            type: modelEventType(event.type),
            occurredAt: event.occurredAt,
            data: jsonValue(event.data),
          };
          await stream.writeSSE({
            id: modelEvent.id,
            event: "model",
            data: JSON.stringify(modelEvent),
          });
        });
      });
      stream.onAbort(() => unsubscribe());
      await stream.write(": stream-open replayable=false\n\n");
      await keepSseAlive(stream);
    });
  },
);
const destinationRetryLocks = new Set<string>();

const resumeRun = factory.createHandlers(
  zValidator("param", runParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const runId = c.req.valid("param").runId;
    const run = await runtime.runs.store.getRun(runId);
    if (!run) throw new HttpError("运行不存在", 404);
    if (
      run.status === RunStatus.Cancelled ||
      run.status === RunStatus.Succeeded ||
      run.status === RunStatus.Running
    ) {
      throw new HttpError(
        run.status === RunStatus.Cancelled
          ? "已取消的运行不能恢复"
          : "只有失败或需要处理的运行才能恢复",
        409,
      );
    }
    const jobs = (await runtime.jobs.list(undefined, 50_000)).filter((job) => job.runId === runId);
    // A retried destination creates a child publish job; never replay the superseded parent job.
    const supersededIds = new Set(
      jobs
        .filter(
          (job) =>
            job.type === JobType.PublishContent &&
            typeof job.parentJobId === "string" &&
            jobs.some((parent) => parent.id === job.parentJobId && parent.type === job.type),
        )
        .map((job) => job.parentJobId!),
    );
    const candidates = jobs
      .filter(
        (item) =>
          (item.status === "failed" || item.status === "needs_attention") &&
          !supersededIds.has(item.id),
      )
      .sort(
        (left, right) => Number(Boolean(right.parentJobId)) - Number(Boolean(left.parentJobId)),
      );
    runtime.background.start(`run-recovery:${runId}`, async () => {
      for (const job of candidates) {
        // An unknown publication outcome must remain checkpoint-blocked until it is reconciled.
        if (job.type === JobType.PublishContent && job.status === "needs_attention") continue;
        await resumeJobNow(runtime, job);
      }
    });
    return c.json((await runtime.runs.getDetail(runId))!, 202);
  },
);

const cancelRun = factory.createHandlers(
  zValidator("param", runParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const runId = c.req.valid("param").runId;
    const detail = await runtime.runs.getDetail(runId);
    if (!detail) throw new HttpError("运行不存在", 404);
    const jobs = (await runtime.jobs.list(undefined, 50_000)).filter((job) => job.runId === runId);
    const active =
      jobs.some((job) => job.status === JobStatus.Queued || job.status === JobStatus.Running) ||
      detail.sessions.some(
        (session) => session.status === RunStatus.Queued || session.status === RunStatus.Running,
      );
    if (!active) throw new HttpError("只有等待中或运行中的运行才能取消", 409);
    const cancelled = await runtime.runs.cancelRun(runId, runtime.cancellations);
    return c.json(cancelled!, 202);
  },
);

const retryDestination = factory.createHandlers(
  zValidator("param", destinationParam, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { runId, destinationId } = c.req.valid("param");
    const lockKey = `${runId}:${destinationId}`;
    if (destinationRetryLocks.has(lockKey)) {
      throw new HttpError("该目的地正在重试中，请勿重复提交", 409);
    }
    destinationRetryLocks.add(lockKey);
    try {
      const detail = await runtime.runs.getDetail(runId);
      if (!detail) throw new HttpError("运行不存在", 404);
      if (detail.run.status === RunStatus.Cancelled) {
        throw new HttpError("已取消的运行不能重试目的地", 409);
      }
      const session = detail.sessions.find(
        (item) => item.destination?.destinationId === destinationId,
      );
      if (!session) throw new HttpError("发布目的地运行不存在", 404);
      if (session.status === RunStatus.NeedsAttention) {
        throw new HttpError("该目的地存在未确认外部副作用，不能自动重试", 409);
      }
      if (session.status !== RunStatus.Failed) {
        throw new HttpError("只有失败的目的地才能重试", 409);
      }
      const sourceJobs = await Promise.all(session.jobIds.map((id) => runtime.jobs.get(id)));
      const source = sourceJobs.findLast((job) => job?.type === JobType.PublishContent) as
        | JobRecord<PublishContentInput>
        | undefined;
      const selection = (
        await Promise.all(
          (source?.input.destinations ?? []).map(async (item) => ({
            item,
            id: await publicationDestinationId({
              accountId: item.accountId,
              channel: session.destination?.channel ?? "unknown",
              publicationType: item.publicationType,
              layout: item.layout,
              writingStyle: item.writingStyle,
              options: item.options ?? {},
            }),
          })),
        )
      ).find((entry) => entry.id === destinationId)?.item;
      if (!source || !selection || !detail.run.packageId) {
        throw new HttpError("无法恢复该发布目的地的输入", 409);
      }
      await runtime.runs.store.updateSession({
        ...session,
        status: RunStatus.Queued,
        attempt: session.attempt + 1,
        error: undefined,
        finishedAt: undefined,
        updatedAt: new Date().toISOString(),
      });
      const job = await runtime.publishing.createPublishJob(
        {
          packageId: detail.run.packageId,
          destinations: [selection],
          retryOfJobId: source.id,
        },
        { runId, sessionId: session.id, parentJobId: source.id },
      );
      runtime.background.start(`publication:${job.id}`, () => runtime.publishing.resume(job.id));
      return c.json({ job, run: (await runtime.runs.getDetail(runId))!.run }, 202);
    } finally {
      destinationRetryLocks.delete(lockKey);
    }
  },
);

const reconcileDestination = factory.createHandlers(
  zValidator("param", destinationParam, jsonValidator),
  zValidator("json", reconcileBody, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const { runId, destinationId } = c.req.valid("param");
    const resolution = c.req.valid("json");
    const detail = await runtime.runs.getDetail(runId);
    if (!detail) throw new HttpError("运行不存在", 404);
    const session = detail.sessions.find(
      (item) => item.destination?.destinationId === destinationId,
    );
    if (!session) throw new HttpError("发布目的地运行不存在", 404);
    if (session.status !== RunStatus.NeedsAttention) {
      throw new HttpError("只有需要人工确认的目的地才能核销", 409);
    }
    const sourceJobs = await Promise.all(session.jobIds.map((id) => runtime.jobs.get(id)));
    const source = sourceJobs.findLast((job) => job?.type === JobType.PublishContent);
    if (!source || !detail.run.packageId || !session.destination) {
      throw new HttpError("无法恢复该发布目的地的输入", 409);
    }
    const result = await runtime.publishing.reconcileDestination({
      jobId: source.id,
      packageId: detail.run.packageId,
      destinationId,
      accountId: session.destination.accountId,
      resolution,
    });
    const succeeded = result.status === JobStatus.Succeeded;
    const pending = result.status === JobStatus.NeedsAttention;
    const timestamp = new Date().toISOString();
    await runtime.runs.store.updateSession({
      ...session,
      status: pending
        ? RunStatus.NeedsAttention
        : succeeded
          ? RunStatus.Succeeded
          : RunStatus.Failed,
      error: pending
        ? "仍有其他目的地副作用待人工核销"
        : succeeded
          ? undefined
          : "人工核销：确认外部副作用未发生",
      finishedAt: pending ? undefined : timestamp,
      updatedAt: timestamp,
    });
    if (source.parentJobId) {
      const parent = await runtime.jobs.get(source.parentJobId);
      if (
        parent &&
        parent.type === JobType.RunAutomation &&
        (parent.status === JobStatus.NeedsAttention || parent.status === JobStatus.Failed)
      ) {
        if (pending) {
          await runtime.jobs.updateWhereStatus(parent.id, [JobStatus.NeedsAttention], (current) =>
            finishJob(
              current,
              JobStatus.NeedsAttention,
              { output: current.output, error: "仍有其他目的地副作用待人工核销" },
              new Date(timestamp),
            ),
          );
        } else {
          await runtime.jobs.updateWhereStatus(
            parent.id,
            [JobStatus.NeedsAttention, JobStatus.Failed],
            (current) =>
              finishJob(
                current,
                succeeded ? JobStatus.Succeeded : JobStatus.Failed,
                {
                  output: current.output,
                  error: succeeded ? undefined : "人工核销：确认外部副作用未发生",
                },
                new Date(timestamp),
              ),
          );
        }
      }
    }
    await runtime.runs.reconcile(runId);
    return c.json({ status: result.status, run: (await runtime.runs.getDetail(runId))!.run }, 200);
  },
);

export const runRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/runs", ...listRuns)
  .get("/api/runs/:runId", ...getRun)
  .get("/api/runs/:runId/sessions/:sessionId/preview", ...getSessionPreview)
  .get("/api/runs/:runId/activities", ...listActivities)
  .get("/api/runs/:runId/diagnostics", ...exportRunDiagnostics)
  .get("/api/runs/:runId/events", ...streamRunActivities)
  .get("/api/runs/:runId/model-stream", ...streamModelOutput)
  .post("/api/runs/:runId/resume", ...resumeRun)
  .post("/api/runs/:runId/cancel", ...cancelRun)
  .post("/api/runs/:runId/destinations/:destinationId/retry", ...retryDestination)
  .post("/api/runs/:runId/destinations/:destinationId/reconcile", ...reconcileDestination);

async function resumeJobNow(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  job: JobRecord,
): Promise<void> {
  if (job.type === JobType.GenerateArticle) {
    await runtime.articles.resume(job.id);
  } else if (job.type === JobType.PublishContent) {
    await runtime.publishing.resume(job.id);
  } else if (job.type === JobType.RunAutomation) {
    await runtime.automations.resume(job.id);
  }
}

function isModelRuntimeEvent(event: RuntimeEvent): boolean {
  return [
    "agent.response.started",
    "agent.response.delta",
    "agent.tool_call.delta",
    "agent.response.completed",
  ].includes(event.type);
}

function modelEventType(type: string): ModelStreamEvent["type"] {
  if (type === "agent.response.started") return "response.started";
  if (type === "agent.response.delta") return "response.delta";
  if (type === "agent.tool_call.delta") return "response.tool_delta";
  return "response.completed";
}

function sessionIdForEvent(runId: string, job: JobRecord, event: RuntimeEvent): string {
  const destinationId = /(?:^|\/)destination:([^/]+)/.exec(event.taskId ?? "")?.[1];
  return destinationId
    ? `${runId}:destination:${destinationId}`
    : (job.sessionId ?? `${runId}:main`);
}

function nonNegativeInteger(value: string | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function runKind(value: string | undefined): "content" | "publication" | undefined {
  return value === "content" || value === "publication" ? value : undefined;
}

function runStatus(value: string | undefined): RunStatus | undefined {
  return Object.values(RunStatus).includes(value as RunStatus) ? (value as RunStatus) : undefined;
}

function isRunActivity(value: unknown): value is RunActivity {
  return Boolean(value) && typeof value === "object" && "sequence" in value! && "runId" in value!;
}

function jsonValue(value: unknown): ModelStreamEvent["data"] {
  return value === undefined ? null : (structuredClone(value) as ModelStreamEvent["data"]);
}

async function resolvePreparedPublication(
  runtime: Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>,
  session: RunSession,
): Promise<PreparedPublicationInput | null> {
  const destinationId = session.destination?.destinationId;
  if (!destinationId) return null;
  const jobIds = [...session.jobIds].reverse();
  const publications = await runtime.workspace.list(WorkspaceKind.Publication);
  for (const jobId of jobIds) {
    const prepared = publications
      .find((publication) => publication.jobId === jobId)
      ?.batch.destinations.find((item) => item.destinationId === destinationId)?.prepared;
    if (prepared) return prepared;
  }
  for (const jobId of jobIds) {
    const task = await runtime.tasks.get(jobId, `destination:${destinationId}/prepare`);
    if (
      (task?.status === "succeeded" || task?.status === "degraded") &&
      isPreparedPublicationInput(task.output)
    ) {
      return task.output;
    }
  }
  return null;
}

async function toChannelPublicationPreview(
  session: RunSession,
  prepared: PreparedPublicationInput,
  objects: ObjectStorageReader,
): Promise<ChannelPublicationPreview> {
  const destination = session.destination!;
  const coverAssetId =
    typeof prepared.metadata?.coverAssetId === "string"
      ? prepared.metadata.coverAssetId
      : undefined;
  const coverAsset = coverAssetId
    ? prepared.assets.find((asset) => asset.id === coverAssetId)
    : undefined;
  const coverSource = coverAsset
    ? await resolvePreviewImageSource(coverAsset.source.uri, coverAsset.mimeType, objects)
    : undefined;
  return {
    destinationId: destination.destinationId,
    channel: destination.channel,
    publicationType: destination.publicationType,
    title: prepared.title,
    digest: prepared.digest,
    body: {
      format: prepared.body.format,
      content: await resolvePreviewAssetUris(prepared.body.content, prepared.assets, objects),
    },
    ...(prepared.adaptation ? { adaptation: prepared.adaptation } : {}),
    ...(coverAsset && coverSource
      ? {
          cover: {
            assetId: coverAsset.id,
            source: coverSource,
            ...(coverAsset.mimeType ? { mimeType: coverAsset.mimeType } : {}),
            ...(coverAsset.alt ? { alt: coverAsset.alt } : {}),
            ...(coverAsset.width !== undefined ? { width: coverAsset.width } : {}),
            ...(coverAsset.height !== undefined ? { height: coverAsset.height } : {}),
          },
        }
      : {}),
  };
}

async function resolvePreviewAssetUris(
  content: string,
  assets: ContentAsset[],
  objects: ObjectStorageReader,
): Promise<string> {
  let resolved = content;
  for (const asset of assets) {
    const source = await resolvePreviewImageSource(asset.source.uri, asset.mimeType, objects);
    if (!source) continue;
    resolved = resolved
      .split(`asset://${encodeURIComponent(asset.id)}`)
      .join(escapeHtmlAttribute(source));
  }
  return resolved;
}

async function resolvePreviewImageSource(
  value: string,
  fallbackMimeType: string | undefined,
  objects: ObjectStorageReader,
): Promise<string | undefined> {
  const source = value.trim();
  if (/^(https?:|data:image\/[a-z0-9.+-]+;base64,)/i.test(source)) return source;
  const key = parseObjectStorageUri(source);
  if (!key) return undefined;
  const object = await objects.get(key);
  if (!object) return undefined;
  const contentType = object.contentType || fallbackMimeType || "application/octet-stream";
  if (!contentType.startsWith("image/")) return undefined;
  return encodeContentDataUri(object.body, contentType);
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function isPreparedPublicationInput(value: unknown): value is PreparedPublicationInput {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PreparedPublicationInput>;
  return (
    typeof candidate.title === "string" &&
    typeof candidate.digest === "string" &&
    Boolean(candidate.body) &&
    typeof candidate.body?.format === "string" &&
    typeof candidate.body.content === "string" &&
    Array.isArray(candidate.assets) &&
    candidate.assets.every(isContentAsset)
  );
}

function isContentAsset(value: unknown): value is ContentAsset {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<ContentAsset>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.mediaType === "string" &&
    Boolean(candidate.source) &&
    typeof candidate.source?.uri === "string" &&
    typeof candidate.checksum === "string"
  );
}
