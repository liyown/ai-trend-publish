import { and, asc, count, desc, eq, gt, max } from "drizzle-orm";
import type { RunActivity, RunRecord, RunSession } from "@trendpublish/contracts";
import {
  decideJobClaim,
  JobStatus,
  TaskClaimKind,
  TaskEffect,
  TaskStatus,
  type JobClaim,
  type JobClaimInput,
  type JobRecord,
  type JobStore,
  type NewRunActivity,
  type RunListFilter,
  type RunStore,
  type TaskClaim,
  type TaskClaimInput,
  type TaskRecord,
  type TaskStore,
} from "#runtime";
import type { SqliteDatabaseHandle } from "./client.ts";
import {
  internalSchemaVersions,
  runtimeJobs,
  runtimeRunActivities,
  runtimeRuns,
  runtimeRunSessions,
  runtimeTasks,
} from "./schema.ts";

export class DrizzleJobStore implements JobStore {
  constructor(private readonly handle: SqliteDatabaseHandle) {}

  create<TInput, TOutput = unknown>(
    job: JobRecord<TInput, TOutput>,
  ): Promise<JobRecord<TInput, TOutput>> {
    this.handle.db
      .insert(runtimeJobs)
      .values({
        id: job.id,
        type: job.type,
        status: job.status,
        data: job as JobRecord,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      })
      .run();
    return Promise.resolve(structuredClone(job));
  }

  get<TInput = unknown, TOutput = unknown>(id: string): Promise<JobRecord<TInput, TOutput> | null> {
    const row = this.handle.db.select().from(runtimeJobs).where(eq(runtimeJobs.id, id)).get();
    return Promise.resolve(row ? structuredClone(row.data as JobRecord<TInput, TOutput>) : null);
  }

  list(type?: string, limit = 100, offset = 0): Promise<JobRecord[]> {
    const query = type
      ? this.handle.db
          .select()
          .from(runtimeJobs)
          .where(eq(runtimeJobs.type, type))
          .orderBy(desc(runtimeJobs.createdAt))
          .limit(limit)
          .offset(offset)
          .all()
      : this.handle.db
          .select()
          .from(runtimeJobs)
          .orderBy(desc(runtimeJobs.createdAt))
          .limit(limit)
          .offset(offset)
          .all();
    return Promise.resolve(query.map((row) => structuredClone(row.data)));
  }

  update<TInput = unknown, TOutput = unknown>(
    job: JobRecord<TInput, TOutput>,
  ): Promise<JobRecord<TInput, TOutput>> {
    const result = this.handle.db
      .update(runtimeJobs)
      .set({
        status: job.status,
        data: job as JobRecord,
        updatedAt: job.updatedAt,
      })
      .where(eq(runtimeJobs.id, job.id))
      .run();
    if (!result.changes) throw new Error(`任务不存在：${job.id}`);
    return Promise.resolve(structuredClone(job));
  }

  updateWhereStatus<TInput = unknown, TOutput = unknown>(
    id: string,
    expectedStatuses: JobStatus[],
    update: (current: JobRecord<TInput, TOutput>) => JobRecord<TInput, TOutput>,
  ): Promise<JobRecord<TInput, TOutput> | null> {
    return Promise.resolve(
      this.handle.db.transaction(
        (tx) => {
          const row = tx.select().from(runtimeJobs).where(eq(runtimeJobs.id, id)).get();
          if (!row) return null;
          const current = row.data as JobRecord<TInput, TOutput>;
          if (!expectedStatuses.includes(current.status)) return null;
          const next = update(structuredClone(current));
          const result = tx
            .update(runtimeJobs)
            .set({
              status: next.status,
              data: next as JobRecord,
              updatedAt: next.updatedAt,
            })
            .where(and(eq(runtimeJobs.id, id), eq(runtimeJobs.status, current.status)))
            .run();
          if (!result.changes) return null;
          return next;
        },
        { behavior: "immediate" },
      ),
    );
  }

