import { and, desc, eq, inArray } from "drizzle-orm";
import {
  ExtensionCaptureStatus,
  ExtensionDeliveryStatus,
  type ExtensionAccountSlot,
  type ExtensionCaptureRecord,
  type ExtensionCaptureResult,
  type ExtensionDeliveryPayload,
  type ExtensionDeliveryRecord,
  type ExtensionNodeStatus,
  type ExtensionPlatformSession,
  type PreparedPublication,
  type PublishReceipt,
} from "@trendpublish/contracts";
import type { DrizzleDatabase } from "./client.ts";
import { extensionCaptures, publishDeliveries, publishExecutors } from "./schema.ts";

export interface StoredPublishDelivery extends ExtensionDeliveryRecord {
  prepared: PreparedPublication;
}

export interface EnqueueDeliveryInput {
  jobId: string;
  packageId: string;
  destinationId: string;
  accountId: string;
  accountName?: string;
  executorConnectionId: string;
  channel: string;
  publicationType: string;
  idempotencyKey: string;
  payload: ExtensionDeliveryPayload;
  prepared: PreparedPublication;
  now?: Date;
}

export interface ExecutorStore {
  upsertHeartbeat(input: {
    connectionId: string;
    nodeName: string;
    extensionVersion: string;
    platforms: ExtensionPlatformSession[];
    accounts?: ExtensionAccountSlot[];
    now?: Date;
  }): Promise<ExtensionNodeStatus>;
  getExecutorStatus(connectionId: string, now?: Date): Promise<ExtensionNodeStatus | null>;
  listExecutorStatuses(now?: Date): Promise<ExtensionNodeStatus[]>;
  enqueueDelivery(input: EnqueueDeliveryInput): Promise<StoredPublishDelivery>;
  getDelivery(id: string): Promise<StoredPublishDelivery | null>;
  listDeliveries(input: {
    executorConnectionId?: string;
    statuses?: ExtensionDeliveryStatus[];
    limit?: number;
  }): Promise<StoredPublishDelivery[]>;
  countPendingDeliveries(executorConnectionId: string): Promise<number>;
  claimDelivery(
    id: string,
    executorConnectionId: string,
    leaseMs?: number,
    now?: Date,
  ): Promise<StoredPublishDelivery | null>;
  completeDelivery(input: {
    id: string;
    executorConnectionId: string;
    status: "succeeded" | "failed";
    receipt?: PublishReceipt;
    error?: string;
    now?: Date;
  }): Promise<StoredPublishDelivery | null>;
  enqueueCapture(input: {
    executorConnectionId: string;
    url: string;
    jobId?: string;
    now?: Date;
  }): Promise<ExtensionCaptureRecord>;
  listCaptures(input: {
    executorConnectionId?: string;
    statuses?: ExtensionCaptureStatus[];
    limit?: number;
  }): Promise<ExtensionCaptureRecord[]>;
  completeCapture(input: {
    id: string;
    executorConnectionId: string;
    status: "succeeded" | "failed";
    result?: ExtensionCaptureResult;
    error?: string;
    now?: Date;
  }): Promise<ExtensionCaptureRecord | null>;
  waitForCapture(
    id: string,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<ExtensionCaptureRecord | null>;
}

const ONLINE_THRESHOLD_MS = 120_000;
const DEFAULT_LEASE_MS = 5 * 60_000;

export class DrizzleExecutorStore implements ExecutorStore {
  private readonly captureWaiters = new Map<
    string,
    Set<(record: ExtensionCaptureRecord) => void>
  >();

  constructor(private readonly db: DrizzleDatabase) {}

  async upsertHeartbeat(input: {
    connectionId: string;
    nodeName: string;
    extensionVersion: string;
    platforms: ExtensionPlatformSession[];
    accounts?: ExtensionAccountSlot[];
    now?: Date;
  }): Promise<ExtensionNodeStatus> {
    const timestamp = (input.now ?? new Date()).toISOString();
    const existing = this.db
      .select()
      .from(publishExecutors)
      .where(eq(publishExecutors.connectionId, input.connectionId))
      .get();
    const accounts = input.accounts ?? existing?.accounts ?? [];
    if (existing) {
      this.db
        .update(publishExecutors)
        .set({
          nodeName: input.nodeName,
          extensionVersion: input.extensionVersion,
          platforms: input.platforms,
          accounts,
          lastSeenAt: timestamp,
          updatedAt: timestamp,
        })
        .where(eq(publishExecutors.connectionId, input.connectionId))
        .run();
    } else {
      this.db
        .insert(publishExecutors)
        .values({
          connectionId: input.connectionId,
          nodeName: input.nodeName,
          extensionVersion: input.extensionVersion,
          platforms: input.platforms,
          accounts,
          lastSeenAt: timestamp,
          createdAt: timestamp,
          updatedAt: timestamp,
        })
        .run();
    }
    return {
      connectionId: input.connectionId,
      nodeName: input.nodeName,
      extensionVersion: input.extensionVersion,
      online: true,
      lastSeenAt: timestamp,
      platforms: input.platforms,
      accounts,
    };
  }

