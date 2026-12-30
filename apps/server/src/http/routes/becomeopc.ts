import { Hono } from "hono";
import { factory, type AppVariables } from "../deps.ts";
import { CLI_PORT } from "../../cli/state.ts";
import { inspectRelayCredential, readRelayCredential } from "../../relay/credential.ts";
import {
  disconnectRelayCredential,
  isManagedRelayConnection,
  runEntitlementSync,
} from "../../relay/entitlement-sync.ts";
import {
  buildAuthorizeUrl,
  createPkce,
  createState,
  DEFAULT_ISSUER,
  NotEntitledError,
  RELAY_PRODUCT,
  resolveBecomeOpcUrls,
  resolveManagedRelayUrl,
} from "../../relay/oauth.ts";
import type { OAuthCallbackHub } from "./cli-oauth.ts";

function resolveIssuer(): string {
  return process.env.TRENDPUBLISH_BECOMEOPC_ISSUER?.trim() || DEFAULT_ISSUER;
}

function isLoopbackCliOrigin(requestUrl: string): boolean {
  try {
    const parsed = new URL(requestUrl);
    const isLoopback =
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost" ||
      parsed.hostname === "::1";
    const port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
    return isLoopback && Number(port) === CLI_PORT;
  } catch {
    return false;
  }
}

async function buildStatusPayload(deps: AppVariables["deps"], requestUrl: string) {
  const issuer = resolveIssuer();
  const urls = resolveBecomeOpcUrls(issuer);
  const managedRelayUrl = resolveManagedRelayUrl();
  const runtime = await deps.getRuntime();
  const connections = await runtime.connectionManager.list();
  const syncedRelayCount = connections.filter((item) => isManagedRelayConnection(item)).length;
  const credential = readRelayCredential();
  const summary = credential ? inspectRelayCredential(credential) : null;

  return {
    connected: Boolean(summary),
    entitled: summary?.entitled ?? false,
    expired: summary?.expired ?? false,
    hasRefreshToken: summary?.hasRefreshToken ?? false,
    product: summary?.product ?? RELAY_PRODUCT,
    plan: summary?.plan ?? null,
    status: summary?.status ?? null,
    expiresAt: summary?.expiresAt ?? null,
    periodEnd: summary?.periodEnd ?? null,
    trialEnd: summary?.trialEnd ?? null,
    syncedRelayCount,
    canBrowserLogin: isLoopbackCliOrigin(requestUrl),
    managedRelayUrl,
    urls,
  };
}

export function createBecomeOpcRoutes(oauthHub: OAuthCallbackHub, fetchImpl: typeof fetch = fetch) {
  const getStatus = factory.createHandlers(async (c) => {
    return c.json(await buildStatusPayload(c.var.deps, c.req.url));
  });

  const sync = factory.createHandlers(async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const issuer = resolveIssuer();
    try {
      const result = await runEntitlementSync({
        issuer,
        connections: runtime.connectionManager,
        fetchImpl,
        forceRefresh: true,
      });
      const subscription = await buildStatusPayload(c.var.deps, c.req.url);
      if (!result) {
        return c.json(
          {
            ok: false,
            error: "尚未连接 BecomeOPC 订阅凭证",
            refreshed: false,
            synced: 0,
            subscription,
          },
          404,
        );
      }
      return c.json({
        ok: true,
        refreshed: result.refreshed,
        synced: result.synced,
        subscription,
      });
    } catch (error) {
      if (error instanceof NotEntitledError) {
        return c.json(
          {
            ok: false,
            code: "not_entitled" as const,
            error: error.message,
            subscription: await buildStatusPayload(c.var.deps, c.req.url),
          },
          402,
        );
      }
      throw error;
    }
  });

  const disconnect = factory.createHandlers(async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const result = await disconnectRelayCredential(runtime.connectionManager);
    return c.json({
      ok: true,
      cleared: result.cleared,
      clearedConnections: result.clearedConnections,
      subscription: await buildStatusPayload(c.var.deps, c.req.url),
    });
  });

  const startOAuth = factory.createHandlers((c) => {
    if (!isLoopbackCliOrigin(c.req.url)) {
      return c.json(
        {
          error: `浏览器直连 BecomeOPC 仅支持本地 CLI 端口（127.0.0.1:${CLI_PORT}）；当前部署请使用 CLI 运行 trendpublish login 或直接前往 BecomeOPC 网站管理订阅。`,
        },
        400,
      );
    }
    const issuer = resolveIssuer();
    const redirectUri = `http://127.0.0.1:${CLI_PORT}/callback`;
    const pkce = createPkce();
    const state = createState();
    const authorizeUrl = buildAuthorizeUrl({
      issuer,
      redirectUri,
      challenge: pkce.challenge,
      state,
    });
    oauthHub.registerDashboardSession({
      state,
      verifier: pkce.verifier,
      redirectUri,
      issuer,
    });
    return c.json({ state, authorizeUrl });
  });

  const getOAuthStatus = factory.createHandlers((c) => {
    const state = c.req.query("state")?.trim() ?? "";
    if (!state) return c.json({ error: "state 必填" }, 400);
    return c.json(oauthHub.getDashboardSession(state));
  });

  return new Hono<{ Variables: AppVariables }>()
    .get("/api/becomeopc/status", ...getStatus)
    .post("/api/becomeopc/sync", ...sync)
    .delete("/api/becomeopc/connection", ...disconnect)
    .post("/api/becomeopc/oauth/start", ...startOAuth)
    .get("/api/becomeopc/oauth/status", ...getOAuthStatus);
}
