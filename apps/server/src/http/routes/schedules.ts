import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  cancelPublicationScheduleSchema,
  decidePublicationScheduleSchema,
  objectIdParam,
  PublicationScheduleStatus,
  savePublicationScheduleSchema,
  updatePublicationScheduleSchema,
  WorkspaceKind,
  type PublicationDestinationSelection,
  type PublicationSchedule,
} from "@trendpublish/contracts";
import { nextFireTime } from "#automation";
import { createWorkspaceEntity } from "#workspace";
import { type AppVariables, factory } from "../deps.ts";
import { HttpError, jsonValidator } from "../middleware/errors.ts";
import { paginate, parsePage } from "./helpers.ts";

const listSchedules = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const { page, pageSize } = parsePage(c.req.queries());
  const status = c.req.query("status")?.trim();
  const from = parseOptionalTimestamp(c.req.query("from"));
  const to = parseOptionalTimestamp(c.req.query("to"));
  const all = (await runtime.workspace.list(WorkspaceKind.PublicationSchedule))
    .filter((schedule) => !status || schedule.status === status)
    .filter((schedule) => {
      const time = Date.parse(schedule.scheduledFor);
      return (!from || time >= from) && (!to || time <= to);
    })
    .sort((left, right) => left.scheduledFor.localeCompare(right.scheduledFor));
  return c.json(paginate(all, page, pageSize));
});

const createSchedule = factory.createHandlers(
  zValidator("json", savePublicationScheduleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const body = c.req.valid("json");
    const packageRecord = await runtime.workspace.get(WorkspaceKind.ContentPackage, body.packageId);
    if (!packageRecord) throw new HttpError("内容包不存在", 404);
    const scheduledFor = normalizeFutureTimestamp(body.scheduledFor, "scheduledFor");
    await validateDestinations(runtime, body.destinations);
    const title = packageRecord.contentPackage.document.title;
    const schedule = createWorkspaceEntity({
      id: `schedule-${crypto.randomUUID()}`,
      name: body.name ?? `${title.slice(0, 90)} 预约发布`,
      packageId: packageRecord.id,
      packageTitle: title,
      destinations: structuredClone(body.destinations),
      scheduledFor,
      status: body.requireApproval
        ? PublicationScheduleStatus.PendingApproval
        : PublicationScheduleStatus.Scheduled,
      requireApproval: body.requireApproval,
      ...(body.note ? { note: body.note } : {}),
    }) as PublicationSchedule;
    await runtime.workspace.save(WorkspaceKind.PublicationSchedule, schedule);
    return c.json({ schedule }, 201);
  },
);

const updateSchedule = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", updatePublicationScheduleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const body = c.req.valid("json");
    const revision = requireRevision(body.revision);
    const current = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, id);
    if (!current) throw new HttpError("发布排期不存在", 404);
    assertRevision(current, revision);
    if (
      current.status !== PublicationScheduleStatus.PendingApproval &&
      current.status !== PublicationScheduleStatus.Scheduled
    ) {
      throw new HttpError("只有待审批或待发布的排期可以修改", 409);
    }
    if (body.destinations) await validateDestinations(runtime, body.destinations);
    const scheduledFor = body.scheduledFor
      ? normalizeFutureTimestamp(body.scheduledFor, "scheduledFor")
      : current.scheduledFor;
    if (
      current.status === PublicationScheduleStatus.PendingApproval &&
      body.requireApproval === false
    ) {
      throw new HttpError("待审批排期不能直接关闭审批，请驳回后重新创建", 409);
    }
    const requireApproval = body.requireApproval ?? current.requireApproval;
    const destinationsChanged =
      body.destinations !== undefined &&
      JSON.stringify(body.destinations) !== JSON.stringify(current.destinations);
    const timeChanged = scheduledFor !== current.scheduledFor;
    let status = current.status;
    let decision = current.decision;
    if (requireApproval && current.status === PublicationScheduleStatus.Scheduled) {
      // Editing an approved schedule's destinations/time (or enabling approval) requires a fresh
      // approval so sensitive fields can never bypass the previously approved snapshot.
      if (destinationsChanged || timeChanged || !current.requireApproval) {
        status = PublicationScheduleStatus.PendingApproval;
        decision = undefined;
      }
    }
    const { revision: _revision, note, ...patch } = body;
    const saved = await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      reviseSchedule(current, {
        ...patch,
        scheduledFor,
        requireApproval,
        status,
        decision,
        ...(body.note !== undefined ? { note } : {}),
      }),
    );
    return c.json({ schedule: saved });
  },
);

