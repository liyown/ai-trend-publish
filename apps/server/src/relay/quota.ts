import Database from "better-sqlite3";
import type { RelayEntitlement } from "./entitlement.ts";

/** Fair-use ceiling per subscription period (anti-abuse, not tight metering). */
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

/** Derives the quota window from the entitlement: trial vs paid period. Pure/testable. */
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
  return {
    limit: RELAY_QUOTA_LIMIT,
    periodKey: `period:${entitlement.periodEnd ?? "open"}`,
    isTrial: false,
  };
}

export interface QuotaStore {
  check(entitlement: RelayEntitlement, nowMs: number): QuotaStatus;
  record(sub: string, periodKey: string): void;
  close(): void;
}

/** Relay-side usage counter keyed by (subject, period). becomeopc grants access; quota lives here. */
export function createQuotaStore(dbPath: string): QuotaStore {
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
    close() {
      db.close();
    },
  };
}
