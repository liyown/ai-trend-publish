import {
  PublicationScheduleStatus,
  WorkspaceKind,
  type PublicationSchedule,
} from "@trendpublish/contracts";
import { describeUnknown } from "#runtime";
import { Logger } from "#shared/logging";
import { WorkspaceRevisionConflictError } from "#workspace";
import { startPublicationForPackage } from "./actions.ts";
import type { ApplicationRuntime } from "./runtime.ts";

const logger = new Logger("publication-schedules");

export function publicationScheduleRunId(scheduleId: string): string {
  return `run-schedule-${scheduleId}`;
}

export function publicationScheduleJobId(scheduleId: string): string {
  return `publish-schedule-${scheduleId}`;
}

/**
 * Starts publication runs for approved schedules whose time has come. Called by the shared
 * scheduler tick. Each dispatch is claimed with an optimistic-lock CAS (`scheduled -> dispatching`)
 * and uses deterministic run/job IDs, so crashes, retries and concurrent cancels cannot duplicate
 * publishing or overwrite user decisions.
 */
export async function dispatchDuePublicationSchedules(
  runtime: ApplicationRuntime,
  now: Date,
): Promise<number> {
  const schedules = await runtime.workspace.list(WorkspaceKind.PublicationSchedule);
  let dispatched = 0;
  for (const schedule of schedules) {
    if (schedule.status === PublicationScheduleStatus.Dispatching) {
      if (await reconcileDispatching(runtime, schedule, now)) dispatched += 1;
      continue;
    }
    if (schedule.status !== PublicationScheduleStatus.Scheduled) continue;
    const dueAt = Date.parse(schedule.scheduledFor);
    if (!Number.isFinite(dueAt) || dueAt > now.getTime()) continue;
    const latest = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, schedule.id);
    if (!latest || latest.status !== PublicationScheduleStatus.Scheduled) continue;
    let claimed: PublicationSchedule;
    try {
      claimed = await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
        ...latest,
        status: PublicationScheduleStatus.Dispatching,
        revision: latest.revision + 1,
        updatedAt: now.toISOString(),
      });
    } catch (error) {
      if (error instanceof WorkspaceRevisionConflictError) continue;
      throw error;
    }
    let started: Awaited<ReturnType<typeof startPublicationForPackage>>;
    try {
      started = await startPublicationForPackage(
        runtime,
        { packageId: claimed.packageId, destinations: claimed.destinations },
        {
          runId: publicationScheduleRunId(claimed.id),
          jobId: publicationScheduleJobId(claimed.id),
        },
      );
    } catch (error) {
      const message = describeUnknown(error);
      logger.error(`发布排期 ${claimed.id} 触发失败:`, message);
      await markFailed(runtime, claimed.id, message, now);
      continue;
    }
    // A crash/transient error after the job exists is reconciled by the next tick (job ID is
    // deterministic), so only successful state transitions are counted here.
    if (await markDispatched(runtime, claimed.id, started.run.id, started.job.id, now)) {
      dispatched += 1;
    }
  }
  return dispatched;
}

async function reconcileDispatching(
  runtime: ApplicationRuntime,
  schedule: PublicationSchedule,
  now: Date,
): Promise<boolean> {
  const job = await runtime.jobs.get(publicationScheduleJobId(schedule.id));
  const run = job?.runId ? await runtime.runs.store.getRun(job.runId) : null;
  if (job && run) {
    return await markDispatched(runtime, schedule.id, run.id, job.id, now);
  }
  // The job was never created (crash after claim); release the claim so the next tick retries.
  const current = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, schedule.id);
  if (!current || current.status !== PublicationScheduleStatus.Dispatching) return false;
  try {
    await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
      ...current,
      status: PublicationScheduleStatus.Scheduled,
      revision: current.revision + 1,
      updatedAt: now.toISOString(),
    });
  } catch (error) {
    if (!(error instanceof WorkspaceRevisionConflictError)) throw error;
  }
  return false;
}

async function markDispatched(
  runtime: ApplicationRuntime,
  scheduleId: string,
  runId: string,
  jobId: string,
  now: Date,
): Promise<boolean> {
  const current = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, scheduleId);
  if (!current || current.status !== PublicationScheduleStatus.Dispatching) return false;
  try {
    await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
      ...current,
      status: PublicationScheduleStatus.Dispatched,
      dispatchedAt: now.toISOString(),
      runId,
      jobId,
      error: undefined,
      revision: current.revision + 1,
      updatedAt: now.toISOString(),
    });
    return true;
  } catch (error) {
    if (!(error instanceof WorkspaceRevisionConflictError)) throw error;
    return false;
  }
}

async function markFailed(
  runtime: ApplicationRuntime,
  scheduleId: string,
  message: string,
  now: Date,
): Promise<void> {
  const current = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, scheduleId);
  if (!current || current.status !== PublicationScheduleStatus.Dispatching) return;
  try {
    await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
      ...current,
      status: PublicationScheduleStatus.Failed,
      error: message,
      revision: current.revision + 1,
      updatedAt: now.toISOString(),
    });
  } catch (error) {
    if (!(error instanceof WorkspaceRevisionConflictError)) {
      logger.error(
        `发布排期 ${scheduleId} 失败状态写入失败:`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}