const approveSchedule = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", decidePublicationScheduleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const body = c.req.valid("json");
    const current = await loadSchedule(runtime, id);
    assertRevision(current, requireRevision(body.revision));
    if (current.status !== PublicationScheduleStatus.PendingApproval) {
      throw new HttpError("只有待审批的发布排期才能通过", 409);
    }
    if (Date.parse(current.scheduledFor) <= Date.now()) {
      throw new HttpError("排期时间已过，请先修改排期时间后再审批", 409);
    }
    await validateDestinations(runtime, current.destinations);
    const saved = await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      reviseSchedule(current, {
        status: PublicationScheduleStatus.Scheduled,
        decision: {
          outcome: "approved",
          decidedAt: new Date().toISOString(),
          ...(body.comment ? { comment: body.comment } : {}),
        },
      }),
    );
    return c.json({ schedule: saved });
  },
);

const rejectSchedule = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", decidePublicationScheduleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const body = c.req.valid("json");
    const current = await loadSchedule(runtime, id);
    assertRevision(current, requireRevision(body.revision));
    if (current.status !== PublicationScheduleStatus.PendingApproval) {
      throw new HttpError("只有待审批的发布排期才能驳回", 409);
    }
    const saved = await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      reviseSchedule(current, {
        status: PublicationScheduleStatus.Rejected,
        decision: {
          outcome: "rejected",
          decidedAt: new Date().toISOString(),
          ...(body.comment ? { comment: body.comment } : {}),
        },
      }),
    );
    return c.json({ schedule: saved });
  },
);

const cancelSchedule = factory.createHandlers(
  zValidator("param", objectIdParam, jsonValidator),
  zValidator("json", cancelPublicationScheduleSchema, jsonValidator),
  async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const id = c.req.valid("param").id;
    const body = c.req.valid("json");
    const current = await loadSchedule(runtime, id);
    assertRevision(current, requireRevision(body.revision));
    if (
      current.status !== PublicationScheduleStatus.PendingApproval &&
      current.status !== PublicationScheduleStatus.Scheduled &&
      current.status !== PublicationScheduleStatus.Failed
    ) {
      throw new HttpError("该发布排期已触发或已结束，不能取消", 409);
    }
    const saved = await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      reviseSchedule(current, { status: PublicationScheduleStatus.Cancelled }),
    );
    return c.json({ schedule: saved });
  },
);

const calendar = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const now = new Date();
  const from = parseOptionalTimestamp(c.req.query("from")) ?? now.getTime() - 7 * 86_400_000;
  const to = parseOptionalTimestamp(c.req.query("to")) ?? now.getTime() + 60 * 86_400_000;
  if (to < from) throw new HttpError("日历时间范围无效：to 必须晚于 from", 400);
  const nextFrom = new Date(Math.max(now.getTime(), from) - 1);
  const [schedules, automations, runs] = await Promise.all([
    runtime.workspace.list(WorkspaceKind.PublicationSchedule),
    runtime.workspace.list(WorkspaceKind.Automation),
    listRunsInRange(runtime, from, to),
  ]);
  return c.json({
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    schedules: schedules
      .filter((schedule) => inRange(schedule.scheduledFor, from, to))
      .sort((left, right) => left.scheduledFor.localeCompare(right.scheduledFor)),
    runs: runs.sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
    automations: automations
      .filter((automation) => automation.enabled && automation.trigger.type === "schedule")
      .map((automation) => {
        const trigger = automation.trigger;
        if (trigger.type !== "schedule") return null;
        const nextRunAt = nextFireTime(trigger.cron, trigger.timezone, nextFrom);
        return nextRunAt && nextRunAt.getTime() <= to
          ? {
              id: automation.id,
              name: automation.name,
              contentPlanId: automation.contentPlanId,
              cron: trigger.cron,
              timezone: trigger.timezone,
              nextRunAt: nextRunAt.toISOString(),
            }
          : null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null),
  });
});

