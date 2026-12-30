import { expect, test } from "vitest";
import { ChannelId, PublicationScheduleStatus, WorkspaceKind } from "@trendpublish/contracts";
import { createWorkspaceEntity } from "#workspace";
import { MemoryObjectStorage } from "#storage";
import { createLocalApplicationRuntime } from "../application/runtime.ts";
import { createHttpApp } from "./app.ts";
import { auth, buildTestDeps } from "./app-test-support.ts";

function futureIso(offsetMs = 3_600_000): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

async function seedPublishingFixtures(deps: ReturnType<typeof buildTestDeps>) {
  const runtime = await deps.getRuntime();
  await runtime.workspace.save(
    WorkspaceKind.ChannelAccount,
    createWorkspaceEntity({
      id: "account-schedule",
      name: "公众号",
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectionId: "weixin-schedule",
      settings: {},
    }),
  );
  await runtime.workspace.save(
    WorkspaceKind.ContentPackage,
    createWorkspaceEntity({
      id: "package-schedule",
      jobId: "job-package-schedule",
      planId: "plan-schedule",
      contentPackage: {
        schemaVersion: "content-package.v5",
        document: { title: "湿厕纸包装指南", digest: "摘要" },
      } as never,
    }) as never,
  );
  return runtime;
}

test("publication schedules support create, reschedule, approve and reject flows", async () => {
  const deps = buildTestDeps();
  const runtime = await seedPublishingFixtures(deps);
  const app = createHttpApp(deps);
  const headers = { ...auth, "Content-Type": "application/json" };

  const createResponse = await app.request("/api/publication-schedules", {
    method: "POST",
    headers,
    body: JSON.stringify({
      packageId: "package-schedule",
      destinations: [{ accountId: "account-schedule", publicationType: "article" }],
      scheduledFor: futureIso(),
      requireApproval: true,
      note: "发布前确认标题",
    }),
  });
  expect(createResponse.status).toBe(201);
  const created = (await createResponse.json()) as {
    schedule: {
      id: string;
      status: string;
      revision: number;
      packageTitle: string;
      name: string;
    };
  };
  expect(created.schedule.status).toBe(PublicationScheduleStatus.PendingApproval);
  expect(created.schedule.packageTitle).toBe("湿厕纸包装指南");
  expect(created.schedule.revision).toBe(1);

  const newTime = futureIso(7_200_000);
  const updateResponse = await app.request(`/api/publication-schedules/${created.schedule.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      revision: created.schedule.revision,
      scheduledFor: newTime,
      name: "傍晚发布",
    }),
  });
  expect(updateResponse.status).toBe(200);
  const updated = (await updateResponse.json()) as {
    schedule: { revision: number; scheduledFor: string; name: string };
  };
  expect(updated.schedule.revision).toBe(2);
  expect(updated.schedule.scheduledFor).toBe(newTime);
  expect(updated.schedule.name).toBe("傍晚发布");

  const staleApprove = await app.request(
    `/api/publication-schedules/${created.schedule.id}/approve`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ revision: 1 }),
    },
  );
  expect(staleApprove.status).toBe(409);

  const approveResponse = await app.request(
    `/api/publication-schedules/${created.schedule.id}/approve`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ revision: updated.schedule.revision, comment: "可以发" }),
    },
  );
  expect(approveResponse.status).toBe(200);
  const approved = (await approveResponse.json()) as {
    schedule: { status: string; decision: { outcome: string; comment?: string } };
  };
  expect(approved.schedule.status).toBe(PublicationScheduleStatus.Scheduled);
  expect(approved.schedule.decision).toMatchObject({
    outcome: "approved",
    comment: "可以发",
  });

  const rejectAfterApprove = await app.request(
    `/api/publication-schedules/${created.schedule.id}/reject`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ revision: 3 }),
    },
  );
  expect(rejectAfterApprove.status).toBe(409);

  const autoResponse = await app.request("/api/publication-schedules", {
    method: "POST",
    headers,
    body: JSON.stringify({
      packageId: "package-schedule",
      destinations: [{ accountId: "account-schedule", publicationType: "article" }],
      scheduledFor: futureIso(10_800_000),
      requireApproval: false,
    }),
  });
  const auto = (await autoResponse.json()) as { schedule: { id: string; status: string } };
  expect(auto.schedule.status).toBe(PublicationScheduleStatus.Scheduled);

  const rejectResponse = await app.request(`/api/publication-schedules/${auto.schedule.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ revision: 1, requireApproval: true }),
  });
  const pendingAgain = (await rejectResponse.json()) as { schedule: { status: string } };
  expect(pendingAgain.schedule.status).toBe(PublicationScheduleStatus.PendingApproval);

  const rejected = await app.request(`/api/publication-schedules/${auto.schedule.id}/reject`, {
    method: "POST",
    headers,
    body: JSON.stringify({ revision: 2, comment: "时间不合适" }),
  });
  expect(rejected.status).toBe(200);
  const rejectedBody = (await rejected.json()) as {
    schedule: { status: string; decision: { outcome: string } };
  };
  expect(rejectedBody.schedule.status).toBe(PublicationScheduleStatus.Rejected);
  expect(rejectedBody.schedule.decision.outcome).toBe("rejected");

  const listed = await runtime.workspace.list(WorkspaceKind.PublicationSchedule);
  expect(listed).toHaveLength(2);
});