  claim<TInput = unknown, TOutput = unknown>(
    input: JobClaimInput,
  ): Promise<JobClaim<TInput, TOutput>> {
    const claim = this.handle.db.transaction(
      (tx) => {
        const row = tx.select().from(runtimeJobs).where(eq(runtimeJobs.id, input.id)).get();
        if (!row) throw new Error(`任务不存在：${input.id}`);
        const current = row.data as JobRecord<TInput, TOutput>;
        const decision = decideJobClaim(current, input);
        if (decision.kind === "claimed") {
          tx.update(runtimeJobs)
            .set({
              status: decision.record.status,
              data: decision.record as JobRecord,
              updatedAt: decision.record.updatedAt,
            })
            .where(
              and(
                eq(runtimeJobs.id, input.id),
                eq(runtimeJobs.status, decision.previousStatus ?? ""),
              ),
            )
            .run();
        }
        return decision;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(claim));
  }
}

export class DrizzleTaskStore implements TaskStore {
  constructor(private readonly handle: SqliteDatabaseHandle) {}

  claim<T = unknown>(input: TaskClaimInput): Promise<TaskClaim<T>> {
    const claim = this.handle.db.transaction(
      (tx) => {
        const row = tx
          .select()
          .from(runtimeTasks)
          .where(and(eq(runtimeTasks.jobId, input.jobId), eq(runtimeTasks.taskId, input.taskId)))
          .get();
        const current = row ? (row.data as TaskRecord<T>) : null;
        const decision = decideTaskClaim(current, input);
        if (
          decision.kind === TaskClaimKind.Claimed ||
          (decision.kind === TaskClaimKind.Unknown &&
            current?.status === TaskStatus.Running &&
            current.effect === TaskEffect.Unsafe)
        ) {
          this.putTaskSync(tx, decision.record);
        }
        return decision;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(claim));
  }

  succeed<T>(
    jobId: string,
    taskId: string,
    output: T,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord<T>> {
    return this.finishTask(
      jobId,
      taskId,
      { status: TaskStatus.Succeeded, output, now },
      expectedAttempt,
    );
  }

  degrade<T>(
    jobId: string,
    taskId: string,
    output: T,
    error: string,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord<T>> {
    return this.finishTask(
      jobId,
      taskId,
      { status: TaskStatus.Degraded, output, error, now },
      expectedAttempt,
    );
  }

  fail(
    jobId: string,
    taskId: string,
    error: string,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord> {
    return this.finishTask(
      jobId,
      taskId,
      { status: TaskStatus.Failed, error, now },
      expectedAttempt,
    );
  }

  markUnknown(
    jobId: string,
    taskId: string,
    error: string,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord> {
    return this.finishTask(
      jobId,
      taskId,
      { status: TaskStatus.Unknown, error, now },
      expectedAttempt,
    );
  }

  resolve<T = unknown>(
    jobId: string,
    taskId: string,
    resolution: { outcome: "failed"; error: string } | { outcome: "succeeded"; output: T },
    now: string,
  ): Promise<TaskRecord<T>> {
    const record = this.handle.db.transaction(
      (tx) => {
        const row = tx
          .select()
          .from(runtimeTasks)
          .where(and(eq(runtimeTasks.jobId, jobId), eq(runtimeTasks.taskId, taskId)))
          .get();
        if (!row) throw new Error(`任务检查点不存在：${jobId}/${taskId}`);
        const current = row.data as TaskRecord<T>;
        if (current.status !== TaskStatus.Unknown) {
          throw new Error(`任务 ${jobId}/${taskId} 不处于未知状态，无法核销`);
        }
        const next: TaskRecord<T> =
          resolution.outcome === "failed"
            ? {
                ...current,
                status: TaskStatus.Failed,
                output: undefined,
                error: resolution.error,
                updatedAt: now,
                finishedAt: now,
                leaseExpiresAt: undefined,
              }
            : {
                ...current,
                status: TaskStatus.Succeeded,
                output: resolution.output,
                error: undefined,
                updatedAt: now,
                finishedAt: now,
                leaseExpiresAt: undefined,
              };
        this.putTaskSync(tx, next);
        return next;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(record));
  }

  get<T = unknown>(jobId: string, taskId: string): Promise<TaskRecord<T> | null> {
    const row = this.handle.db
      .select()
      .from(runtimeTasks)
      .where(and(eq(runtimeTasks.jobId, jobId), eq(runtimeTasks.taskId, taskId)))
      .get();
    return Promise.resolve(row ? structuredClone(row.data as TaskRecord<T>) : null);
  }

  list(jobId: string): Promise<TaskRecord[]> {
    const rows = this.handle.db
      .select()
      .from(runtimeTasks)
      .where(eq(runtimeTasks.jobId, jobId))
      .orderBy(asc(runtimeTasks.updatedAt))
      .all();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }

  expireLeases(jobId: string, now: string): Promise<void> {
    this.handle.db.transaction(
      (tx) => {
        const rows = tx
          .select()
          .from(runtimeTasks)
          .where(and(eq(runtimeTasks.jobId, jobId), eq(runtimeTasks.status, TaskStatus.Running)))
          .all();
        for (const row of rows) {
          const record = row.data as TaskRecord;
          this.putTaskSync(tx, { ...record, leaseExpiresAt: now, updatedAt: now });
        }
      },
      { behavior: "immediate" },
    );
    return Promise.resolve();
  }

  copyCheckpoints(
    fromJobId: string,
    toJobId: string,
    predicate: (task: TaskRecord) => boolean,
    _now: string,
  ): Promise<number> {
    const copied = this.handle.db.transaction(
      (tx) => {
        const rows = tx.select().from(runtimeTasks).where(eq(runtimeTasks.jobId, fromJobId)).all();
        const existing = new Set(
          tx
            .select({ taskId: runtimeTasks.taskId })
            .from(runtimeTasks)
            .where(eq(runtimeTasks.jobId, toJobId))
            .all()
            .map((row) => row.taskId),
        );
        let count = 0;
        for (const row of rows) {
          const record = row.data as TaskRecord;
          if (!predicate(record) || existing.has(record.taskId)) continue;
          const next: TaskRecord = { ...record, jobId: toJobId };
          tx.insert(runtimeTasks)
            .values({
              jobId: toJobId,
              taskId: next.taskId,
              status: next.status,
              fingerprint: next.fingerprint,
              data: next,
              updatedAt: next.updatedAt,
            })
            .run();
          existing.add(next.taskId);
          count += 1;
        }
        return count;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(copied);
  }

  private finishTask<T>(
    jobId: string,
    taskId: string,
    change: { status: TaskRecord["status"]; output?: T; error?: string; now: string },
    expectedAttempt?: number,
  ): Promise<TaskRecord<T>> {
    const next = this.handle.db.transaction(
      (tx) => {
        const row = tx
          .select()
          .from(runtimeTasks)
          .where(and(eq(runtimeTasks.jobId, jobId), eq(runtimeTasks.taskId, taskId)))
          .get();
        if (!row) throw new Error(`任务检查点不存在：${jobId}/${taskId}`);
        const current = row.data as TaskRecord<T>;
        if (current.status !== TaskStatus.Running) {
          throw new Error(`任务 ${jobId}/${taskId} 没有处于运行状态`);
        }
        if (expectedAttempt !== undefined && current.attempt !== expectedAttempt) {
          throw new Error(`任务 ${jobId}/${taskId} 的尝试版本已过期`);
        }
        const updated: TaskRecord<T> = {
          ...current,
          status: change.status,
          output: change.output,
          error: change.error,
          updatedAt: change.now,
          finishedAt: change.now,
          leaseExpiresAt: undefined,
        };
        const result = tx
          .update(runtimeTasks)
          .set({
            status: updated.status,
            data: updated,
            updatedAt: updated.updatedAt,
          })
          .where(
            and(
              eq(runtimeTasks.jobId, jobId),
              eq(runtimeTasks.taskId, taskId),
              eq(runtimeTasks.status, TaskStatus.Running),
            ),
          )
          .run();
        if (!result.changes) {
          throw new Error(`任务 ${jobId}/${taskId} 的检查点已被并发更新`);
        }
        return updated;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(next));
  }

  private putTaskSync(db: typeof this.handle.db, record: TaskRecord): void {
    db.insert(runtimeTasks)
      .values({
        jobId: record.jobId,
        taskId: record.taskId,
        status: record.status,
        fingerprint: record.fingerprint,
        data: record,
        updatedAt: record.updatedAt,
      })
      .onConflictDoUpdate({
        target: [runtimeTasks.jobId, runtimeTasks.taskId],
        set: {
          status: record.status,
          fingerprint: record.fingerprint,
          data: record,
          updatedAt: record.updatedAt,
        },
      })
      .run();
  }
}

export class DrizzleRunStore implements RunStore {
  constructor(private readonly handle: SqliteDatabaseHandle) {}

  getSchemaVersion(key: string): Promise<string | null> {
    const row = this.handle.db
      .select()
      .from(internalSchemaVersions)
      .where(eq(internalSchemaVersions.name, key))
      .get();
    return Promise.resolve(row ? row.version : null);
  }

  setSchemaVersion(key: string, version: string, completedAt: string): Promise<void> {
    this.handle.db
      .insert(internalSchemaVersions)
      .values({ name: key, version, updatedAt: completedAt })
      .onConflictDoUpdate({
        target: internalSchemaVersions.name,
        set: { version, updatedAt: completedAt },
      })
      .run();
    return Promise.resolve();
  }

  createRun(run: RunRecord): Promise<RunRecord> {
    this.handle.db
      .insert(runtimeRuns)
      .values({
        id: run.id,
        kind: run.kind,
        status: run.status,
        planId: run.planId ?? null,
        packageId: run.packageId ?? null,
        data: run,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
      })
      .run();
    return Promise.resolve(structuredClone(run));
  }

  getRun(id: string): Promise<RunRecord | null> {
    const row = this.handle.db.select().from(runtimeRuns).where(eq(runtimeRuns.id, id)).get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  listRuns(filter: RunListFilter = {}, limit = 100, offset = 0): Promise<RunRecord[]> {
    const conditions = [];
    if (filter.planId) conditions.push(eq(runtimeRuns.planId, filter.planId));
    if (filter.kind) conditions.push(eq(runtimeRuns.kind, filter.kind));
    if (filter.status) conditions.push(eq(runtimeRuns.status, filter.status));

    const rows = conditions.length
      ? this.handle.db
          .select()
          .from(runtimeRuns)
          .where(and(...conditions))
          .orderBy(desc(runtimeRuns.createdAt))
          .limit(limit)
          .offset(offset)
          .all()
      : this.handle.db
          .select()
          .from(runtimeRuns)
          .orderBy(desc(runtimeRuns.createdAt))
          .limit(limit)
          .offset(offset)
          .all();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }

  countRuns(filter: RunListFilter = {}): Promise<number> {
    const conditions = [];
    if (filter.planId) conditions.push(eq(runtimeRuns.planId, filter.planId));
    if (filter.kind) conditions.push(eq(runtimeRuns.kind, filter.kind));
    if (filter.status) conditions.push(eq(runtimeRuns.status, filter.status));

    const row = conditions.length
      ? this.handle.db
          .select({ total: count() })
          .from(runtimeRuns)
          .where(and(...conditions))
          .get()
      : this.handle.db.select({ total: count() }).from(runtimeRuns).get();
    return Promise.resolve(row?.total ?? 0);
  }

  updateRun(run: RunRecord): Promise<RunRecord> {
    const result = this.handle.db
      .update(runtimeRuns)
      .set({
        status: run.status,
        planId: run.planId ?? null,
        packageId: run.packageId ?? null,
        data: run,
        updatedAt: run.updatedAt,
      })
      .where(eq(runtimeRuns.id, run.id))
      .run();
    if (!result.changes) throw new Error(`运行不存在：${run.id}`);
    return Promise.resolve(structuredClone(run));
  }

  createSession(session: RunSession): Promise<RunSession> {
    this.handle.db
      .insert(runtimeRunSessions)
      .values({
        id: session.id,
        runId: session.runId,
        kind: session.kind,
        status: session.status,
        destinationId: session.destination?.destinationId ?? null,
        data: session,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
      })
      .run();
    return Promise.resolve(structuredClone(session));
  }

  getSession(id: string): Promise<RunSession | null> {
    const row = this.handle.db
      .select()
      .from(runtimeRunSessions)
      .where(eq(runtimeRunSessions.id, id))
      .get();
    return Promise.resolve(row ? structuredClone(row.data) : null);
  }

  listSessions(runId: string): Promise<RunSession[]> {
    const rows = this.handle.db
      .select()
      .from(runtimeRunSessions)
      .where(eq(runtimeRunSessions.runId, runId))
      .orderBy(asc(runtimeRunSessions.createdAt))
      .all();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }

  updateSession(session: RunSession): Promise<RunSession> {
    const result = this.handle.db
      .update(runtimeRunSessions)
      .set({
        status: session.status,
        destinationId: session.destination?.destinationId ?? null,
        data: session,
        updatedAt: session.updatedAt,
      })
      .where(eq(runtimeRunSessions.id, session.id))
      .run();
    if (!result.changes) throw new Error(`运行会话不存在：${session.id}`);
    return Promise.resolve(structuredClone(session));
  }

  appendActivity(input: NewRunActivity): Promise<RunActivity> {
    const key = `${input.sessionId}:${input.jobId ?? ""}:${input.taskId ?? input.kind}:${input.attempt ?? 1}`;
    const activity = this.handle.db.transaction(
      (tx) => {
        const existing = tx
          .select({ id: runtimeRunActivities.id })
          .from(runtimeRunActivities)
          .where(
            and(
              eq(runtimeRunActivities.runId, input.runId),
              eq(runtimeRunActivities.activityKey, key),
            ),
          )
          .get();
        const maxRow = tx
          .select({ maxSeq: max(runtimeRunActivities.sequence) })
          .from(runtimeRunActivities)
          .where(eq(runtimeRunActivities.runId, input.runId))
          .get();
        const sequence = (maxRow?.maxSeq ?? 0) + 1;
        const next: RunActivity = {
          ...structuredClone(input),
          id: existing?.id ?? `activity-${input.runId}-${sequence}`,
          sequence,
        };
        if (existing) {
          tx.update(runtimeRunActivities)
            .set({
              sequence: next.sequence,
              kind: next.kind,
              status: next.status,
              data: next,
              updatedAt: next.updatedAt,
            })
            .where(eq(runtimeRunActivities.id, next.id))
            .run();
        } else {
          tx.insert(runtimeRunActivities)
            .values({
              id: next.id,
              runId: next.runId,
              sessionId: next.sessionId,
              sequence: next.sequence,
              activityKey: key,
              kind: next.kind,
              status: next.status,
              data: next,
              updatedAt: next.updatedAt,
            })
            .run();
        }
        return next;
      },
      { behavior: "immediate" },
    );
    return Promise.resolve(structuredClone(activity));
  }

  listActivities(runId: string, sessionId?: string, afterSequence = 0): Promise<RunActivity[]> {
    const conditions = [
      eq(runtimeRunActivities.runId, runId),
      gt(runtimeRunActivities.sequence, afterSequence),
    ];
    if (sessionId) conditions.push(eq(runtimeRunActivities.sessionId, sessionId));
    const rows = this.handle.db
      .select()
      .from(runtimeRunActivities)
      .where(and(...conditions))
      .orderBy(asc(runtimeRunActivities.sequence))
      .all();
    return Promise.resolve(rows.map((row) => structuredClone(row.data)));
  }
}

function decideTaskClaim<T>(current: TaskRecord<T> | null, input: TaskClaimInput): TaskClaim<T> {
  if (current && (current.fingerprint !== input.fingerprint || current.version !== input.version)) {
    const activeLease =
      current.status === TaskStatus.Running &&
      Boolean(current.leaseExpiresAt) &&
      current.leaseExpiresAt! > input.now;
    const resettable =
      input.resetOnConflict === true &&
      current.effect !== TaskEffect.Unsafe &&
      input.effect !== TaskEffect.Unsafe &&
      !activeLease;
    if (!resettable) {
      return { kind: TaskClaimKind.Conflict, record: current };
    }
  } else {
    if (current?.status === TaskStatus.Succeeded || current?.status === TaskStatus.Degraded) {
      return { kind: TaskClaimKind.Replay, record: current };
    }
    if (current?.status === TaskStatus.Unknown) {
      return { kind: TaskClaimKind.Unknown, record: current };
    }
    if (
      current?.status === TaskStatus.Running &&
      current.leaseExpiresAt &&
      current.leaseExpiresAt > input.now
    ) {
      return { kind: TaskClaimKind.Busy, record: current };
    }
    if (current?.status === TaskStatus.Running && current.effect === TaskEffect.Unsafe) {
      const unknown = {
        ...current,
        status: TaskStatus.Unknown,
        error: "执行器失联，无法确认外部副作用是否已经发生",
        updatedAt: input.now,
        finishedAt: input.now,
        leaseExpiresAt: undefined,
      };
      return { kind: TaskClaimKind.Unknown, record: unknown };
    }
  }
  const record: TaskRecord<T> = {
    jobId: input.jobId,
    taskId: input.taskId,
    fingerprint: input.fingerprint,
    version: input.version,
    effect: input.effect,
    status: TaskStatus.Running,
    attempt: (current?.attempt ?? 0) + 1,
    startedAt: input.now,
    updatedAt: input.now,
    leaseExpiresAt: new Date(Date.parse(input.now) + input.leaseMs).toISOString(),
  };
  return { kind: TaskClaimKind.Claimed, record };
}
