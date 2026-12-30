import { TaskClaimKind, type TaskEffect, type TaskStatus } from "./constants.ts";

export { TaskEffect, TaskStatus } from "./constants.ts";

export interface TaskRecord<T = unknown> {
  jobId: string;
  taskId: string;
  fingerprint: string;
  version: string;
  effect: TaskEffect;
  status: TaskStatus;
  attempt: number;
  output?: T;
  error?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  leaseExpiresAt?: string;
}

export interface TaskClaimInput {
  jobId: string;
  taskId: string;
  fingerprint: string;
  version: string;
  effect: TaskEffect;
  leaseMs: number;
  now: string;
  /**
   * When true, a changed input fingerprint may replace a stale Pure/Idempotent checkpoint with a
   * fresh claim instead of permanently failing the job. Unsafe tasks always keep their conflict.
   */
  resetOnConflict?: boolean;
}

export type TaskClaim<T = unknown> =
  | { kind: typeof TaskClaimKind.Claimed; record: TaskRecord<T> }
  | { kind: typeof TaskClaimKind.Replay; record: TaskRecord<T> }
  | { kind: typeof TaskClaimKind.Conflict; record: TaskRecord<T> }
  | { kind: typeof TaskClaimKind.Busy; record: TaskRecord<T> }
  | { kind: typeof TaskClaimKind.Unknown; record: TaskRecord<T> };

export interface TaskStore {
  claim<T = unknown>(input: TaskClaimInput): Promise<TaskClaim<T>>;
  succeed<T>(
    jobId: string,
    taskId: string,
    output: T,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord<T>>;
  degrade<T>(
    jobId: string,
    taskId: string,
    output: T,
    error: string,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord<T>>;
  fail(
    jobId: string,
    taskId: string,
    error: string,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord>;
  markUnknown(
    jobId: string,
    taskId: string,
    error: string,
    now: string,
    expectedAttempt?: number,
  ): Promise<TaskRecord>;
  /** 人工核销一个 Unknown 外部副作用：确认未发生（→Failed）或已发生（→Succeeded）。 */
  resolve<T = unknown>(
    jobId: string,
    taskId: string,
    resolution: TaskResolution<T>,
    now: string,
  ): Promise<TaskRecord<T>>;
  get<T = unknown>(jobId: string, taskId: string): Promise<TaskRecord<T> | null>;
  list(jobId: string): Promise<TaskRecord[]>;
  /** 将某 Job 仍在运行态的任务租约立即置为过期，供中断恢复时重新认领（Unsafe 转 Unknown）。 */
  expireLeases(jobId: string, now: string): Promise<void>;
  /** Reuse succeeded checkpoints from an earlier job (e.g. a destination retry) under a new job id. */
  copyCheckpoints?(
    fromJobId: string,
    toJobId: string,
    predicate: (task: TaskRecord) => boolean,
    now: string,
  ): Promise<number>;
}

export type TaskResolution<T = unknown> =
  | { outcome: "failed"; error: string }
  | { outcome: "succeeded"; output: T };

export interface TaskSpec<T> {
  id: string;
  version: string;
  input: unknown;
  effect?: TaskEffect;
  optional?: boolean;
  fallback?: (error: unknown) => T | Promise<T>;
  /** Executes with lifecycle events but without writing input or output to the Task checkpoint store. */
  transient?: boolean;
}

export interface TaskContext {
  readonly jobId: string;
  readonly taskId?: string;
  run<T>(
    spec: TaskSpec<T>,
    execute: (signal: AbortSignal, task: TaskContext) => Promise<T>,
  ): Promise<T>;
  scope(prefix: string): TaskContext;
  emit<T = unknown>(type: string, data?: T): void;
}

export class TaskFingerprintConflictError extends Error {
  constructor(
    readonly jobId: string,
    readonly taskId: string,
  ) {
    super(`任务 ${jobId}/${taskId} 的输入或实现版本已改变，不能复用旧检查点`);
    this.name = "TaskFingerprintConflictError";
  }
}

export class TaskBusyError extends Error {
  constructor(
    readonly jobId: string,
    readonly taskId: string,
  ) {
    super(`任务 ${jobId}/${taskId} 正在由其他执行器处理`);
    this.name = "TaskBusyError";
  }
}

export class UnknownTaskOutcomeError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UnknownTaskOutcomeError";
  }
}

export class TaskNeedsAttentionError extends Error {
  constructor(
    readonly jobId: string,
    readonly taskId: string,
    message: string,
  ) {
    super(message);
    this.name = "TaskNeedsAttentionError";
  }
}