test("publication schedule creation validates future time and destinations", async () => {
  const deps = buildTestDeps();
  await seedPublishingFixtures(deps);
  const app = createHttpApp(deps);
  const headers = { ...auth, "Content-Type": "application/json" };

  const past = await app.request("/api/publication-schedules", {
    method: "POST",
    headers,
    body: JSON.stringify({
      packageId: "package-schedule",
      destinations: [{ accountId: "account-schedule", publicationType: "article" }],
      scheduledFor: new Date(Date.now() - 60_000).toISOString(),
    }),
  });
  expect(past.status).toBe(400);

  const missingAccount = await app.request("/api/publication-schedules", {
    method: "POST",
    headers,
    body: JSON.stringify({
      packageId: "package-schedule",
      destinations: [{ accountId: "missing-account", publicationType: "article" }],
      scheduledFor: futureIso(),
    }),
  });
  expect(missingAccount.status).toBe(400);
});

test("calendar aggregates schedules, runs and upcoming automation fire times", async () => {
  const deps = buildTestDeps();
  const runtime = await seedPublishingFixtures(deps);
  await runtime.workspace.save(
    WorkspaceKind.Automation,
    createWorkspaceEntity({
      id: "automation-calendar",
      name: "每日早报",
      enabled: true,
      contentPlanId: "plan-calendar",
      keywords: [],
      trigger: { type: "schedule", cron: "0 9 * * *", timezone: "UTC" },
    }),
  );
  await runtime.workspace.save(
    WorkspaceKind.PublicationSchedule,
    createWorkspaceEntity({
      id: "schedule-calendar",
      name: "日历排期",
      packageId: "package-schedule",
      destinations: [{ accountId: "account-schedule", publicationType: "article" }],
      scheduledFor: futureIso(86_400_000),
      status: PublicationScheduleStatus.Scheduled,
      requireApproval: false,
    }) as never,
  );
  const app = createHttpApp(deps);
  const from = new Date(Date.now() - 86_400_000).toISOString();
  const to = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const response = await app.request(
    `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    { headers: auth },
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    schedules: Array<{ id: string }>;
    automations: Array<{ id: string; nextRunAt: string }>;
    runs: unknown[];
  };
  expect(body.schedules.map((schedule) => schedule.id)).toEqual(["schedule-calendar"]);
  expect(body.automations).toHaveLength(1);
  expect(body.automations[0]!.id).toBe("automation-calendar");
  expect(Date.parse(body.automations[0]!.nextRunAt)).toBeGreaterThan(Date.now() - 86_400_000);
});

test("scheduler dispatches due approved schedules and records dispatch failures", async () => {
  const runtime = await createLocalApplicationRuntime(":memory:", new MemoryObjectStorage());
  try {
    await runtime.workspace.save(
      WorkspaceKind.ChannelAccount,
      createWorkspaceEntity({
        id: "account-dispatch",
        name: "公众号",
        enabled: true,
        channel: ChannelId.WeixinOfficialAccount,
        connectionId: "weixin-dispatch",
        settings: {},
      }),
    );
    await runtime.workspace.save(
      WorkspaceKind.ContentPackage,
      createWorkspaceEntity({
        id: "package-dispatch",
        jobId: "job-package-dispatch",
        planId: "plan-dispatch",
        contentPackage: {
          schemaVersion: "content-package.v5",
          document: { title: "自动排期发布", digest: "摘要" },
        } as never,
      }) as never,
    );
    const due = new Date(Date.now() - 60_000).toISOString();
    await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      createWorkspaceEntity({
        id: "schedule-due",
        name: "到期自动发布",
        packageId: "package-dispatch",
        destinations: [{ accountId: "account-dispatch", publicationType: "article" }],
        scheduledFor: due,
        status: PublicationScheduleStatus.Scheduled,
        requireApproval: false,
      }) as never,
    );
    await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      createWorkspaceEntity({
        id: "schedule-pending",
        name: "待审批不触发",
        packageId: "package-dispatch",
        destinations: [{ accountId: "account-dispatch", publicationType: "article" }],
        scheduledFor: due,
        status: PublicationScheduleStatus.PendingApproval,
        requireApproval: true,
      }) as never,
    );
    await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      createWorkspaceEntity({
        id: "schedule-missing-package",
        name: "内容包已删除",
        packageId: "package-missing",
        destinations: [{ accountId: "account-dispatch", publicationType: "article" }],
        scheduledFor: due,
        status: PublicationScheduleStatus.Scheduled,
        requireApproval: false,
      }) as never,
    );

    await runtime.scheduler.tick();

    const dispatched = await runtime.workspace.get(
      WorkspaceKind.PublicationSchedule,
      "schedule-due",
    );
    expect(dispatched?.status).toBe(PublicationScheduleStatus.Dispatched);
    expect(dispatched?.runId).toBeTruthy();
    expect(dispatched?.jobId).toBeTruthy();
    expect(dispatched?.dispatchedAt).toBeTruthy();

    const pending = await runtime.workspace.get(
      WorkspaceKind.PublicationSchedule,
      "schedule-pending",
    );
    expect(pending?.status).toBe(PublicationScheduleStatus.PendingApproval);
    expect(pending?.runId).toBeUndefined();

    const failed = await runtime.workspace.get(
      WorkspaceKind.PublicationSchedule,
      "schedule-missing-package",
    );
    expect(failed?.status).toBe(PublicationScheduleStatus.Failed);
    expect(failed?.error).toContain("内容包不存在");
  } finally {
    runtime.close?.();
  }
});

test("editing an approved schedule requires fresh approval and pending schedules cannot self-approve", async () => {
  const deps = buildTestDeps();
  const runtime = await seedPublishingFixtures(deps);
  const app = createHttpApp(deps);
  const headers = { ...auth, "Content-Type": "application/json" };

  const created = (await (
    await app.request("/api/publication-schedules", {
      method: "POST",
      headers,
      body: JSON.stringify({
        packageId: "package-schedule",
        destinations: [{ accountId: "account-schedule", publicationType: "article" }],
        scheduledFor: futureIso(),
        requireApproval: true,
      }),
    })
  ).json()) as { schedule: { id: string; revision: number } };

  const selfApprove = await app.request(`/api/publication-schedules/${created.schedule.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ revision: created.schedule.revision, requireApproval: false }),
  });
  expect(selfApprove.status).toBe(409);

  const approved = await app.request(`/api/publication-schedules/${created.schedule.id}/approve`, {
    method: "POST",
    headers,
    body: JSON.stringify({ revision: created.schedule.revision }),
  });
  const approvedBody = (await approved.json()) as {
    schedule: { revision: number; status: string; decision?: unknown };
  };
  expect(approvedBody.schedule.status).toBe(PublicationScheduleStatus.Scheduled);

  const editedTime = futureIso(7_200_000);
  const edited = await app.request(`/api/publication-schedules/${created.schedule.id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({
      revision: approvedBody.schedule.revision,
      scheduledFor: editedTime,
    }),
  });
  expect(edited.status).toBe(200);
  const editedBody = (await edited.json()) as {
    schedule: { status: string; decision?: unknown; scheduledFor: string };
  };
  expect(editedBody.schedule.status).toBe(PublicationScheduleStatus.PendingApproval);
  expect(editedBody.schedule.decision).toBeUndefined();
  expect(editedBody.schedule.scheduledFor).toBe(editedTime);

  const stored = await runtime.workspace.get(
    WorkspaceKind.PublicationSchedule,
    created.schedule.id,
  );
  expect(stored?.decision).toBeUndefined();
});

test("expired pending schedules cannot be approved and schedule payloads enforce locks and dedupe", async () => {
  const deps = buildTestDeps();
  const runtime = await seedPublishingFixtures(deps);
  const app = createHttpApp(deps);
  const headers = { ...auth, "Content-Type": "application/json" };

  await runtime.workspace.save(
    WorkspaceKind.PublicationSchedule,
    createWorkspaceEntity({
      id: "schedule-expired",
      name: "过期未审批",
      packageId: "package-schedule",
      destinations: [{ accountId: "account-schedule", publicationType: "article" }],
      scheduledFor: new Date(Date.now() - 60_000).toISOString(),
      status: PublicationScheduleStatus.PendingApproval,
      requireApproval: true,
    }) as never,
  );
  const expiredApprove = await app.request("/api/publication-schedules/schedule-expired/approve", {
    method: "POST",
    headers,
    body: JSON.stringify({ revision: 1 }),
  });
  expect(expiredApprove.status).toBe(409);

  const missingRevision = await app.request("/api/publication-schedules/schedule-expired/reject", {
    method: "POST",
    headers,
    body: JSON.stringify({}),
  });
  expect(missingRevision.status).toBe(428);

  const duplicate = await app.request("/api/publication-schedules", {
    method: "POST",
    headers,
    body: JSON.stringify({
      packageId: "package-schedule",
      destinations: [
        { accountId: "account-schedule", publicationType: "article" },
        { accountId: "account-schedule", publicationType: "article" },
      ],
      scheduledFor: futureIso(),
    }),
  });
  expect(duplicate.status).toBe(400);
});

test("schedule dispatch is idempotent across retries and crash-style dispatching states", async () => {
  const runtime = await createLocalApplicationRuntime(":memory:", new MemoryObjectStorage());
  try {
    await runtime.workspace.save(
      WorkspaceKind.ChannelAccount,
      createWorkspaceEntity({
        id: "account-idempotent",
        name: "公众号",
        enabled: true,
        channel: ChannelId.WeixinOfficialAccount,
        connectionId: "weixin-idempotent",
        settings: {},
      }),
    );
    await runtime.workspace.save(
      WorkspaceKind.ContentPackage,
      createWorkspaceEntity({
        id: "package-idempotent",
        jobId: "job-package-idempotent",
        planId: "plan-idempotent",
        contentPackage: {
          schemaVersion: "content-package.v5",
          document: { title: "幂等排期", digest: "摘要" },
        } as never,
      }) as never,
    );
    await runtime.workspace.save(
      WorkspaceKind.PublicationSchedule,
      createWorkspaceEntity({
        id: "schedule-idempotent",
        name: "幂等排期",
        packageId: "package-idempotent",
        destinations: [{ accountId: "account-idempotent", publicationType: "article" }],
        scheduledFor: new Date(Date.now() - 60_000).toISOString(),
        status: PublicationScheduleStatus.Scheduled,
        requireApproval: false,
      }) as never,
    );

    await runtime.scheduler.tick();
    const first = await runtime.workspace.get(
      WorkspaceKind.PublicationSchedule,
      "schedule-idempotent",
    );
    expect(first?.status).toBe(PublicationScheduleStatus.Dispatched);
    expect(first?.jobId).toBe("publish-schedule-schedule-idempotent");
    expect(first?.runId).toBe("run-schedule-schedule-idempotent");
    const jobsAfterFirst = (await runtime.jobs.list(undefined, 1000)).length;

    await runtime.scheduler.tick();
    expect((await runtime.jobs.list(undefined, 1000)).length).toBe(jobsAfterFirst);

    // Simulate a crash between creating the job and persisting the dispatched state.
    await runtime.workspace.save(WorkspaceKind.PublicationSchedule, {
      ...first!,
      status: PublicationScheduleStatus.Dispatching,
      runId: undefined,
      jobId: undefined,
      dispatchedAt: undefined,
      revision: first!.revision + 1,
    });
    await runtime.scheduler.tick();
    const recovered = await runtime.workspace.get(
      WorkspaceKind.PublicationSchedule,
      "schedule-idempotent",
    );
    expect(recovered?.status).toBe(PublicationScheduleStatus.Dispatched);
    expect(recovered?.jobId).toBe("publish-schedule-schedule-idempotent");
    expect((await runtime.jobs.list(undefined, 1000)).length).toBe(jobsAfterFirst);
  } finally {
    runtime.close?.();
  }
});

test("calendar returns runs beyond the newest 500 records", async () => {
  const deps = buildTestDeps();
  const runtime = await deps.getRuntime();
  for (let index = 0; index < 520; index += 1) {
    await runtime.runs.createRun({ kind: "publication", trigger: { kind: "manual" } });
  }
  const app = createHttpApp(deps);
  const from = new Date(Date.now() - 60_000).toISOString();
  const to = new Date(Date.now() + 60_000).toISOString();
  const response = await app.request(
    `/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    { headers: auth },
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { runs: unknown[] };
  expect(body.runs).toHaveLength(520);
});
