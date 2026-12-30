import {
  createStandaloneConnectorClients,
  weixinOfficialAccountConnector,
  type WeixinAssetInput,
  type WeixinClient,
} from "#connectors";
import { initializeAppConfig } from "#shared/config";
import { Logger } from "#shared/logging";
import { serveFetch } from "#shared/node";
import { redactSensitiveText } from "#shared/utilities";
import { createEntitlementVerifier, type RelayEntitlement } from "./entitlement.ts";
import { readBoundedBytes, resolveRelayAssetInput } from "./asset.ts";
import { createQuotaStore } from "./quota.ts";
import { draftInput, newspicDraftInput, RelayRequestError } from "./payloads.ts";
import { relayErrorResponse } from "./errors.ts";

const logger = new Logger("weixin-relay");
// Wire protocol stays at v2 for backward compatibility; newspic/readback are additive routes.
const WEIXIN_RELAY_PROTOCOL_VERSION = 2;
const MAX_RELAY_REQUEST_BYTES = 20 * 1024 * 1024;
const config = initializeAppConfig();

// Hosted mode: verify becomeopc entitlement JWTs + enforce relay-side quota.
// Self-hosted/simple mode (no issuer): fall back to the shared server.apiKey token.
const becomeopcIssuer = process.env.TRENDPUBLISH_BECOMEOPC_ISSUER?.trim();
const relayAudience = process.env.TRENDPUBLISH_RELAY_AUDIENCE?.trim() || "trendpublish";
const verifier = becomeopcIssuer
  ? createEntitlementVerifier({
      issuer: becomeopcIssuer,
      audience: relayAudience,
      jwksUrl: process.env.TRENDPUBLISH_BECOMEOPC_JWKS_URL?.trim() || undefined,
    })
  : null;
const quota = verifier
  ? createQuotaStore(
      process.env.TRENDPUBLISH_RELAY_QUOTA_PATH?.trim() || "data/relay-quota.sqlite3",
    )
  : null;
if (!verifier && !config.server.apiKey.trim()) {
  throw new Error(
    "weixin-relay 需要 server.apiKey（或配置 TRENDPUBLISH_BECOMEOPC_ISSUER 启用 entitlement 模式）",
  );
}
const port = Number(process.env.PORT ?? process.env.TRENDPUBLISH_PORT ?? 8080);

const RELAY_POST_ROUTES = new Set([
  "/api/weixin/validate-ip",
  "/api/weixin/upload-image",
  "/api/weixin/upload-content-image",
  "/api/weixin/publish",
  "/api/weixin/publish-newspic",
  "/api/weixin/draft",
]);

async function authenticate(
  request: Request,
): Promise<{ entitlement: RelayEntitlement | null } | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  if (verifier) {
    try {
      return { entitlement: await verifier(token) };
    } catch (error) {
      logger.warn(
        "entitlement 拒绝:",
        redactSensitiveText(error instanceof Error ? error.message : String(error)),
      );
      return null;
    }
  }
  return (await authorized(request, config.server.apiKey)) ? { entitlement: null } : null;
}

const server = serveFetch({ port }, async (request) => {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") {
    return Response.json({
      ok: true,
      service: "weixin-relay",
      mode: verifier ? "entitlement" : "shared-token",
      timestamp: new Date().toISOString(),
    });
  }
  const auth = await authenticate(request);
  if (!auth) {
    return Response.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (request.method !== "POST" || !RELAY_POST_ROUTES.has(url.pathname)) {
    return Response.json({ success: false, error: "Not Found" }, { status: 404 });
  }
  try {
    const body = await readRequest(request);
    const client = createClient(body.account);
    if (url.pathname === "/api/weixin/validate-ip") {
      return ok({
        result: await client.check(),
        protocolVersion: WEIXIN_RELAY_PROTOCOL_VERSION,
      });
    }
    if (url.pathname === "/api/weixin/upload-image") {
      const asset = await verifiedAssetInput(body.payload);
      return ok({
        mediaId: await client.uploadCover(asset.input),
        receivedChecksum: asset.checksum,
      });
    }
    if (url.pathname === "/api/weixin/upload-content-image") {
      const asset = await verifiedAssetInput(body.payload);
      return ok({
        url: await client.uploadContentImage(asset.input),
        receivedChecksum: asset.checksum,
      });
    }
    if (url.pathname === "/api/weixin/publish") {
      const draft = draftInput(body.payload);
      const reservation = reserveRelayQuota(auth, Date.now());
      if (reservation.rejected) return reservation.rejected;
      try {
        const result = await client.createDraft(draft);
        return ok({ ...result, coverMediaId: draft.coverMediaId });
      } catch (error) {
        releaseRelayQuota(reservation.reserved);
        throw error;
      }
    }
    if (url.pathname === "/api/weixin/publish-newspic") {
      const draft = newspicDraftInput(body.payload);
      const reservation = reserveRelayQuota(auth, Date.now());
      if (reservation.rejected) return reservation.rejected;
      try {
        if (!client.createNewspicDraft) throw new Error("当前 Relay 客户端不支持图片消息草稿");
        const result = await client.createNewspicDraft(draft);
        return ok({ ...result, imageMediaIds: draft.imageMediaIds });
      } catch (error) {
        releaseRelayQuota(reservation.reserved);
        throw error;
      }
    }
    if (url.pathname === "/api/weixin/draft") {
      const mediaId = typeof body.payload.mediaId === "string" ? body.payload.mediaId.trim() : "";
      if (!mediaId) throw new RelayRequestError("mediaId 必填", 400);
      if (!client.getDraft) throw new Error("当前 Relay 客户端不支持草稿回读");
      const readback = await client.getDraft(mediaId);
      return ok({
        mediaId: readback.mediaId,
        titles: readback.titles,
        items: readback.items,
      });
    }
    return Response.json({ success: false, error: "Not Found" }, { status: 404 });
  } catch (error) {
    const response = relayErrorResponse(error);
    if (response.status >= 500) {
      const message = redactSensitiveText(error instanceof Error ? error.message : String(error));
      logger.error("Relay request failed:", message);
    }
    return response;
  }
});

