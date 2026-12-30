import type { JsonValue, RunActivity, RunRecord, RunSession } from "@trendpublish/contracts";
import type { ApplicationRuntime } from "../application/runtime.ts";
import { SERVER_VERSION } from "../shared/utils/server-version.ts";
import { redactSensitiveText } from "#shared/utilities";

export const RUN_DIAGNOSTICS_SCHEMA_VERSION = "trendpublish.run-diagnostics.v1";

export interface RunDiagnosticsJob {
  id: string;
  type: string;
  status: string;
  runId?: string;
  sessionId?: string;
  parentJobId?: string;
  error?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  updatedAt: string;
}

export interface RunDiagnosticsTask {
  jobId: string;
  taskId: string;
  version: string;
  effect: string;
  status: string;
  attempt: number;
  error?: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface RunDiagnosticsConnection {
  id: string;
  connectorId: string;
  connectorVersion: number;
  name: string;
  enabled: boolean;
  revision: number;
  credentialState: Record<string, boolean>;
  settings: JsonValue;
}

export interface RunDiagnosticsBundle {
  schemaVersion: typeof RUN_DIAGNOSTICS_SCHEMA_VERSION;
  exportedAt: string;
  server: {
    version: string;
    nodeVersion: string;
    platform: string;
    arch: string;
    mode: string;
  };
  run: RunRecord;
  sessions: RunSession[];
  activities: RunActivity[];
  jobs: RunDiagnosticsJob[];
  tasks: RunDiagnosticsTask[];
  connections: RunDiagnosticsConnection[];
  notes: string[];
}

export interface BuildRunDiagnosticsOptions {
  mode?: string;
  now?: Date;
}

/**
 * Assembles one redacted, self-contained support bundle for a single run: environment, run state,
 * sessions, durable activities (including per-tool errors), job/task failures and connection
 * metadata (never credentials). Every string is redacted before it leaves the server.
 */
export async function buildRunDiagnostics(
  runtime: ApplicationRuntime,
  runId: string,
  options: BuildRunDiagnosticsOptions = {},
): Promise<RunDiagnosticsBundle | null> {
  const detail = await runtime.runs.getDetail(runId);
  if (!detail) return null;

  const [activities, allJobs, connections] = await Promise.all([
    runtime.runs.store.listActivities(runId),
    runtime.jobs.list(undefined, 50_000),
    runtime.connectionManager.list(),
  ]);
  const runJobs = allJobs.filter((job) => job.runId === runId);
  const tasks = (await Promise.all(runJobs.map((job) => runtime.tasks.list(job.id)))).flat();

  const bundle: RunDiagnosticsBundle = {
    schemaVersion: RUN_DIAGNOSTICS_SCHEMA_VERSION,
    exportedAt: (options.now ?? new Date()).toISOString(),
    server: {
      version: SERVER_VERSION,
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      mode: options.mode ?? "local",
    },
    run: detail.run,
    sessions: detail.sessions,
    activities,
    jobs: runJobs.map((job) => ({
      id: job.id,
      type: job.type,
      status: job.status,
      ...(job.runId ? { runId: job.runId } : {}),
      ...(job.sessionId ? { sessionId: job.sessionId } : {}),
      ...(job.parentJobId ? { parentJobId: job.parentJobId } : {}),
      ...(job.error ? { error: job.error } : {}),
      createdAt: job.createdAt,
      ...(job.startedAt ? { startedAt: job.startedAt } : {}),
      ...(job.finishedAt ? { finishedAt: job.finishedAt } : {}),
      updatedAt: job.updatedAt,
    })),
    tasks: tasks.map((task) => ({
      jobId: task.jobId,
      taskId: task.taskId,
      version: task.version,
      effect: task.effect,
      status: task.status,
      attempt: task.attempt,
      ...(task.error ? { error: task.error } : {}),
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
      ...(task.finishedAt ? { finishedAt: task.finishedAt } : {}),
    })),
    connections: connections.map((connection) => ({
      id: connection.id,
      connectorId: connection.connectorId,
      connectorVersion: connection.connectorVersion,
      name: connection.name,
      enabled: connection.enabled,
      revision: connection.revision,
      credentialState: connection.credentialState,
      settings: connection.settings,
    })),
    notes: [
      "诊断包已自动脱敏：凭证、令牌、密码等敏感字段已替换为 [REDACTED]，不包含连接凭证。",
      "包含运行/会话状态、活动流（含输入输出摘要）、任务错误和连接元数据；不包含素材正文、任务完整输入输出与模型流式原文。",
    ],
  };
  return redactValue(bundle) as RunDiagnosticsBundle;
}

const EXTRA_REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/\bsk-[A-Za-z0-9_-]{12,}\b/g, "sk-[REDACTED]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED]"],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "[REDACTED]"],
];

function redactText(value: string): string {
  return EXTRA_REDACTION_PATTERNS.reduce(
    (current, [pattern, replacement]) => current.replace(pattern, replacement),
    redactSensitiveText(value),
  );
}

function redactValue(value: unknown): unknown {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, entry]) => [
        key,
        isSensitiveKey(key) && !isCredentialState(entry) ? "[REDACTED]" : redactValue(entry),
      ]),
    );
  }
  return value;
}

const SAFE_DIAGNOSTIC_KEYS = new Set([
  "credentialstate",
  "tokens",
  "tokenusage",
  "tokenusagecounts",
  "inputtokens",
  "outputtokens",
  "totaltokens",
  "prompttokens",
  "completiontokens",
  "cachedtokens",
  "reasoningtokens",
  "tokencount",
  "contextwindowtokens",
  "maxtokens",
]);

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (SAFE_DIAGNOSTIC_KEYS.has(normalized)) return false;
  return /(secret|token|password|passwd|apikey|authorization|cookie|credential|privatekey|accesskey)/.test(
    normalized,
  );
}

function isCredentialState(value: unknown): boolean {
  if (typeof value === "boolean") return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every(
    (entry) => typeof entry === "boolean",
  );
}
