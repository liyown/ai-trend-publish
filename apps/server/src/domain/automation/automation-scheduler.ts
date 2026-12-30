import { Cron } from "croner";
import { RunKind, RunTriggerKind, WorkspaceKind } from "@trendpublish/contracts";
import {
  finishJob,
  JobStatus,
  type BackgroundTasks,
  type JobRecord,
  type JobStore,
  type RunManager,
} from "#runtime";
import { Logger } from "#shared/logging";
import type { Automation, ContentPlan, WorkspaceRepository } from "#workspace";
import type { AutomationApplication } from "./automation-application.ts";
import { createPublicationSessions } from "./publication-sessions.ts";

const logger = new Logger("automation-scheduler");

export interface HotspotProbeResult {
  triggered: boolean;
  topic?: string;
  reason?: string;
}

export interface AutomationSchedulerOptions {
  workspace: WorkspaceRepository;
  jobs: JobStore;
  runs: RunManager;
  automations: AutomationApplication;
  background: BackgroundTasks;
  hotspotProbe?: (
    automation: Automation,
    plan: ContentPlan,
    now: Date,
  ) => Promise<HotspotProbeResult>;
  /** Dispatches approved publication schedules whose scheduledFor is due. */
  onPublicationSchedulesDue?: (now: Date) => Promise<void>;
  onHourlyMaintenance?: (now: Date) => Promise<void>;
  now?: () => Date;
  /** 扫描间隔；默认 30 秒。 */
  intervalMs?: number;
  /** 允许补触发的最近窗口；超过该窗口的错过触发不再回填，避免重启后批量补发。 */
  catchUpWindowMs?: number;
  /** 单个热点探测的超时时间；默认 60 秒，避免慢探测拖住整轮调度。 */
  hotspotProbeTimeoutMs?: number;
}

/**
 * 单进程定时触发器：周期性扫描启用的 schedule 自动化，按 cron+时区计算最近一次应触发时刻，
 * 以确定性 Job ID（automationId+触发时刻）保证跨 tick/重启的触发幂等，不会重复发布。
 */
export class AutomationScheduler {
  private readonly now: () => Date;
  private readonly intervalMs: number;
  private readonly catchUpWindowMs: number;
  private readonly hotspotProbeTimeoutMs: number;
  private timer?: ReturnType<typeof setInterval>;
  private ticking = false;
  private readonly probedHotspotBuckets = new Map<string, number>();
  private lastMaintenanceAtMs = 0;

