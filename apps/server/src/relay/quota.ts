import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import type { RelayEntitlement } from "./entitlement.ts";

/** Fair-use ceiling per month (anti-abuse, not tight metering). */
export const RELAY_QUOTA_LIMIT = 1000;
/** Trial ceiling (7-day no-card trial). */
export const RELAY_TRIAL_QUOTA_LIMIT = 50;

export interface QuotaWindow {
  limit: number;
  periodKey: string;
  isTrial: boolean;
}

export interface QuotaStatus extends QuotaWindow {
  used: number;
  remaining: number;
  allowed: boolean;
}

function utcMonthKey(nowMs: number): string {
  const date = new Date(nowMs);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}`;
}

function isYearlyEntitlement(entitlement: RelayEntitlement): boolean {
  if (entitlement.billingPeriod === "yearly") return true;
  if (entitlement.billingPeriod === "monthly") return false;
  return entitlement.plan.endsWith("-yearly");
}

/**
 * Derives the quota window from the entitlement:
 * - Running trial: 50 issues across the trial window (`trial:<trialEnd>`).
 * - Yearly subscription (or undated paid plan): 1,000 issues per UTC calendar month (`month:YYYY-MM`),
 *   resetting monthly rather than sharing one 1,000-issue bucket for the entire year.
 * - Monthly subscription: 1,000 issues per monthly billing period (`period:<periodEnd>`).
 */
export function quotaWindow(entitlement: RelayEntitlement, nowMs: number): QuotaWindow {
  const trialEndMs = entitlement.trialEnd ? Date.parse(entitlement.trialEnd) : Number.NaN;
  const isTrial = Number.isFinite(trialEndMs) && trialEndMs > nowMs;
  if (isTrial) {
    return {
      limit: RELAY_TRIAL_QUOTA_LIMIT,
      periodKey: `trial:${entitlement.trialEnd}`,
      isTrial: true,
    };
  }
  if (isYearlyEntitlement(entitlement) || !entitlement.periodEnd) {
    return {
      limit: RELAY_QUOTA_LIMIT,
      periodKey: `month:${utcMonthKey(nowMs)}`,
      isTrial: false,
    };
  }
  return {
    limit: RELAY_QUOTA_LIMIT,
    periodKey: `period:${entitlement.periodEnd}`,
    isTrial: false,
  };
}

export interface QuotaStore {
  check(entitlement: RelayEntitlement, nowMs: number): QuotaStatus;
  record(sub: string, periodKey: string): void;
  tryReserve(entitlement: RelayEntitlement, nowMs: number): QuotaStatus;
  release(sub: string, periodKey: string): void;
  close(): void;
}

/** Relay-side usage counter keyed by (subject, period). becomeopc grants access; quota lives here. */
export function createQuotaStore(dbPath: string): QuotaStore {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(
    `CREATE TABLE IF NOT EXISTS relay_usage (
       sub TEXT NOT NULL,
       period_key TEXT NOT NULL,
       count INTEGER NOT NULL DEFAULT 0,
       PRIMARY KEY (sub, period_key)
     )`,
  );
  const selectCount = db.prepare("SELECT count FROM relay_usage WHERE sub = ? AND period_key = ?");
  const upsert = db.prepare(
    `INSERT INTO relay_usage (sub, period_key, count) VALUES (?, ?, 1)
     ON CONFLICT (sub, period_key) DO UPDATE SET count = count + 1`,
  );
  const decrement = db.prepare(
    `UPDATE relay_usage SET count = MAX(0, count - 1) WHERE sub = ? AND period_key = ?`,
  );
  const reserveTx = db.transaction((entitlement: RelayEntitlement, nowMs: number): QuotaStatus => {
    const window = quotaWindow(entitlement, nowMs);
    const row = selectCount.get(entitlement.sub, window.periodKey) as { count: number } | undefined;
    const used = row?.count ?? 0;
    if (used >= window.limit) {
      return {
        ...window,
        used,
        remaining: 0,
        allowed: false,
      };
    }
    upsert.run(entitlement.sub, window.periodKey);
    const nextUsed = used + 1;
    return {
      ...window,
      used: nextUsed,
      remaining: Math.max(0, window.limit - nextUsed),
      allowed: true,
    };
  });
  return {
    check(entitlement, nowMs) {
      const window = quotaWindow(entitlement, nowMs);
      const row = selectCount.get(entitlement.sub, window.periodKey) as
        | { count: number }
        | undefined;
      const used = row?.count ?? 0;
      return {
        ...window,
        used,
        remaining: Math.max(0, window.limit - used),
        allowed: used < window.limit,
      };
    },
    record(sub, periodKey) {
      upsert.run(sub, periodKey);
    },
    tryReserve(entitlement, nowMs) {
      return reserveTx(entitlement, nowMs);
    },
    release(sub, periodKey) {
      decrement.run(sub, periodKey);
    },
    close() {
      db.close();
    },
  };
}
