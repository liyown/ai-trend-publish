import type { ExtensionDeliveryRecord, ExtensionReceiptPayload } from "@trendpublish/contracts";
import { PlatformDriverError, type DriverPublishResult } from "../drivers/types.ts";

export interface DeliveryReceiptClient {
  claimDelivery(deliveryId: string): Promise<ExtensionDeliveryRecord>;
  submitReceipt(deliveryId: string, receipt: ExtensionReceiptPayload): Promise<unknown>;
}

export type DeliveryExecutionOutcome =
  | {
      ok: true;
      claimed: ExtensionDeliveryRecord;
      result: DriverPublishResult;
      /** Set when publishing succeeded but the success receipt could not be transported. */
      receiptError?: unknown;
    }
  | {
      ok: false;
      /** Present only when claim succeeded (so a failure receipt may have been reported). */
      claimed?: ExtensionDeliveryRecord;
      error: unknown;
      errorCode: string;
      receiptSubmitted: boolean;
    };

function errorCodeOf(error: unknown): string {
  return error instanceof PlatformDriverError ? error.code : "UNKNOWN";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Claim -> publish -> receipt state machine.
 *
 * Invariants:
 * - If `claimDelivery` fails, nothing was claimed, so no failed receipt is ever sent.
 * - If publishing fails after a successful claim, a failed receipt is reported for that claim.
 * - If publishing succeeds, only a succeeded receipt is attempted. A transport error while
 *   reporting that receipt must never be followed by a failed receipt that overwrites success.
 */
export async function executeDeliveryWithReceipts(options: {
  delivery: ExtensionDeliveryRecord;
  client: DeliveryReceiptClient;
  publish: (claimed: ExtensionDeliveryRecord) => Promise<DriverPublishResult>;
  onReceipt?: () => void;
}): Promise<DeliveryExecutionOutcome> {
  const { delivery, client, publish, onReceipt } = options;

  let claimed: ExtensionDeliveryRecord;
  try {
    claimed = await client.claimDelivery(delivery.id);
  } catch (error) {
    return {
      ok: false,
      error,
      errorCode: errorCodeOf(error),
      receiptSubmitted: false,
    };
  }

  let result: DriverPublishResult;
  try {
    result = await publish(claimed);
  } catch (error) {
    const errorCode = errorCodeOf(error);
    let receiptSubmitted = false;
    onReceipt?.();
    try {
      await client.submitReceipt(claimed.id, {
        status: "failed",
        message: messageOf(error),
        errorCode,
      });
      receiptSubmitted = true;
    } catch {
      // Best-effort receipt reporting when server is unreachable.
    }
    return { ok: false, claimed, error, errorCode, receiptSubmitted };
  }

  onReceipt?.();
  try {
    await client.submitReceipt(claimed.id, {
      status: "succeeded",
      externalId: result.externalId,
      url: result.url,
      message: result.message,
      stage: result.stage,
    });
    return { ok: true, claimed, result };
  } catch (receiptError) {
    // Publish already happened: keep the outcome successful locally and let the server
    // reconcile the delivery instead of sending a contradicting failed receipt.
    return { ok: true, claimed, result, receiptError };
  }
}