  async getExecutorStatus(
    connectionId: string,
    now = new Date(),
  ): Promise<ExtensionNodeStatus | null> {
    const row = this.db
      .select()
      .from(publishExecutors)
      .where(eq(publishExecutors.connectionId, connectionId))
      .get();
    if (!row) return null;
    return toExecutorStatus(row, now);
  }

  async listExecutorStatuses(now = new Date()): Promise<ExtensionNodeStatus[]> {
    return this.db
      .select()
      .from(publishExecutors)
      .all()
      .map((row) => toExecutorStatus(row, now));
  }

  async enqueueDelivery(input: EnqueueDeliveryInput): Promise<StoredPublishDelivery> {
    const existing = this.db
      .select()
      .from(publishDeliveries)
      .where(eq(publishDeliveries.idempotencyKey, input.idempotencyKey))
      .get();
    if (existing) {
      return toDeliveryRecord(existing);
    }
    const timestamp = (input.now ?? new Date()).toISOString();
    const id = `delivery_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    this.db
      .insert(publishDeliveries)
      .values({
        id,
        jobId: input.jobId,
        packageId: input.packageId,
        destinationId: input.destinationId,
        accountId: input.accountId,
        accountName: input.accountName ?? null,
        executorConnectionId: input.executorConnectionId,
        channel: input.channel,
        publicationType: input.publicationType,
        idempotencyKey: input.idempotencyKey,
        status: ExtensionDeliveryStatus.Pending,
        leaseUntil: null,
        payload: input.payload,
        prepared: input.prepared,
        receipt: null,
        error: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const inserted = this.db
      .select()
      .from(publishDeliveries)
      .where(eq(publishDeliveries.id, id))
      .get()!;
    return toDeliveryRecord(inserted);
  }

  async getDelivery(id: string): Promise<StoredPublishDelivery | null> {
    const row = this.db.select().from(publishDeliveries).where(eq(publishDeliveries.id, id)).get();
    return row ? toDeliveryRecord(row) : null;
  }

  async listDeliveries(input: {
    executorConnectionId?: string;
    statuses?: ExtensionDeliveryStatus[];
    limit?: number;
  }): Promise<StoredPublishDelivery[]> {
    const conditions = [];
    if (input.executorConnectionId) {
      conditions.push(eq(publishDeliveries.executorConnectionId, input.executorConnectionId));
    }
    if (input.statuses?.length) {
      conditions.push(inArray(publishDeliveries.status, input.statuses));
    }
    const baseQuery = this.db.select().from(publishDeliveries);
    const filtered = conditions.length ? baseQuery.where(and(...conditions)) : baseQuery;
    const rows = filtered
      .orderBy(desc(publishDeliveries.createdAt))
      .limit(Math.min(Math.max(input.limit ?? 50, 1), 200))
      .all();
    return rows.map(toDeliveryRecord);
  }

  async countPendingDeliveries(executorConnectionId: string): Promise<number> {
    const rows = this.db
      .select({ id: publishDeliveries.id })
      .from(publishDeliveries)
      .where(
        and(
          eq(publishDeliveries.executorConnectionId, executorConnectionId),
          inArray(publishDeliveries.status, [
            ExtensionDeliveryStatus.Pending,
            ExtensionDeliveryStatus.Claimed,
          ]),
        ),
      )
      .all();
    return rows.length;
  }

  async claimDelivery(
    id: string,
    executorConnectionId: string,
    leaseMs = DEFAULT_LEASE_MS,
    now = new Date(),
  ): Promise<StoredPublishDelivery | null> {
    const row = this.db
      .select()
      .from(publishDeliveries)
      .where(
        and(
          eq(publishDeliveries.id, id),
          eq(publishDeliveries.executorConnectionId, executorConnectionId),
        ),
      )
      .get();
    if (!row) return null;
    if (
      row.status === ExtensionDeliveryStatus.Succeeded ||
      row.status === ExtensionDeliveryStatus.Cancelled
    ) {
      return null;
    }
    const nowMs = now.getTime();
    if (
      row.status === ExtensionDeliveryStatus.Claimed &&
      row.leaseUntil &&
      Date.parse(row.leaseUntil) > nowMs
    ) {
      return toDeliveryRecord(row);
    }
    const leaseUntil = new Date(nowMs + leaseMs).toISOString();
    const updatedAt = now.toISOString();
    this.db
      .update(publishDeliveries)
      .set({
        status: ExtensionDeliveryStatus.Claimed,
        leaseUntil,
        error: null,
        updatedAt,
      })
      .where(eq(publishDeliveries.id, id))
      .run();
    const updated = this.db
      .select()
      .from(publishDeliveries)
      .where(eq(publishDeliveries.id, id))
      .get()!;
    return toDeliveryRecord(updated);
  }

  async completeDelivery(input: {
    id: string;
    executorConnectionId: string;
    status: "succeeded" | "failed";
    receipt?: PublishReceipt;
    error?: string;
    now?: Date;
  }): Promise<StoredPublishDelivery | null> {
    const row = this.db
      .select()
      .from(publishDeliveries)
      .where(
        and(
          eq(publishDeliveries.id, input.id),
          eq(publishDeliveries.executorConnectionId, input.executorConnectionId),
        ),
      )
      .get();
    if (!row) return null;
    const updatedAt = (input.now ?? new Date()).toISOString();
    const nextStatus =
      input.status === "succeeded"
        ? ExtensionDeliveryStatus.Succeeded
        : ExtensionDeliveryStatus.Failed;
    this.db
      .update(publishDeliveries)
      .set({
        status: nextStatus,
        leaseUntil: null,
        receipt: input.receipt ?? row.receipt ?? null,
        error: input.status === "failed" ? (input.error ?? "扩展同步失败") : null,
        updatedAt,
      })
      .where(eq(publishDeliveries.id, input.id))
      .run();
    const updated = this.db
      .select()
      .from(publishDeliveries)
      .where(eq(publishDeliveries.id, input.id))
      .get()!;
    return toDeliveryRecord(updated);
  }

  async enqueueCapture(input: {
    executorConnectionId: string;
    url: string;
    jobId?: string;
    now?: Date;
  }): Promise<ExtensionCaptureRecord> {
    const timestamp = (input.now ?? new Date()).toISOString();
    const id = `capture_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
    this.db
      .insert(extensionCaptures)
      .values({
        id,
        executorConnectionId: input.executorConnectionId,
        jobId: input.jobId ?? null,
        url: input.url,
        status: ExtensionCaptureStatus.Pending,
        result: null,
        error: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      })
      .run();
    const row = this.db.select().from(extensionCaptures).where(eq(extensionCaptures.id, id)).get()!;
    return toCaptureRecord(row);
  }

