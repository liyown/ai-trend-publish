import { expect, test } from "vitest";
import { ExtensionCaptureStatus, ExtensionDeliveryStatus } from "@trendpublish/contracts";
import { createSqliteDatabase } from "./index.ts";
import type { EnqueueDeliveryInput } from "./executor-repository.ts";

function deliveryInput(
  now: Date,
  overrides: Partial<EnqueueDeliveryInput> = {},
): EnqueueDeliveryInput {
  return {
    jobId: "job-1",
    packageId: "pkg-1",
    destinationId: "dest-1",
    accountId: "account-1",
    accountName: "账号",
    executorConnectionId: "exec-1",
    channel: "juejin",
    publicationType: "article",
    idempotencyKey: "idem-1",
    payload: {
      title: "标题",
      digest: "摘要",
      format: "markdown",
      content: "# 正文",
      draftOnly: true,
      assets: [],
    },
    prepared: {
      id: "prepared-1",
      checksum: "checksum-1",
      preparationKey: "key-1",
      packageId: "pkg-1",
      packageChecksum: "pkg-checksum-1",
      destinationId: "dest-1",
      accountId: "account-1",
      adapterId: "juejin",
      adapterVersion: "1",
      title: "标题",
      digest: "摘要",
      body: { format: "markdown", content: "# 正文" },
      assets: [],
      accountRevision: 1,
      createdAt: now.toISOString(),
    } as never,
    now,
    ...overrides,
  };
}

test("claimDelivery rejects concurrent claims while a lease is active and reclaims after expiry", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();
  try {
    const now = new Date("2026-07-14T00:00:00.000Z");
    const { id } = await db.executors.enqueueDelivery(deliveryInput(now));

    const claims = await Promise.all([
      db.executors.claimDelivery(id, "exec-1", 60_000, now),
      db.executors.claimDelivery(id, "exec-1", 60_000, now),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(claims.filter((item) => item === null)).toHaveLength(1);
    const firstLease = claims.find(Boolean)!.leaseUntil;

    const activeRetry = await db.executors.claimDelivery(
      id,
      "exec-1",
      60_000,
      new Date(now.getTime() + 1_000),
    );
    expect(activeRetry).toBeNull();

    const expiredReclaim = await db.executors.claimDelivery(
      id,
      "exec-1",
      60_000,
      new Date(now.getTime() + 61_000),
    );
    expect(expiredReclaim?.status).toBe(ExtensionDeliveryStatus.Claimed);
    expect(expiredReclaim?.leaseUntil).not.toBe(firstLease);
  } finally {
    db.close();
  }
});

test("completeDelivery and completeCapture never overwrite terminal succeeded results", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();
  try {
    const now = new Date("2026-07-14T00:00:00.000Z");
    const { id } = await db.executors.enqueueDelivery(deliveryInput(now));
    await db.executors.claimDelivery(id, "exec-1", 60_000, now);
    const succeeded = await db.executors.completeDelivery({
      id,
      executorConnectionId: "exec-1",
      status: "succeeded",
      receipt: { status: "succeeded", externalId: "draft-1", publishedAt: now.toISOString() },
      now: new Date(now.getTime() + 1_000),
    });
    expect(succeeded?.status).toBe(ExtensionDeliveryStatus.Succeeded);

    const lateFailure = await db.executors.completeDelivery({
      id,
      executorConnectionId: "exec-1",
      status: "failed",
      error: "late failure",
      now: new Date(now.getTime() + 2_000),
    });
    expect(lateFailure?.status).toBe(ExtensionDeliveryStatus.Succeeded);
    expect((await db.executors.getDelivery(id))?.status).toBe(ExtensionDeliveryStatus.Succeeded);
    expect((await db.executors.getDelivery(id))?.error).toBeUndefined();

    const capture = await db.executors.enqueueCapture({
      executorConnectionId: "exec-1",
      url: "https://mp.weixin.qq.com/s/test",
      now,
    });
    const captureSucceeded = await db.executors.completeCapture({
      id: capture.id,
      executorConnectionId: "exec-1",
      status: "succeeded",
      result: {
        url: capture.url,
        title: "标题",
        content: "正文",
      },
      now,
    });
    expect(captureSucceeded?.status).toBe(ExtensionCaptureStatus.Succeeded);

    const captureLateFailure = await db.executors.completeCapture({
      id: capture.id,
      executorConnectionId: "exec-1",
      status: "failed",
      error: "late failure",
      now: new Date(now.getTime() + 1_000),
    });
    expect(captureLateFailure?.status).toBe(ExtensionCaptureStatus.Succeeded);
    expect((await db.executors.listCaptures({ executorConnectionId: "exec-1" }))[0]?.status).toBe(
      ExtensionCaptureStatus.Succeeded,
    );
  } finally {
    db.close();
  }
});

test("enqueueDelivery reopens a failed delivery for a fresh attempt", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();
  try {
    const now = new Date("2026-07-14T00:00:00.000Z");
    const { id } = await db.executors.enqueueDelivery(deliveryInput(now));
    await db.executors.claimDelivery(id, "exec-1", 60_000, now);
    const failed = await db.executors.completeDelivery({
      id,
      executorConnectionId: "exec-1",
      status: "failed",
      error: "sync failed",
      now: new Date(now.getTime() + 1_000),
    });
    expect(failed?.status).toBe(ExtensionDeliveryStatus.Failed);

    const reopened = await db.executors.enqueueDelivery(
      deliveryInput(new Date(now.getTime() + 2_000), {
        jobId: "job-2",
        prepared: {
          ...deliveryInput(now).prepared,
          id: "prepared-2",
        } as never,
      }),
    );
    expect(reopened.id).toBe(id);
    expect(reopened.status).toBe(ExtensionDeliveryStatus.Pending);
    expect(reopened.error).toBeUndefined();
    expect(reopened.leaseUntil).toBeUndefined();
    expect(reopened.jobId).toBe("job-2");

    const reclaimed = await db.executors.claimDelivery(
      id,
      "exec-1",
      60_000,
      new Date(now.getTime() + 3_000),
    );
    expect(reclaimed?.status).toBe(ExtensionDeliveryStatus.Claimed);
    const succeeded = await db.executors.completeDelivery({
      id,
      executorConnectionId: "exec-1",
      status: "succeeded",
      receipt: { status: "succeeded", externalId: "draft-2", publishedAt: now.toISOString() },
      now: new Date(now.getTime() + 4_000),
    });
    expect(succeeded?.status).toBe(ExtensionDeliveryStatus.Succeeded);
  } finally {
    db.close();
  }
});
