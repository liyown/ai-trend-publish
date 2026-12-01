import { expect, test } from "vitest";
import { MemoryJobStore, MemoryRunStore, RunManager, RuntimeEventHub } from "#runtime";
import {
  createWorkspaceEntity,
  MemoryWorkspaceRepository,
  type Automation,
  type ContentPlan,
} from "#workspace";
import { AutomationApplication } from "./automation-application.ts";
import {
  AutomationScheduler,
  assertValidScheduleTrigger,
  previousFireTime,
  scheduledJobId,
} from "./automation-scheduler.ts";

function seedWorkspace(trigger: Automation["trigger"], enabled = true) {
  const now = new Date("2026-08-04T12:00:30.000Z");
  const automation = createWorkspaceEntity(
    {
      id: "auto-1",
      name: "定时自动化",
      enabled,
      contentPlanId: "plan-1",
      keywords: [],
      trigger,
    } satisfies Omit<Automation, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  const plan = createWorkspaceEntity(
    {
      id: "plan-1",
      name: "方案",
      enabled: true,
      identityId: "identity-1",
      knowledgeBaseIds: [],
      sourceCollectionIds: [],
      plugins: [],
      connections: { chat: "chat-main" },
      publishing: { destinations: [] },
    } satisfies Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  return new MemoryWorkspaceRepository({ automations: [automation], contentPlans: [plan] });
}

function buildScheduler(workspace: MemoryWorkspaceRepository, now: Date) {
  const jobs = new MemoryJobStore();
  const runs = new RunManager(new MemoryRunStore(), jobs, new RuntimeEventHub());
  const automations = new AutomationApplication({
    workspace,
    jobs,
    articles: {} as never,
    publishing: {} as never,
  });
  const started: string[] = [];
  const scheduler = new AutomationScheduler({
    workspace,
    jobs,
    runs,
    automations,
    background: {
      start: (name: string) => {
        started.push(name);
      },
    } as never,
    now: () => now,
  });
  return { scheduler, jobs, started };
}

test("scheduler fires a due schedule automation once and is idempotent across ticks", async () => {
  const now = new Date("2026-08-04T12:00:30.000Z");
  const workspace = seedWorkspace({ type: "schedule", cron: "0 12 * * *", timezone: "UTC" });
  const { scheduler, jobs, started } = buildScheduler(workspace, now);

  await scheduler.tick();
  const jobId = scheduledJobId("auto-1", new Date("2026-08-04T12:00:00.000Z"));
  expect(started).toEqual([`automation:${jobId}`]);
  expect(await jobs.get(jobId)).not.toBeNull();

  // 同一触发时刻再次扫描不会重复创建 Job 或重复启动。
  await scheduler.tick();
  expect(started.length).toBe(1);
});

test("scheduler ignores disabled automations and non-schedule triggers", async () => {
  const now = new Date("2026-08-04T12:00:30.000Z");
  const disabled = buildScheduler(
    seedWorkspace({ type: "schedule", cron: "0 12 * * *", timezone: "UTC" }, false),
    now,
  );
  await disabled.scheduler.tick();
  expect(disabled.started.length).toBe(0);

  const manual = buildScheduler(seedWorkspace({ type: "manual" }), now);
  await manual.scheduler.tick();
  expect(manual.started.length).toBe(0);
});

test("scheduler does not backfill fires older than the catch-up window", async () => {
  // 12:05:30 距离 12:00:00 触发点已超过 120 秒窗口。
  const now = new Date("2026-08-04T12:05:30.000Z");
  const { scheduler, started } = buildScheduler(
    seedWorkspace({ type: "schedule", cron: "0 12 * * *", timezone: "UTC" }),
    now,
  );
  await scheduler.tick();
  expect(started.length).toBe(0);
});

test("cron helpers compute the previous fire time and validate triggers", () => {
  expect(
    previousFireTime("0 12 * * *", "UTC", new Date("2026-08-04T12:00:30.000Z"))?.toISOString(),
  ).toBe("2026-08-04T12:00:00.000Z");
  expect(previousFireTime("not-a-cron", "UTC", new Date())).toBeNull();
  expect(() => assertValidScheduleTrigger("0 12 * * *", "UTC")).not.toThrow();
  expect(() => assertValidScheduleTrigger("bad cron", "UTC")).toThrow(/定时触发器无效/);
});
