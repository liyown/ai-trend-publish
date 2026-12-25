import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import {
  createQuotaStore,
  quotaWindow,
  RELAY_QUOTA_LIMIT,
  RELAY_TRIAL_QUOTA_LIMIT,
} from "./quota.ts";
import type { RelayEntitlement } from "./entitlement.ts";

function entitlement(overrides: Partial<RelayEntitlement> = {}): RelayEntitlement {
  return {
    sub: "user-1",
    product: "trendpublish",
    plan: "trendpublish-monthly",
    status: "active",
    periodEnd: "2026-12-31T00:00:00.000Z",
    trialEnd: null,
    ...overrides,
  };
}

const NOW = Date.parse("2026-12-01T00:00:00.000Z");

test("quotaWindow distinguishes paid period from running trial", () => {
  expect(quotaWindow(entitlement(), NOW)).toEqual({
    limit: RELAY_QUOTA_LIMIT,
    periodKey: "period:2026-12-31T00:00:00.000Z",
    isTrial: false,
  });
  expect(quotaWindow(entitlement({ trialEnd: "2026-12-08T00:00:00.000Z" }), NOW)).toEqual({
    limit: RELAY_TRIAL_QUOTA_LIMIT,
    periodKey: "trial:2026-12-08T00:00:00.000Z",
    isTrial: true,
  });
  // An expired trial falls back to the paid period window.
  expect(quotaWindow(entitlement({ trialEnd: "2026-11-01T00:00:00.000Z" }), NOW).isTrial).toBe(
    false,
  );
});

test("quota store counts up to the limit and resets per period", () => {
  const store = createQuotaStore(":memory:");
  const subject = entitlement();
  const key = quotaWindow(subject, NOW).periodKey;
  expect(store.check(subject, NOW).allowed).toBe(true);
  for (let index = 0; index < RELAY_QUOTA_LIMIT; index += 1) store.record(subject.sub, key);
  const full = store.check(subject, NOW);
  expect(full.allowed).toBe(false);
  expect(full.used).toBe(RELAY_QUOTA_LIMIT);
  expect(full.remaining).toBe(0);

  const nextPeriod = entitlement({ periodEnd: "2027-01-31T00:00:00.000Z" });
  expect(store.check(nextPeriod, NOW).allowed).toBe(true);
  store.close();
});

test("trial window caps at the trial limit", () => {
  const store = createQuotaStore(":memory:");
  const subject = entitlement({ trialEnd: "2026-12-08T00:00:00.000Z" });
  const key = quotaWindow(subject, NOW).periodKey;
  for (let index = 0; index < RELAY_TRIAL_QUOTA_LIMIT; index += 1) store.record(subject.sub, key);
  const status = store.check(subject, NOW);
  expect(status.allowed).toBe(false);
  expect(status.limit).toBe(RELAY_TRIAL_QUOTA_LIMIT);
  expect(status.isTrial).toBe(true);
  store.close();
});

test("yearly subscription resets monthly across months while periodEnd stays fixed for the year", () => {
  const store = createQuotaStore(":memory:");
  const yearly = entitlement({
    plan: "trendpublish-yearly",
    billingPeriod: "yearly",
    periodEnd: "2027-12-15T00:00:00.000Z",
    trialEnd: null,
  });

  const decStart = Date.parse("2026-12-15T10:00:00.000Z");
  const decEnd = Date.parse("2026-12-31T23:59:59.000Z");
  const janStart = Date.parse("2027-01-01T00:00:00.000Z");
  const febMid = Date.parse("2027-02-14T12:00:00.000Z");

  const decWindow = quotaWindow(yearly, decStart);
  expect(decWindow).toEqual({
    limit: RELAY_QUOTA_LIMIT,
    periodKey: "month:2026-12",
    isTrial: false,
  });
  expect(quotaWindow(yearly, decEnd).periodKey).toBe("month:2026-12");

  for (let index = 0; index < RELAY_QUOTA_LIMIT; index += 1) {
    store.record(yearly.sub, decWindow.periodKey);
  }
  const exhaustedDec = store.check(yearly, decEnd);
  expect(exhaustedDec.allowed).toBe(false);
  expect(exhaustedDec.used).toBe(RELAY_QUOTA_LIMIT);
  expect(exhaustedDec.remaining).toBe(0);

  // Crossing into the next calendar month resets the quota to 1,000 even with the same annual periodEnd.
  const freshJan = store.check(yearly, janStart);
  expect(freshJan).toEqual({
    limit: RELAY_QUOTA_LIMIT,
    periodKey: "month:2027-01",
    isTrial: false,
    used: 0,
    remaining: RELAY_QUOTA_LIMIT,
    allowed: true,
  });

  store.record(yearly.sub, freshJan.periodKey);
  expect(store.check(yearly, janStart).used).toBe(1);
  expect(store.check(yearly, febMid)).toEqual({
    limit: RELAY_QUOTA_LIMIT,
    periodKey: "month:2027-02",
    isTrial: false,
    used: 0,
    remaining: RELAY_QUOTA_LIMIT,
    allowed: true,
  });
  store.close();
});

