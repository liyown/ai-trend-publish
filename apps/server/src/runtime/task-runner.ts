import { TaskClaimKind, TaskEffect } from "./constants.ts";
import type { RuntimeEventDraft, RuntimeEventPublisher } from "./events.ts";
import {
  TaskBusyError,
  TaskFingerprintConflictError,
  TaskNeedsAttentionError,
  UnknownTaskOutcomeError,
  type TaskContext,
  type TaskSpec,
  type TaskStore,
} from "./task.ts";
import { describeUnknown, fingerprint } from "./value.ts";
import { isCancellationAbort, JOB_CANCELLED_MESSAGE } from "./cancellation.ts";
import type { RunTaskActivityObserver } from "./run.ts";
import { defaultMetrics, METRIC_NAMES, type MetricsRegistry } from "#shared/observability";

export interface TaskRunnerOptions {
  leaseMs?: number;
  now?: () => Date;
  createSignal?: (taskId: string) => AbortSignal;
  /** Shared per-job abort signal (e.g. user cancellation from the run/job API). */
  signalForJob?: (jobId: string) => AbortSignal;
  events?: RuntimeEventPublisher;
  activities?: RunTaskActivityObserver;
  /** Replace stale Pure/Idempotent checkpoints when a resumed job's input changed. */
  resetStaleCheckpoints?: boolean;
  metrics?: MetricsRegistry;
}

export class TaskRunner {
  private readonly leaseMs: number;
  private readonly now: () => Date;
  private readonly createSignal: (taskId: string) => AbortSignal;
  private readonly signalForJob?: (jobId: string) => AbortSignal;
  private readonly events?: RuntimeEventPublisher;
  private readonly activities?: RunTaskActivityObserver;
  private readonly resetStaleCheckpoints: boolean;
  private readonly metrics: MetricsRegistry;

  constructor(
    private readonly store: TaskStore,
    options: TaskRunnerOptions = {},
  ) {
    this.leaseMs = options.leaseMs ?? 15 * 60_000;
    this.now = options.now ?? (() => new Date());
    this.createSignal = options.createSignal ?? (() => new AbortController().signal);
    this.signalForJob = options.signalForJob;
    this.events = options.events;
    this.activities = options.activities;
    this.resetStaleCheckpoints = options.resetStaleCheckpoints === true;
    this.metrics = options.metrics ?? defaultMetrics;
  }

  forJob(jobId: string): TaskContext {
    return this.createContext(jobId, "");
  }

  private signal(taskId: string, jobId: string): AbortSignal {
    return this.signalForJob ? this.signalForJob(jobId) : this.createSignal(taskId);
  }

  private createContext(jobId: string, prefix: string): TaskContext {
    return {
      jobId,
      ...(prefix ? { taskId: prefix } : {}),
      run: <T>(
        spec: TaskSpec<T>,
        execute: (signal: AbortSignal, task: TaskContext) => Promise<T>,
      ) => this.run(jobId, prefix, spec, execute),
      scope: (childPrefix: string) =>
        this.createContext(jobId, joinTaskId(prefix, normalizeTaskId(childPrefix))),
      emit: <T>(type: string, data?: T) => {
        this.publish({
          type,
          jobId,
          ...(prefix ? { taskId: prefix } : {}),
          ...(data === undefined ? {} : { data }),
        });
      },
    };
  }

