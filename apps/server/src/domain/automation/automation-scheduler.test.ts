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
  hotspotJobId,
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
      sourceIds: [],
      sourceTags: [],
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

test("scheduler probes hotspot automations once per interval bucket and fires only on qualifying hotspots", async () => {
  const now = new Date("2026-08-04T12:10:00.000Z");
  const workspace = seedWorkspace({
    type: "hotspot",
    query: "Claude, OpenAI",
    intervalMinutes: 30,
  });
  const jobs = new MemoryJobStore();
  const runs = new RunManager(new MemoryRunStore(), jobs, new RuntimeEventHub());
  const automations = new AutomationApplication({
    workspace,
    jobs,
    articles: {} as never,
    publishing: {} as never,
  });
  const started: string[] = [];
  let probeCalls = 0;
  let shouldTrigger = false;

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
    hotspotProbe: async () => {
      probeCalls += 1;
      return shouldTrigger
        ? { triggered: true, topic: "Claude 5 Breaking Launch", reason: "多源共振" }
        : { triggered: false };
    },
    now: () => now,
  });

  // First tick in 12:00-12:30 bucket: no hotspot -> probed once, no job started.
  await scheduler.tick();
  expect(probeCalls).toBe(1);
  expect(started).toHaveLength(0);

  // Second tick in same 30-min bucket: skipped without re-probing.
  await scheduler.tick();
  expect(probeCalls).toBe(1);

  // Move to next 30-min bucket (12:30) with hotspot active -> fires once with deterministic jobId.
  shouldTrigger = true;
  const nextBucketTime = new Date("2026-08-04T12:31:00.000Z");
  const nextScheduler = new AutomationScheduler({
    workspace,
    jobs,
    runs,
    automations,
    background: {
      start: (name: string) => {
        started.push(name);
      },
    } as never,
    hotspotProbe: async () => {
      probeCalls += 1;
      return { triggered: true, topic: "Claude 5 Breaking Launch", reason: "多源共振" };
    },
    now: () => nextBucketTime,
  });
  await nextScheduler.tick();
  const expectedJobId = hotspotJobId("auto-1", new Date("2026-08-04T12:30:00.000Z"));
  expect(started).toEqual([`automation:${expectedJobId}`]);
  const createdJob = await jobs.get(expectedJobId);
  expect(createdJob).not.toBeNull();
  const jobInput = createdJob?.input as { requestedTopic?: string } | undefined;
  expect(jobInput?.requestedTopic).toBe("Claude 5 Breaking Launch");
});

test("slow hotspot probes do not block due schedule triggers and are bounded by per-automation timeout", async () => {
  const now = new Date("2026-08-04T12:00:30.000Z");
  const plan = createWorkspaceEntity(
    {
      id: "plan-1",
      name: "方案",
      enabled: true,
      identityId: "identity-1",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      plugins: [],
      connections: { chat: "chat-main" },
      publishing: { destinations: [] },
    } satisfies Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  const hotspotAutomation = createWorkspaceEntity(
    {
      id: "auto-hotspot",
      name: "热点自动化",
      enabled: true,
      contentPlanId: "plan-1",
      keywords: [],
      trigger: { type: "hotspot", query: "Claude", intervalMinutes: 30 },
    } satisfies Omit<Automation, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  const scheduleAutomation = createWorkspaceEntity(
    {
      id: "auto-schedule",
      name: "定时自动化",
      enabled: true,
      contentPlanId: "plan-1",
      keywords: [],
      trigger: { type: "schedule", cron: "0 12 * * *", timezone: "UTC" },
    } satisfies Omit<Automation, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  // Put the hotspot automation first: previously a hanging probe blocked the schedule trigger.
  const workspace = new MemoryWorkspaceRepository({
    automations: [hotspotAutomation, scheduleAutomation],
    contentPlans: [plan],
  });
  const jobs = new MemoryJobStore();
  const runs = new RunManager(new MemoryRunStore(), jobs, new RuntimeEventHub());
  const automations = new AutomationApplication({
    workspace,
    jobs,
    articles: {} as never,
    publishing: {} as never,
  });
  const started: string[] = [];
  let probeStarted = false;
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
    hotspotProbe: () => {
      probeStarted = true;
      return new Promise(() => {});
    },
    hotspotProbeTimeoutMs: 25,
    now: () => now,
  });

  const startedAt = Date.now();
  await scheduler.tick();
  expect(probeStarted).toBe(true);
  const expectedJobId = scheduledJobId("auto-schedule", new Date("2026-08-04T12:00:00.000Z"));
  expect(started).toContain(`automation:${expectedJobId}`);
  expect(await jobs.get(expectedJobId)).not.toBeNull();
  expect(Date.now() - startedAt).toBeLessThan(1_000);
});

test("multiple hotspot automations are probed concurrently", async () => {
  const now = new Date("2026-08-04T12:10:00.000Z");
  const plan = createWorkspaceEntity(
    {
      id: "plan-1",
      name: "方案",
      enabled: true,
      identityId: "identity-1",
      knowledgeBaseIds: [],
      sourceIds: [],
      sourceTags: [],
      plugins: [],
      connections: { chat: "chat-main" },
      publishing: { destinations: [] },
    } satisfies Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  const automationA = createWorkspaceEntity(
    {
      id: "auto-a",
      name: "热点 A",
      enabled: true,
      contentPlanId: "plan-1",
      keywords: [],
      trigger: { type: "hotspot", query: "Claude", intervalMinutes: 30 },
    } satisfies Omit<Automation, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  const automationB = createWorkspaceEntity(
    {
      id: "auto-b",
      name: "热点 B",
      enabled: true,
      contentPlanId: "plan-1",
      keywords: [],
      trigger: { type: "hotspot", query: "OpenAI", intervalMinutes: 30 },
    } satisfies Omit<Automation, "revision" | "createdAt" | "updatedAt">,
    now,
  );
  const workspace = new MemoryWorkspaceRepository({
    automations: [automationA, automationB],
    contentPlans: [plan],
  });
  const jobs = new MemoryJobStore();
  const runs = new RunManager(new MemoryRunStore(), jobs, new RuntimeEventHub());
  const automations = new AutomationApplication({
    workspace,
    jobs,
    articles: {} as never,
    publishing: {} as never,
  });
  const startedProbes: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const scheduler = new AutomationScheduler({
    workspace,
    jobs,
    runs,
    automations,
    background: { start: () => {} } as never,
    hotspotProbe: async (automation) => {
      startedProbes.push(automation.id);
      await gate;
      return { triggered: false };
    },
    hotspotProbeTimeoutMs: 1_000,
    now: () => now,
  });
  const tickPromise = scheduler.tick();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(startedProbes.sort()).toEqual(["auto-a", "auto-b"]);
  release();
  await tickPromise;
});