export const scheduleRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/publication-schedules", ...listSchedules)
  .post("/api/publication-schedules", ...createSchedule)
  .patch("/api/publication-schedules/:id", ...updateSchedule)
  .post("/api/publication-schedules/:id/approve", ...approveSchedule)
  .post("/api/publication-schedules/:id/reject", ...rejectSchedule)
  .post("/api/publication-schedules/:id/cancel", ...cancelSchedule)
  .get("/api/calendar", ...calendar);

type Runtime = Awaited<ReturnType<AppVariables["deps"]["getRuntime"]>>;

async function loadSchedule(runtime: Runtime, id: string): Promise<PublicationSchedule> {
  const schedule = await runtime.workspace.get(WorkspaceKind.PublicationSchedule, id);
  if (!schedule) throw new HttpError("发布排期不存在", 404);
  return schedule;
}

function reviseSchedule(
  current: PublicationSchedule,
  patch: Partial<Omit<PublicationSchedule, "id" | "revision" | "createdAt" | "updatedAt">>,
): PublicationSchedule {
  return {
    ...structuredClone(current),
    ...structuredClone(patch),
    id: current.id,
    revision: current.revision + 1,
    createdAt: current.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

function requireRevision(revision: number | undefined): number {
  if (revision === undefined) {
    throw new HttpError("更新必须携带当前 revision 以启用乐观锁", 428);
  }
  return revision;
}

function assertRevision(schedule: PublicationSchedule, revision: number): void {
  if (schedule.revision !== revision) {
    throw new HttpError("发布排期已被其他操作更新，请刷新后重试", 409);
  }
}

async function listRunsInRange(
  runtime: Runtime,
  from: number,
  to: number,
): Promise<Awaited<ReturnType<Runtime["runs"]["store"]["listRuns"]>>> {
  const pageSize = 500;
  const maxScanned = 10_000;
  const matches: Awaited<ReturnType<Runtime["runs"]["store"]["listRuns"]>> = [];
  for (let offset = 0; offset < maxScanned; offset += pageSize) {
    const page = await runtime.runs.store.listRuns({}, pageSize, offset);
    for (const run of page) {
      const createdAt = Date.parse(run.createdAt);
      if (inRange(run.createdAt, from, to)) matches.push(run);
      if (Number.isFinite(createdAt) && createdAt < from) return matches;
    }
    if (page.length < pageSize) break;
  }
  return matches;
}

async function validateDestinations(
  runtime: Runtime,
  destinations: PublicationDestinationSelection[],
): Promise<void> {
  const accounts = await Promise.all(
    destinations.map((destination) =>
      runtime.workspace.get(WorkspaceKind.ChannelAccount, destination.accountId),
    ),
  );
  for (const [index, destination] of destinations.entries()) {
    const account = accounts[index];
    if (!account) {
      throw new HttpError(`发布目的地引用的账号不存在：${destination.accountId}`, 400);
    }
    try {
      runtime.channels.getProfile(account.channel, destination.publicationType);
    } catch {
      throw new HttpError(
        `账号 ${account.name} 不支持发布类型 ${destination.publicationType}`,
        400,
      );
    }
  }
}

function normalizeFutureTimestamp(value: string, field: string): string {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new HttpError(`${field} 不是有效时间`, 400);
  if (timestamp <= Date.now()) throw new HttpError(`${field} 必须是未来时间`, 400);
  return new Date(timestamp).toISOString();
}

function parseOptionalTimestamp(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new HttpError("时间参数格式无效", 400);
  return timestamp;
}

function inRange(value: string, from: number, to: number): boolean {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp >= from && timestamp <= to;
}
