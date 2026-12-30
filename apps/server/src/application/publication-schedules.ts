import { PublicationScheduleStatus, WorkspaceKind } from "@trendpublish/contracts";
import { describeUnknown } from "#runtime";
import { Logger } from "#shared/logging";
import { startPublicationForPackage } from "./actions.ts";
import type { ApplicationRuntime } from "./runtime.ts";

const logger = new Logger("publication-schedules");

/**
 * Starts publication runs for approved schedules whose time has come. Called by the shared
 * scheduler tick; safe to call repeatedly because dispatched/rejected/cancelled schedules are
 * skipped and PublicationRunner's receipt ledger prevents duplicate destinations.
 */
export async function dispatchDuePublicationSchedules(
  runtime: ApplicationRuntime,
  now: Date,
): Promise<number> {
  const schedules = await runtime.workspace.list(WorkspaceKind.PublicationSchedule);
  let dispatched = 0;
  for (const schedule of schedules) {
    if (schedule.status !== PublicationScheduleStatus.Scheduled) continue;
    const dueAt = Date.parse(schedule.scheduledFor);
    if (!Number.isFinite(dueAt) || dueAt > now.getTime()) continue;
    const latest = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, schedule.id);
    if (!latest || latest.status !== PublicationScheduleStatus.Scheduled) continue;
    try {
      const { job, run } = await startPublicationForPackage(runtime, {
        packageId: latest.packageId,
        destinations: latest.destinations,
      });
      const current =
        (await runtime.workspace.get(WorkspaceKind.PublicationSchedule, latest.id)) ?? latest;
      await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
        ...current,
        status: PublicationScheduleStatus.Dispatched,
        dispatchedAt: now.toISOString(),
        runId: run.id,
        jobId: job.id,
        error: undefined,
        revision: current.revision + 1,
        updatedAt: now.toISOString(),
      });
      dispatched += 1;
    } catch (error) {
      const message = describeUnknown(error);
      logger.error(`发布排期 ${latest.id} 触发失败:`, message);
      try {
        const current =
          (await runtime.workspace.get(WorkspaceKind.PublicationSchedule, latest.id)) ?? latest;
        await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
          ...current,
          status: PublicationScheduleStatus.Failed,
          error: message,
          revision: current.revision + 1,
          updatedAt: now.toISOString(),
        });
      } catch (saveError) {
        logger.error(
          `发布排期 ${latest.id} 失败状态写入失败:`,
          saveError instanceof Error ? saveError.message : String(saveError),
        );
      }
    }
  }
  return dispatched;
}
