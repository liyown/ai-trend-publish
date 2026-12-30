import type {
  ExtensionAutoBindResponse,
  ExtensionAutoBindSlotInput,
  ExtensionCaptureRecord,
  ExtensionCaptureResultPayload,
  ExtensionClipPayload,
  ExtensionClipResponse,
  ExtensionClipSourceOption,
  ExtensionDeliveryRecord,
  ExtensionHeartbeatPayload,
  ExtensionNodeStatus,
  ExtensionPairExchangeResponse,
  ExtensionPingResponse,
  ExtensionReceiptPayload,
} from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
import { normalizeServerUrl } from "./storage.ts";

export async function exchangePairingTicket(
  serverUrl: string,
  ticket: string,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ExtensionPairExchangeResponse> {
  const baseUrl = normalizeServerUrl(serverUrl);
  const cleanTicket = ticket.trim();
  if (!baseUrl) {
    throw new ServerClientError(t("lib.missingServerUrl"));
  }
  if (!cleanTicket) {
    throw new ServerClientError(t("lib.missingTicket"));
  }
  let response: Response;
  try {
    response = await fetcher(`${baseUrl}/api/executors/pair/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: cleanTicket }),
      signal,
    });
  } catch (error) {
    throw new ServerClientError(
      t("lib.cannotReach", {
        url: baseUrl,
        reason: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  if (!response.ok) {
    let message = t("lib.pairExchangeFailed", { status: response.status });
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Ignore non-JSON error bodies.
    }
    throw new ServerClientError(message, response.status);
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ServerClientError(t("lib.pairExchangeInvalid"), response.status);
  }
  return parsePairingExchangeResponse(payload);
}

/** Validates the untrusted pairing exchange response before any token is persisted. */
export function parsePairingExchangeResponse(value: unknown): ExtensionPairExchangeResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ServerClientError(t("lib.pairExchangeInvalid"));
  }
  const record = value as Record<string, unknown>;
  if (record.ok !== true) {
    throw new ServerClientError(t("lib.pairExchangeInvalid"));
  }
  const pairingToken = typeof record.pairingToken === "string" ? record.pairingToken.trim() : "";
  const connectionId = typeof record.connectionId === "string" ? record.connectionId.trim() : "";
  const nodeName = typeof record.nodeName === "string" ? record.nodeName.trim() : "";
  const serverVersion = typeof record.serverVersion === "string" ? record.serverVersion.trim() : "";
  if (!pairingToken || !connectionId || !nodeName || !serverVersion) {
    throw new ServerClientError(t("lib.pairExchangeInvalid"));
  }
  return { ok: true, connectionId, nodeName, pairingToken, serverVersion };
}

export class ServerClientError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ServerClientError";
  }
}

export interface ServerClientOptions {
  serverUrl: string;
  pairingToken: string;
  fetcher?: typeof fetch;
}

export class TrendPublishServerClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetcher: typeof fetch;

  constructor(options: ServerClientOptions) {
    this.baseUrl = normalizeServerUrl(options.serverUrl);
    this.token = options.pairingToken.trim();
    // Never invoke native fetch as a method on `this` (causes Illegal invocation in MV3 Service Workers).
    this.fetcher = options.fetcher ?? ((input, init) => globalThis.fetch(input, init));
  }

  async ping(signal?: AbortSignal): Promise<ExtensionPingResponse> {
    return await this.requestJson<ExtensionPingResponse>("/api/executors/ping", {
      method: "POST",
      signal,
    });
  }

  async heartbeat(
    payload: ExtensionHeartbeatPayload,
    signal?: AbortSignal,
  ): Promise<{ status: ExtensionNodeStatus; pendingCount: number }> {
    return await this.requestJson<{ status: ExtensionNodeStatus; pendingCount: number }>(
      "/api/executors/heartbeat",
      {
        method: "POST",
        body: JSON.stringify(payload),
        signal,
      },
    );
  }

  async listDeliveries(
    status: "pending" | "history" | "all" = "pending",
    limit = 50,
    signal?: AbortSignal,
  ): Promise<ExtensionDeliveryRecord[]> {
    const query = new URLSearchParams({ limit: String(limit) });
    if (status !== "all") query.set("status", status);
    const data = await this.requestJson<{ items: ExtensionDeliveryRecord[] }>(
      `/api/executors/deliveries?${query.toString()}`,
      { method: "GET", signal },
    );
    return data.items ?? [];
  }

  async claimDelivery(deliveryId: string, signal?: AbortSignal): Promise<ExtensionDeliveryRecord> {
    const data = await this.requestJson<{ delivery: ExtensionDeliveryRecord }>(
      `/api/executors/deliveries/${encodeURIComponent(deliveryId)}/claim`,
      { method: "POST", signal },
    );
    return data.delivery;
  }

  async fetchAsset(
    deliveryId: string,
    assetId: string,
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const response = await this.requestRaw(
      `/api/executors/deliveries/${encodeURIComponent(deliveryId)}/assets/${encodeURIComponent(assetId)}`,
      { method: "GET", signal },
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    const mimeType = response.headers.get("content-type")?.split(";")[0]?.trim() || "image/png";
    return { bytes, mimeType };
  }

  async submitReceipt(
    deliveryId: string,
    receipt: ExtensionReceiptPayload,
    signal?: AbortSignal,
  ): Promise<ExtensionDeliveryRecord> {
    const data = await this.requestJson<{ delivery: ExtensionDeliveryRecord }>(
      `/api/executors/deliveries/${encodeURIComponent(deliveryId)}/receipt`,
      {
        method: "POST",
        body: JSON.stringify(receipt),
        signal,
      },
    );
    return data.delivery;
  }

  async listPendingCaptures(limit = 10, signal?: AbortSignal): Promise<ExtensionCaptureRecord[]> {
    const data = await this.requestJson<{ items: ExtensionCaptureRecord[] }>(
      `/api/executors/captures?status=pending&limit=${limit}`,
      { method: "GET", signal },
    );
    return data.items ?? [];
  }

  async submitCaptureResult(
    captureId: string,
    payload: ExtensionCaptureResultPayload,
    signal?: AbortSignal,
  ): Promise<ExtensionCaptureRecord> {
    const data = await this.requestJson<{ capture: ExtensionCaptureRecord }>(
      `/api/executors/captures/${encodeURIComponent(captureId)}/result`,
      {
        method: "POST",
        body: JSON.stringify(payload),
        signal,
      },
    );
    return data.capture;
  }

  async listClipSources(signal?: AbortSignal): Promise<ExtensionClipSourceOption[]> {
    const data = await this.requestJson<{ items: ExtensionClipSourceOption[] }>(
      "/api/executors/sources",
      { method: "GET", signal },
    );
    return data.items ?? [];
  }

  async clipPage(
    payload: ExtensionClipPayload,
    signal?: AbortSignal,
  ): Promise<ExtensionClipResponse> {
    return await this.requestJson<ExtensionClipResponse>("/api/executors/clips", {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    });
  }

  async autoBindAccounts(
    slots: ExtensionAutoBindSlotInput[],
    signal?: AbortSignal,
  ): Promise<ExtensionAutoBindResponse> {
    return await this.requestJson<ExtensionAutoBindResponse>("/api/executors/auto-bind", {
      method: "POST",
      body: JSON.stringify({ slots }),
      signal,
    });
  }

  private async requestJson<T>(path: string, init: RequestInit): Promise<T> {
    const response = await this.requestRaw(path, {
      ...init,
      headers: {
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    });
    return (await response.json()) as T;
  }

  private async requestRaw(path: string, init: RequestInit): Promise<Response> {
    if (!this.baseUrl) {
      throw new ServerClientError(t("lib.enterServerUrl"));
    }
    if (!this.token) {
      throw new ServerClientError(t("lib.enterToken"));
    }
    let response: Response;
    const fetcher = this.fetcher;
    try {
      response = await fetcher(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(init.headers as Record<string, string> | undefined),
        },
      });
    } catch (error) {
      throw new ServerClientError(
        t("lib.cannotReach", {
          url: this.baseUrl,
          reason: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    if (!response.ok) {
      let message = t("lib.serverHttpError", { status: response.status });
      try {
        const payload = (await response.json()) as { error?: string };
        if (payload.error) message = payload.error;
      } catch {
        // Ignore non-JSON error bodies.
      }
      if (response.status === 401) {
        message = t("lib.pairVerifyFailed", { message });
      }
      throw new ServerClientError(message, response.status);
    }
    return response;
  }
}