  async listCaptures(input: {
    executorConnectionId?: string;
    statuses?: ExtensionCaptureStatus[];
    limit?: number;
  }): Promise<ExtensionCaptureRecord[]> {
    const conditions = [];
    if (input.executorConnectionId) {
      conditions.push(eq(extensionCaptures.executorConnectionId, input.executorConnectionId));
    }
    if (input.statuses?.length) {
      conditions.push(inArray(extensionCaptures.status, input.statuses));
    }
    const baseQuery = this.db.select().from(extensionCaptures);
    const filtered = conditions.length ? baseQuery.where(and(...conditions)) : baseQuery;
    const rows = filtered
      .orderBy(desc(extensionCaptures.createdAt))
      .limit(Math.min(Math.max(input.limit ?? 20, 1), 100))
      .all();
    return rows.map(toCaptureRecord);
  }

  async completeCapture(input: {
    id: string;
    executorConnectionId: string;
    status: "succeeded" | "failed";
    result?: ExtensionCaptureResult;
    error?: string;
    now?: Date;
  }): Promise<ExtensionCaptureRecord | null> {
    const row = this.db
      .select()
      .from(extensionCaptures)
      .where(
        and(
          eq(extensionCaptures.id, input.id),
          eq(extensionCaptures.executorConnectionId, input.executorConnectionId),
        ),
      )
      .get();
    if (!row) return null;
    const updatedAt = (input.now ?? new Date()).toISOString();
    const nextStatus =
      input.status === "succeeded"
        ? ExtensionCaptureStatus.Succeeded
        : ExtensionCaptureStatus.Failed;
    this.db
      .update(extensionCaptures)
      .set({
        status: nextStatus,
        result: input.result ?? null,
        error: input.status === "failed" ? (input.error ?? "扩展抓取失败") : null,
        updatedAt,
      })
      .where(eq(extensionCaptures.id, input.id))
      .run();
    const updated = toCaptureRecord(
      this.db.select().from(extensionCaptures).where(eq(extensionCaptures.id, input.id)).get()!,
    );
    const waiters = this.captureWaiters.get(input.id);
    if (waiters) {
      for (const resolve of waiters) resolve(updated);
      this.captureWaiters.delete(input.id);
    }
    return updated;
  }