  constructor(private readonly options: AutomationSchedulerOptions) {
    this.now = options.now ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? 30_000;
    this.catchUpWindowMs = options.catchUpWindowMs ?? 120_000;
    this.hotspotProbeTimeoutMs = options.hotspotProbeTimeoutMs ?? 60_000;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick().catch((error) => {
        logger.error("定时调度扫描失败:", error instanceof Error ? error.message : String(error));
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = this.now();
      const automations = await this.options.workspace.list(WorkspaceKind.Automation);
      const activeIds = new Set(automations.map((a) => a.id));
      for (const id of this.probedHotspotBuckets.keys()) {
        if (!activeIds.has(id)) this.probedHotspotBuckets.delete(id);
      }
      if (
        this.options.onHourlyMaintenance &&
        now.getTime() - this.lastMaintenanceAtMs >= 60 * 60_000
      ) {
        this.lastMaintenanceAtMs = now.getTime();
        void this.options.onHourlyMaintenance(now).catch((error) => {
          logger.error("定时维护任务失败:", error instanceof Error ? error.message : String(error));
        });
      }
      const scheduled: Automation[] = [];
      const hotspots: Automation[] = [];
      for (const automation of automations) {
        if (!automation.enabled) continue;
        if (automation.trigger.type === "schedule") scheduled.push(automation);
        else if (automation.trigger.type === "hotspot" && this.options.hotspotProbe) {
          hotspots.push(automation);
        }
      }
      // Evaluate and fire schedule triggers first so slow hotspot probes can never let a due
      // schedule run miss its catch-up window.
      await Promise.allSettled(
        scheduled.map((automation) => this.handleScheduleAutomation(automation, now)),
      );
      if (hotspots.length > 0) {
        // Probes run concurrently with an independent timeout per automation; one slow probe
        // must not block the rest of the tick.
        await Promise.allSettled(
          hotspots.map((automation) => this.handleHotspotAutomation(automation, now)),
        );
      }
      if (this.options.onPublicationSchedulesDue) {
        try {
          await this.options.onPublicationSchedulesDue(now);
        } catch (error) {
          logger.error("发布排期调度失败:", error instanceof Error ? error.message : String(error));
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private async handleScheduleAutomation(automation: Automation, now: Date): Promise<void> {
    if (automation.trigger.type !== "schedule") return;
    const fireAt = previousFireTime(automation.trigger.cron, automation.trigger.timezone, now);
    if (!fireAt) return;
    if (now.getTime() - fireAt.getTime() > this.catchUpWindowMs) return;
    const jobId = scheduledJobId(automation.id, fireAt);
    if (await this.options.jobs.get(jobId)) return;
    try {
      await this.fire(automation.id, automation.contentPlanId, jobId);
    } catch (error) {
      logger.error(
        `定时触发失败 (${automation.name}):`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async handleHotspotAutomation(automation: Automation, now: Date): Promise<void> {
    const probeFn = this.options.hotspotProbe;
    if (automation.trigger.type !== "hotspot" || !probeFn) return;
    const intervalMs = Math.max(5, automation.trigger.intervalMinutes) * 60_000;
    const bucketMs = Math.floor(now.getTime() / intervalMs) * intervalMs;
    if (this.probedHotspotBuckets.get(automation.id) === bucketMs) return;
    const jobId = hotspotJobId(automation.id, new Date(bucketMs));
    if (await this.options.jobs.get(jobId)) {
      this.probedHotspotBuckets.set(automation.id, bucketMs);
      return;
    }
    const plan = await this.options.workspace.get(
      WorkspaceKind.ContentPlan,
      automation.contentPlanId,
    );
    if (!plan || !plan.enabled) return;
    this.probedHotspotBuckets.set(automation.id, bucketMs);
    try {
      const probe = await this.runHotspotProbe(probeFn, automation, plan, now);
      if (!probe.triggered) return;
      await this.fire(automation.id, automation.contentPlanId, jobId, probe.topic);
    } catch (error) {
      logger.error(
        `热点探测失败 (${automation.name}):`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async runHotspotProbe(
    probeFn: NonNullable<AutomationSchedulerOptions["hotspotProbe"]>,
    automation: Automation,
    plan: ContentPlan,
    now: Date,
  ): Promise<HotspotProbeResult> {
    const timeoutMs = this.hotspotProbeTimeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return await probeFn(automation, plan, now);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`热点探测超时（${Math.round(timeoutMs / 1000)} 秒）`)),
        timeoutMs,
      );
      timer.unref?.();
    });
    const probe = probeFn(automation, plan, now);
    // Keep an attached rejection handler so a late failure after timeout is not unhandled.
    probe.catch(() => undefined);
    try {
      return await Promise.race([probe, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async fire(
    automationId: string,
    contentPlanId: string,
    jobId: string,
    requestedTopic?: string,
  ): Promise<void> {
    const plan = await this.options.workspace.get(WorkspaceKind.ContentPlan, contentPlanId);
    if (!plan || !plan.enabled) return;
    const runId = `run-${crypto.randomUUID()}`;
    let job: JobRecord;
    try {
      // 先以确定性 jobId 抢占执行权，冲突时直接跳过，避免留下孤儿 Run/Session。
      job = await this.options.automations.createRunJob(
        {
          automationId,
          destinations: plan.publishing.destinations,
          ...(requestedTopic ? { requestedTopic } : {}),
        },
        { runId, jobId },
      );
    } catch {
      return;
    }
    try {
      const run = await this.options.runs.createRun({
        id: runId,
        kind: RunKind.Content,
        trigger: { kind: RunTriggerKind.Automation, automationId },
        planId: plan.id,
        planRevision: plan.revision,
        planName: plan.name,
      });
      await this.options.runs.createMainSession(run.id);
      await createPublicationSessions(
        this.options.runs,
        this.options.workspace,
        run.id,
        plan.publishing.destinations,
      );
    } catch (error) {
      // Do not leave a queued deterministic job that every future tick skips forever.
      await this.options.jobs.update(
        finishJob(
          job,
          JobStatus.Failed,
          {
            error: `创建自动化运行失败：${error instanceof Error ? error.message : String(error)}`,
          },
          this.now(),
        ),
      );
      throw error;
    }
    this.options.background.start(`automation:${jobId}`, () =>
      this.options.automations.resume(jobId),
    );
  }
}

export function scheduledJobId(automationId: string, fireAt: Date): string {
  return `scheduled:${automationId}:${fireAt.toISOString()}`;
}

export function hotspotJobId(automationId: string, bucketStart: Date): string {
  return `hotspot:${automationId}:${bucketStart.toISOString()}`;
}

/** 计算不晚于 now 的最近一次 cron 触发时刻；cron 或时区无效时返回 null。 */
export function previousFireTime(cron: string, timezone: string, now: Date): Date | null {
  try {
    const schedule = new Cron(cron, { timezone, paused: true });
    return schedule.previousRuns(1, now)[0] ?? null;
  } catch {
    return null;
  }
}

/** 计算不早于 now 的下一次 cron 触发时刻；cron 或时区无效时返回 null。 */
export function nextFireTime(cron: string, timezone: string, now: Date): Date | null {
  try {
    const schedule = new Cron(cron, { timezone, paused: true });
    return schedule.nextRun(now) ?? null;
  } catch {
    return null;
  }
}

/** 保存自动化时校验 schedule 触发器的 cron 与时区可解析。 */
export function assertValidScheduleTrigger(cron: string, timezone: string): void {
  try {
    new Cron(cron, { timezone, paused: true });
  } catch (error) {
    throw new Error(
      `定时触发器无效：${error instanceof Error ? error.message : "cron 或时区无法解析"}`,
    );
  }
}