function reserveRelayQuota(
  auth: { entitlement: RelayEntitlement | null },
  nowMs: number,
): { reserved: { sub: string; periodKey: string } | null; rejected?: Response } {
  if (!auth.entitlement || !quota) return { reserved: null };
  const status = quota.tryReserve(auth.entitlement, nowMs);
  if (!status.allowed) {
    return {
      reserved: null,
      rejected: Response.json(
        {
          success: false,
          error: "quota_exhausted",
          message: status.isTrial
            ? `本试用周期配额已用尽（${status.limit} 篇），请订阅正式套餐`
            : `本月配额已用尽（${status.limit} 篇），下月自动重置`,
          quota: { limit: status.limit, used: status.used, isTrial: status.isTrial },
        },
        { status: 402 },
      ),
    };
  }
  return { reserved: { sub: auth.entitlement.sub, periodKey: status.periodKey } };
}

function releaseRelayQuota(reserved: { sub: string; periodKey: string } | null): void {
  if (reserved && quota) quota.release(reserved.sub, reserved.periodKey);
}

logger.info(`Weixin relay listening on http://0.0.0.0:${port}`);

let shuttingDown = false;
const shutdown = (signal: string) => {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`收到 ${signal}，正在关闭 weixin-relay…`);
  server.close(() => {
    quota?.close();
    process.exit(0);
  });
};
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

interface RelayAccount {
  appId: string;
  appSecret: string;
  author?: string;
  needOpenComment?: boolean;
  onlyFansCanComment?: boolean;
}

interface RelayRequest {
  account: RelayAccount;
  payload: Record<string, unknown>;
}

async function readRequest(request: Request): Promise<RelayRequest> {
  const declaredLength = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RELAY_REQUEST_BYTES) {
    throw new RelayRequestError("请求体超出大小上限", 413);
  }
  let bytes: Uint8Array;
  try {
    bytes = request.body
      ? await readBoundedBytes(request.body, MAX_RELAY_REQUEST_BYTES)
      : new Uint8Array(await request.arrayBuffer());
  } catch {
    throw new RelayRequestError("请求体超出大小上限", 413);
  }
  if (bytes.byteLength > MAX_RELAY_REQUEST_BYTES) {
    throw new RelayRequestError("请求体超出大小上限", 413);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new RelayRequestError("请求体必须为合法 JSON", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new RelayRequestError("请求体必须为 JSON 对象", 400);
  }
  const body = parsed as Partial<RelayRequest>;
  if (!body.account?.appId?.trim() || !body.account.appSecret?.trim()) {
    throw new RelayRequestError("account.appId 和 account.appSecret 必填", 400);
  }
  return {
    account: body.account,
    payload:
      body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? body.payload
        : {},
  };
}

const relayClients = new Map<string, WeixinClient>();
const MAX_CACHED_RELAY_CLIENTS = 200;

function createClient(account: RelayAccount): WeixinClient {
  // Reuse clients so the access_token cache is shared across requests (a single newspic publish
  // can be 20 image uploads + 1 draft call; without caching every call re-fetches a token).
  const cacheKey = [
    account.appId,
    account.appSecret,
    account.author ?? "",
    account.needOpenComment ? "1" : "0",
    account.onlyFansCanComment ? "1" : "0",
  ].join("\u0000");
  const cached = relayClients.get(cacheKey);
  if (cached) return cached;
  const clients = createStandaloneConnectorClients(weixinOfficialAccountConnector, {
    id: `relay-${account.appId}`,
    settings: {
      baseUrl: "https://api.weixin.qq.com",
      author: account.author ?? "",
      needOpenComment: account.needOpenComment ?? false,
      onlyFansCanComment: account.onlyFansCanComment ?? false,
    },
    credentials: { appId: account.appId, appSecret: account.appSecret },
  });
  const client = clients.weixin!;
  if (relayClients.size >= MAX_CACHED_RELAY_CLIENTS) {
    const oldest = relayClients.keys().next().value;
    if (oldest !== undefined) relayClients.delete(oldest);
  }
  relayClients.set(cacheKey, client);
  return client;
}

async function verifiedAssetInput(
  payload: Record<string, unknown>,
): Promise<{ input: WeixinAssetInput; checksum: string }> {
  const input = await resolveRelayAssetInput(payload);
  const checksum = await sha256(input.bytes);
  if (typeof payload.checksum !== "string" || payload.checksum !== checksum) {
    throw new Error("图片校验和不一致，Relay 已拒绝上传");
  }
  return { input, checksum };
}

async function authorized(request: Request, expected: string): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(provided)),
    crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected)),
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  let different = provided.length === expected.length ? 0 : 1;
  for (let index = 0; index < a.length; index++) different |= a[index] ^ b[index];
  return Boolean(provided) && different === 0;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function ok(data: unknown): Response {
  return Response.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
}