test("yearly plan fallback works even when billingPeriod claim is omitted from older JWTs", () => {
  const legacyYearly = entitlement({
    plan: "trendpublish-yearly",
    billingPeriod: null,
    periodEnd: "2027-12-15T00:00:00.000Z",
  });
  expect(quotaWindow(legacyYearly, Date.parse("2026-12-20T00:00:00.000Z")).periodKey).toBe(
    "month:2026-12",
  );
  expect(quotaWindow(legacyYearly, Date.parse("2027-01-05T00:00:00.000Z")).periodKey).toBe(
    "month:2027-01",
  );
});

test("monthly subscription keeps periodEnd-keyed window unchanged across calendar month boundary", () => {
  const store = createQuotaStore(":memory:");
  const monthly = entitlement({
    plan: "trendpublish-monthly",
    billingPeriod: "monthly",
    periodEnd: "2027-01-15T00:00:00.000Z",
    trialEnd: null,
  });
  const decMid = Date.parse("2026-12-20T00:00:00.000Z");
  const janEarly = Date.parse("2027-01-02T00:00:00.000Z");

  const windowDec = quotaWindow(monthly, decMid);
  expect(windowDec.periodKey).toBe("period:2027-01-15T00:00:00.000Z");
  expect(quotaWindow(monthly, janEarly).periodKey).toBe("period:2027-01-15T00:00:00.000Z");

  for (let index = 0; index < RELAY_QUOTA_LIMIT; index += 1) {
    store.record(monthly.sub, windowDec.periodKey);
  }
  // Still inside the same monthly billing cycle -> stays exhausted until renewal changes periodEnd.
  expect(store.check(monthly, janEarly).allowed).toBe(false);
  const renewed = entitlement({
    plan: "trendpublish-monthly",
    billingPeriod: "monthly",
    periodEnd: "2027-02-15T00:00:00.000Z",
    trialEnd: null,
  });
  expect(store.check(renewed, janEarly).allowed).toBe(true);
  store.close();
});

test("provider trial attached to yearly plan stays capped at 50 until trialEnd, then switches to monthly 1,000", () => {
  const store = createQuotaStore(":memory:");
  const yearlyWithTrial = entitlement({
    plan: "trendpublish-yearly",
    billingPeriod: "yearly",
    periodEnd: "2027-12-15T00:00:00.000Z",
    trialEnd: "2026-12-08T00:00:00.000Z",
  });
  const duringTrial = Date.parse("2026-12-03T00:00:00.000Z");
  const afterTrial = Date.parse("2026-12-09T00:00:00.000Z");

  const trialWin = quotaWindow(yearlyWithTrial, duringTrial);
  expect(trialWin).toEqual({
    limit: RELAY_TRIAL_QUOTA_LIMIT,
    periodKey: "trial:2026-12-08T00:00:00.000Z",
    isTrial: true,
  });
  for (let index = 0; index < RELAY_TRIAL_QUOTA_LIMIT; index += 1) {
    store.record(yearlyWithTrial.sub, trialWin.periodKey);
  }
  expect(store.check(yearlyWithTrial, duringTrial).allowed).toBe(false);

  // After trial ends, paid yearly monthly window activates with 1,000 limit.
  const paidStatus = store.check(yearlyWithTrial, afterTrial);
  expect(paidStatus).toEqual({
    limit: RELAY_QUOTA_LIMIT,
    periodKey: "month:2026-12",
    isTrial: false,
    used: 0,
    remaining: RELAY_QUOTA_LIMIT,
    allowed: true,
  });
  store.close();
});

test("createQuotaStore creates missing parent directories and supports atomic tryReserve/release", () => {
  const root = mkdtempSync(path.join(tmpdir(), "tp-quota-"));
  try {
    const store = createQuotaStore(path.join(root, "nested", "data", "relay-quota.sqlite3"));
    const subject = entitlement({ trialEnd: "2026-12-08T00:00:00.000Z" });
    for (let index = 0; index < RELAY_TRIAL_QUOTA_LIMIT; index += 1) {
      expect(store.tryReserve(subject, NOW).allowed).toBe(true);
    }
    const denied = store.tryReserve(subject, NOW);
    expect(denied.allowed).toBe(false);
    expect(denied.used).toBe(RELAY_TRIAL_QUOTA_LIMIT);

    store.release(subject.sub, denied.periodKey);
    const afterRelease = store.tryReserve(subject, NOW);
    expect(afterRelease.allowed).toBe(true);
    expect(afterRelease.used).toBe(RELAY_TRIAL_QUOTA_LIMIT);
    store.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
