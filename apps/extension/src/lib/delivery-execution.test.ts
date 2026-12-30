import { describe, expect, test, vi } from "vitest";
import type { ExtensionDeliveryRecord } from "@trendpublish/contracts";
import { PlatformDriverError, type DriverPublishResult } from "../drivers/types.ts";
import { executeDeliveryWithReceipts } from "./delivery-execution.ts";

function delivery(): ExtensionDeliveryRecord {
  return {
    id: "delivery-1",
    channel: "zhihu",
    payload: { title: "标题" },
  } as unknown as ExtensionDeliveryRecord;
}

function claimedDelivery(): ExtensionDeliveryRecord {
  return { ...delivery(), status: "claimed" } as ExtensionDeliveryRecord;
}

const publishResult: DriverPublishResult = {
  externalId: "draft-1",
  url: "https://zhuanlan.zhihu.com/p/1",
  stage: "draft",
  message: "草稿已创建",
};

describe("executeDeliveryWithReceipts", () => {
  test("reports a succeeded receipt after publishing succeeds", async () => {
    const receipts: Array<{ id: string; receipt: Record<string, unknown> }> = [];
    const outcome = await executeDeliveryWithReceipts({
      delivery: delivery(),
      client: {
        claimDelivery: async () => claimedDelivery(),
        submitReceipt: async (id, receipt) => {
          receipts.push({ id, receipt: receipt as unknown as Record<string, unknown> });
          return {};
        },
      },
      publish: async () => publishResult,
    });
    expect(outcome.ok).toBe(true);
    expect(receipts).toEqual([
      {
        id: "delivery-1",
        receipt: {
          status: "succeeded",
          externalId: "draft-1",
          url: "https://zhuanlan.zhihu.com/p/1",
          message: "草稿已创建",
          stage: "draft",
        },
      },
    ]);
  });

  test("does not send any receipt when claiming the delivery fails", async () => {
    const submitReceipt = vi.fn();
    const outcome = await executeDeliveryWithReceipts({
      delivery: delivery(),
      client: {
        claimDelivery: async () => {
          throw new Error("network down");
        },
        submitReceipt,
      },
      publish: async () => publishResult,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.claimed).toBeUndefined();
      expect(outcome.receiptSubmitted).toBe(false);
    }
    expect(submitReceipt).not.toHaveBeenCalled();
  });

  test("reports a failed receipt with the driver error code when publishing fails after claim", async () => {
    const receipts: Array<{ id: string; receipt: Record<string, unknown> }> = [];
    const outcome = await executeDeliveryWithReceipts({
      delivery: delivery(),
      client: {
        claimDelivery: async () => claimedDelivery(),
        submitReceipt: async (id, receipt) => {
          receipts.push({ id, receipt: receipt as unknown as Record<string, unknown> });
          return {};
        },
      },
      publish: async () => {
        throw new PlatformDriverError("CAPTCHA_REQUIRED", "需要人工验证");
      },
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.errorCode).toBe("CAPTCHA_REQUIRED");
      expect(outcome.receiptSubmitted).toBe(true);
      expect(outcome.claimed?.id).toBe("delivery-1");
    }
    expect(receipts).toEqual([
      {
        id: "delivery-1",
        receipt: {
          status: "failed",
          message: "需要人工验证",
          errorCode: "CAPTCHA_REQUIRED",
        },
      },
    ]);
  });

  test("never follows a successful publish with a failed receipt when success receipt transport fails", async () => {
    const receipts: Array<Record<string, unknown>> = [];
    const submitReceipt = vi.fn(async (_id: string, receipt: Record<string, unknown>) => {
      receipts.push(receipt);
      throw new Error("receipt endpoint unreachable");
    });
    const outcome = await executeDeliveryWithReceipts({
      delivery: delivery(),
      client: {
        claimDelivery: async () => claimedDelivery(),
        submitReceipt: submitReceipt as never,
      },
      publish: async () => publishResult,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.result.externalId).toBe("draft-1");
      expect(outcome.receiptError).toBeInstanceOf(Error);
    }
    expect(submitReceipt).toHaveBeenCalledTimes(1);
    expect(receipts).toEqual([
      {
        status: "succeeded",
        externalId: "draft-1",
        url: "https://zhuanlan.zhihu.com/p/1",
        message: "草稿已创建",
        stage: "draft",
      },
    ]);
  });
});