  private async run<T>(
    jobId: string,
    prefix: string,
    spec: TaskSpec<T>,
    execute: (signal: AbortSignal, task: TaskContext) => Promise<T>,
  ): Promise<T> {
    const taskId = joinTaskId(prefix, normalizeTaskId(spec.id));
    if (spec.transient) return await this.runTransient(jobId, taskId, spec, execute);
    const taskFingerprint = await fingerprint({ version: spec.version, input: spec.input });
    const now = this.now().toISOString();
    const claim = await this.store.claim<T>({
      jobId,
      taskId,
      fingerprint: taskFingerprint,
      version: spec.version,
      effect: spec.effect ?? TaskEffect.Pure,
      leaseMs: this.leaseMs,
      now,
      resetOnConflict: this.resetStaleCheckpoints,
    });

    if (claim.kind === TaskClaimKind.Replay) return claim.record.output as T;
    if (claim.kind === TaskClaimKind.Conflict)
      throw new TaskFingerprintConflictError(jobId, taskId);
    if (claim.kind === TaskClaimKind.Busy) throw new TaskBusyError(jobId, taskId);
    if (claim.kind === TaskClaimKind.Unknown) {
      throw new TaskNeedsAttentionError(
        jobId,
        taskId,
        claim.record.error ?? "任务结果未知，需要人工确认",
      );
    }

    this.publish({
      type: "task.started",
      jobId,
      taskId,
      data: { version: spec.version, attempt: claim.record.attempt, effect: claim.record.effect },
    });
    await this.notifyActivity({
      jobId,
      taskId,
      attempt: claim.record.attempt,
      effect: claim.record.effect,
      input: spec.input,
      status: "running",
      occurredAt: now,
    });

    const signal = this.signal(taskId, jobId);
    try {
      if (isCancelledSignal(signal)) {
        await this.store.fail(
          jobId,
          taskId,
          JOB_CANCELLED_MESSAGE,
          this.now().toISOString(),
          claim.record.attempt,
        );
        this.publish({
          type: "task.failed",
          jobId,
          taskId,
          data: { error: JOB_CANCELLED_MESSAGE, cancelled: true },
        });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt: claim.record.attempt,
          effect: claim.record.effect,
          error: JOB_CANCELLED_MESSAGE,
          status: "cancelled",
          occurredAt: this.now().toISOString(),
        });
        throw signal.reason ?? new DOMException(JOB_CANCELLED_MESSAGE, "AbortError");
      }
      const output = await execute(signal, this.createContext(jobId, taskId));
      await this.store.succeed(
        jobId,
        taskId,
        output,
        this.now().toISOString(),
        claim.record.attempt,
      );
      if (claim.record.attempt > 1) {
        this.metrics.increment(METRIC_NAMES.TaskRecoveries, { kind: "retry" });
      }
      this.publish({ type: "task.succeeded", jobId, taskId });
      await this.notifyActivity({
        jobId,
        taskId,
        attempt: claim.record.attempt,
        effect: claim.record.effect,
        output,
        status: "succeeded",
        occurredAt: this.now().toISOString(),
      });
      return output;
    } catch (error) {
      const message = errorMessage(error);
      const cancelled = isCancellationAbort(signal, error);
      if (
        error instanceof UnknownTaskOutcomeError ||
        (spec.effect === TaskEffect.Unsafe && (isAbort(error) || cancelled))
      ) {
        const unknownMessage =
          cancelled && !(error instanceof UnknownTaskOutcomeError)
            ? `${JOB_CANCELLED_MESSAGE}，无法确认外部副作用是否已经发生`
            : message;
        await this.store.markUnknown(
          jobId,
          taskId,
          unknownMessage,
          this.now().toISOString(),
          claim.record.attempt,
        );
        this.metrics.increment(METRIC_NAMES.TaskFailures, { outcome: "needs_attention" });
        this.publish({ type: "task.unknown", jobId, taskId, data: { error: unknownMessage } });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt: claim.record.attempt,
          effect: claim.record.effect,
          error: unknownMessage,
          status: "needs_attention",
          occurredAt: this.now().toISOString(),
        });
        throw new TaskNeedsAttentionError(jobId, taskId, unknownMessage);
      }
      if (cancelled) {
        await this.store.fail(
          jobId,
          taskId,
          JOB_CANCELLED_MESSAGE,
          this.now().toISOString(),
          claim.record.attempt,
        );
        this.publish({
          type: "task.failed",
          jobId,
          taskId,
          data: { error: JOB_CANCELLED_MESSAGE, cancelled: true },
        });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt: claim.record.attempt,
          effect: claim.record.effect,
          error: JOB_CANCELLED_MESSAGE,
          status: "cancelled",
          occurredAt: this.now().toISOString(),
        });
        throw error;
      }
      if (spec.optional && spec.fallback) {
        let output: T;
        try {
          output = await spec.fallback(error);
        } catch (fallbackError) {
          const fallbackMessage = `任务 ${taskId} 降级处理失败：${errorMessage(fallbackError)}（原始错误：${message}）`;
          await this.store.fail(
            jobId,
            taskId,
            fallbackMessage,
            this.now().toISOString(),
            claim.record.attempt,
          );
          this.metrics.increment(METRIC_NAMES.TaskFailures, { outcome: "failed" });
          this.publish({ type: "task.failed", jobId, taskId, data: { error: fallbackMessage } });
          await this.notifyActivity({
            jobId,
            taskId,
            attempt: claim.record.attempt,
            effect: claim.record.effect,
            error: fallbackMessage,
            status: "failed",
            occurredAt: this.now().toISOString(),
          });
          throw new Error(fallbackMessage, { cause: fallbackError });
        }
        await this.store.degrade(
          jobId,
          taskId,
          output,
          message,
          this.now().toISOString(),
          claim.record.attempt,
        );
        this.metrics.increment(METRIC_NAMES.TaskRecoveries, { kind: "fallback" });
        this.publish({ type: "task.degraded", jobId, taskId, data: { error: message } });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt: claim.record.attempt,
          effect: claim.record.effect,
          output,
          error: message,
          status: "succeeded",
          occurredAt: this.now().toISOString(),
        });
        return output;
      }
      await this.store.fail(jobId, taskId, message, this.now().toISOString(), claim.record.attempt);
      this.metrics.increment(METRIC_NAMES.TaskFailures, { outcome: "failed" });
      this.publish({ type: "task.failed", jobId, taskId, data: { error: message } });
      await this.notifyActivity({
        jobId,
        taskId,
        attempt: claim.record.attempt,
        effect: claim.record.effect,
        error: message,
        status: "failed",
        occurredAt: this.now().toISOString(),
      });
      throw error;
    }
  }

  private async runTransient<T>(
    jobId: string,
    taskId: string,
    spec: TaskSpec<T>,
    execute: (signal: AbortSignal, task: TaskContext) => Promise<T>,
  ): Promise<T> {
    const effect = spec.effect ?? TaskEffect.Pure;
    if (effect === TaskEffect.Unsafe) {
      throw new Error(`临时任务 ${taskId} 不能执行不可安全重试的外部副作用`);
    }
    const attempt = 1;
    const startedAt = this.now().toISOString();
    this.publish({
      type: "task.started",
      jobId,
      taskId,
      data: { version: spec.version, attempt, effect, transient: true },
    });
    await this.notifyActivity({
      jobId,
      taskId,
      attempt,
      effect,
      status: "running",
      occurredAt: startedAt,
    });
    const signal = this.signal(taskId, jobId);
    try {
      if (isCancelledSignal(signal)) {
        this.publish({
          type: "task.failed",
          jobId,
          taskId,
          data: { error: JOB_CANCELLED_MESSAGE, transient: true, cancelled: true },
        });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt,
          effect,
          error: JOB_CANCELLED_MESSAGE,
          status: "cancelled",
          occurredAt: this.now().toISOString(),
        });
        throw signal.reason ?? new DOMException(JOB_CANCELLED_MESSAGE, "AbortError");
      }
      const output = await execute(signal, this.createContext(jobId, taskId));
      this.publish({ type: "task.succeeded", jobId, taskId, data: { transient: true } });
      await this.notifyActivity({
        jobId,
        taskId,
        attempt,
        effect,
        status: "succeeded",
        occurredAt: this.now().toISOString(),
      });
      return output;
    } catch (error) {
      const message = errorMessage(error);
      if (isCancellationAbort(signal, error)) {
        this.publish({
          type: "task.failed",
          jobId,
          taskId,
          data: { error: JOB_CANCELLED_MESSAGE, transient: true, cancelled: true },
        });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt,
          effect,
          error: JOB_CANCELLED_MESSAGE,
          status: "cancelled",
          occurredAt: this.now().toISOString(),
        });
        throw error;
      }
      if (spec.optional && spec.fallback) {
        const output = await spec.fallback(error);
        this.metrics.increment(METRIC_NAMES.TaskRecoveries, { kind: "fallback" });
        this.publish({
          type: "task.degraded",
          jobId,
          taskId,
          data: { error: message, transient: true },
        });
        await this.notifyActivity({
          jobId,
          taskId,
          attempt,
          effect,
          error: message,
          status: "succeeded",
          occurredAt: this.now().toISOString(),
        });
        return output;
      }
      this.publish({
        type: "task.failed",
        jobId,
        taskId,
        data: { error: message, transient: true },
      });
      this.metrics.increment(METRIC_NAMES.TaskFailures, { outcome: "failed" });
      await this.notifyActivity({
        jobId,
        taskId,
        attempt,
        effect,
        error: message,
        status: "failed",
        occurredAt: this.now().toISOString(),
      });
      throw error;
    }
  }

  /** Activity recording is observational and must never leave a task stuck in Running. */
  private async notifyActivity(
    input: Parameters<NonNullable<RunTaskActivityObserver["onTaskActivity"]>>[0],
  ): Promise<void> {
    if (!this.activities) return;
    try {
      await this.activities.onTaskActivity(input);
    } catch {
      // Run activity persistence is best-effort; checkpoint state remains authoritative.
    }
  }

  private publish(event: RuntimeEventDraft): void {
    this.events?.publish(event);
  }
}

function isCancelledSignal(signal: AbortSignal): boolean {
  if (!signal.aborted) return false;
  const reason = signal.reason;
  if (
    (reason instanceof DOMException || reason instanceof Error) &&
    reason.name === "TimeoutError"
  ) {
    return false;
  }
  return true;
}

function normalizeTaskId(value: string): string {
  const normalized = value
    .trim()
    .replace(/[^a-zA-Z0-9._:@/-]+/g, "-")
    .replace(/^\/+|\/+$/g, "");
  if (!normalized) throw new Error("Task id is required");
  return normalized;
}

function joinTaskId(prefix: string, id: string): string {
  return prefix ? `${prefix}/${id}` : id;
}

function errorMessage(error: unknown): string {
  return describeUnknown(error);
}

function isAbort(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}
