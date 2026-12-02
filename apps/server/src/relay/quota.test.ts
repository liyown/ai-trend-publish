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
