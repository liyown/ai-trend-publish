import { describe, expect, test } from "vitest";
import {
  describeBecomeOpcStatus,
  formatBecomeOpcPlan,
  isBecomeOpcTrial,
  type BecomeOpcStatus,
} from "./becomeopc.ts";

function sampleStatus(overrides: Partial<BecomeOpcStatus> = {}): BecomeOpcStatus {
  return {
    connected: true,
    entitled: true,
    expired: false,
    hasRefreshToken: true,
    product: "trendpublish",
    plan: "trendpublish-monthly",
    status: "active",
    expiresAt: "2026-12-20T00:00:00.000Z",
    periodEnd: "2027-01-01T00:00:00.000Z",
    trialEnd: null,
    syncedRelayCount: 0,
    canBrowserLogin: true,
    managedRelayUrl: "https://weixin.liuyaowen.cn",
    urls: {
      home: "https://becomeopc.com",
      subscribe: "https://becomeopc.com/trendpublish/zh#pricing",
      manage: "https://becomeopc.com/dashboard?product=trendpublish&lang=zh",
    },
    ...overrides,
  };
}

describe("BecomeOPC trial and status presentation", () => {
  const now = Date.parse("2026-12-02T00:00:00.000Z");

  test("shows trial badge when status is active with future trialEnd", () => {
    const data = sampleStatus({
      status: "active",
      trialEnd: "2026-12-09T00:00:00.000Z",
    });
    expect(isBecomeOpcTrial(data, now)).toBe(true);
    expect(describeBecomeOpcStatus(data, now)).toEqual({ label: "试用中", tone: "info" });
  });

  test("shows subscribed badge when trialEnd has passed or is null", () => {
    const pastTrial = sampleStatus({
      status: "active",
      trialEnd: "2026-11-30T00:00:00.000Z",
    });
    expect(isBecomeOpcTrial(pastTrial, now)).toBe(false);
    expect(describeBecomeOpcStatus(pastTrial, now)).toEqual({ label: "已订阅", tone: "success" });

    const paid = sampleStatus({ status: "active", trialEnd: null });
    expect(describeBecomeOpcStatus(paid, now)).toEqual({ label: "已订阅", tone: "success" });
  });

  test("handles trialing, expired, and unconnected states", () => {
    expect(describeBecomeOpcStatus(sampleStatus({ status: "trialing" }), now)).toEqual({
      label: "试用中",
      tone: "info",
    });
    expect(
      describeBecomeOpcStatus(
        sampleStatus({ expired: true, entitled: false, trialEnd: "2026-12-09T00:00:00.000Z" }),
        now,
      ),
    ).toEqual({ label: "已过期", tone: "danger" });
    expect(
      describeBecomeOpcStatus(sampleStatus({ connected: false, entitled: false }), now),
    ).toEqual({ label: "未连接", tone: "neutral" });
  });

  test("formats single, bundle, and trial plan keys", () => {
    expect(formatBecomeOpcPlan("trendpublish-monthly")).toBe("月付订阅");
    expect(formatBecomeOpcPlan("trendpublish-yearly")).toBe("年付订阅");
    expect(formatBecomeOpcPlan("bundle-monthly")).toBe("全家桶月付");
    expect(formatBecomeOpcPlan("bundle-yearly")).toBe("全家桶年付");
    expect(formatBecomeOpcPlan("trendpublish-trial")).toBe("试用版");
    expect(formatBecomeOpcPlan(null)).toBe("TrendPublish 托管订阅");
  });
});