  async waitForCapture(
    id: string,
    timeoutMs = 30_000,
    signal?: AbortSignal,
  ): Promise<ExtensionCaptureRecord | null> {
    const existing = this.db
      .select()
      .from(extensionCaptures)
      .where(eq(extensionCaptures.id, id))
      .get();
    if (!existing) return null;
    if (
      existing.status === ExtensionCaptureStatus.Succeeded ||
      existing.status === ExtensionCaptureStatus.Failed ||
      existing.status === ExtensionCaptureStatus.Expired
    ) {
      return toCaptureRecord(existing);
    }
    if (signal?.aborted) return null;

    return await new Promise<ExtensionCaptureRecord | null>((resolve) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        const set = this.captureWaiters.get(id);
        if (set) {
          set.delete(onComplete);
          if (set.size === 0) this.captureWaiters.delete(id);
        }
      };
      const onComplete = (record: ExtensionCaptureRecord) => {
        cleanup();
        resolve(record);
      };
      const onAbort = () => {
        cleanup();
        resolve(null);
      };
      const timer = setTimeout(() => {
        cleanup();
        this.db
          .update(extensionCaptures)
          .set({
            status: ExtensionCaptureStatus.Expired,
            error: "等待浏览器扩展抓取超时",
            updatedAt: new Date().toISOString(),
          })
          .where(
            and(
              eq(extensionCaptures.id, id),
              eq(extensionCaptures.status, ExtensionCaptureStatus.Pending),
            ),
          )
          .run();
        resolve(null);
      }, timeoutMs);

      signal?.addEventListener("abort", onAbort, { once: true });
      const waiters = this.captureWaiters.get(id) ?? new Set();
      waiters.add(onComplete);
      this.captureWaiters.set(id, waiters);
    });
  }
}

function toExecutorStatus(
  row: typeof publishExecutors.$inferSelect,
  now: Date,
): ExtensionNodeStatus {
  const lastSeenMs = Date.parse(row.lastSeenAt);
  const online = Number.isFinite(lastSeenMs) && now.getTime() - lastSeenMs <= ONLINE_THRESHOLD_MS;
  return {
    connectionId: row.connectionId,
    nodeName: row.nodeName,
    ...(row.extensionVersion ? { extensionVersion: row.extensionVersion } : {}),
    online,
    lastSeenAt: row.lastSeenAt,
    platforms: row.platforms ?? [],
    accounts: row.accounts ?? [],
  };
}

function toDeliveryRecord(row: typeof publishDeliveries.$inferSelect): StoredPublishDelivery {
  return {
    id: row.id,
    jobId: row.jobId,
    packageId: row.packageId,
    destinationId: row.destinationId,
    accountId: row.accountId,
    ...(row.accountName ? { accountName: row.accountName } : {}),
    executorConnectionId: row.executorConnectionId,
    channel: row.channel,
    publicationType: row.publicationType,
    idempotencyKey: row.idempotencyKey,
    status: row.status,
    ...(row.leaseUntil ? { leaseUntil: row.leaseUntil } : {}),
    payload: row.payload,
    prepared: row.prepared,
    ...(row.receipt ? { receipt: row.receipt } : {}),
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toCaptureRecord(row: typeof extensionCaptures.$inferSelect): ExtensionCaptureRecord {
  return {
    id: row.id,
    executorConnectionId: row.executorConnectionId,
    ...(row.jobId ? { jobId: row.jobId } : {}),
    url: row.url,
    status: row.status,
    ...(row.result ? { result: row.result } : {}),
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
