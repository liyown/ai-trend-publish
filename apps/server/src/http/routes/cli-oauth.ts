import { Hono } from "hono";
import { factory, type AppVariables } from "../deps.ts";
import { writeRelayCredential } from "../../relay/credential.ts";
import { runEntitlementSync, syncRelayConnections } from "../../relay/entitlement-sync.ts";
import {
  DEFAULT_ISSUER,
  exchangeCode,
  fetchEntitlement,
  NotEntitledError,
  resolveBecomeOpcUrls,
} from "../../relay/oauth.ts";

interface CallbackOutcome {
  code?: string;
  error?: string;
}

interface PendingOAuthWaiter {
  outcome?: CallbackOutcome;
  resolve?: (outcome: CallbackOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface DashboardOAuthSession {
  status: "pending" | "exchanging" | "completed" | "not_entitled" | "error";
  verifier: string;
  redirectUri: string;
  issuer: string;
  error?: string;
  synced?: number;
  timer: ReturnType<typeof setTimeout>;
}

export interface DashboardOAuthState {
  status: "pending" | "completed" | "not_entitled" | "error" | "expired";
  error?: string;
  synced?: number;
}

export interface OAuthCallbackHub {
  registerDashboardSession(input: {
    state: string;
    verifier: string;
    redirectUri: string;
    issuer: string;
    timeoutMs?: number;
  }): void;
  getDashboardSession(state: string): DashboardOAuthState;
}

const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_TIMEOUT_MS = 300_000;
const COMPLETED_RETENTION_MS = 120_000;

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderCallbackPage(options: {
  title: string;
  message: string;
  autoClose?: boolean;
  cta?: { label: string; href: string };
}): string {
  const ctaHtml = options.cta
    ? `<p style="margin-top:20px"><a href="${escapeHtml(options.cta.href)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1d1b18;color:#fff;text-decoration:none;font-weight:500">${escapeHtml(options.cta.label)}</a></p>`
    : "";
  const scriptHtml = options.autoClose
    ? `<script>setTimeout(function(){try{window.close();}catch(e){}},1200);</script>`
    : "";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${escapeHtml(options.title)} · TrendPublish</title>
</head>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#f7f5f0;color:#1d1b18;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',sans-serif;padding:24px">
  <main style="max-width:420px;width:100%;background:#fff;border:1px solid #e6e0d6;border-radius:14px;padding:28px;box-shadow:0 8px 24px rgba(29,27,24,0.06);text-align:center">
    <h2 style="margin:0 0 10px;font-size:18px;font-weight:600">${escapeHtml(options.title)}</h2>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#5c564e">${escapeHtml(options.message)}</p>
    ${ctaHtml}
  </main>
  ${scriptHtml}
</body>
</html>`;
}

/**
 * Coordinates OAuth loopback callbacks on `/callback` for both:
 * 1. `trendpublish login` CLI handoff when the server already occupies CLI_PORT (53683);
 * 2. Dashboard-initiated BecomeOPC browser login (exchanging code & syncing entitlement on the server).
 */
export function createCliOAuthRoutes(fetchImpl: typeof fetch = fetch): {
  apiRoutes: Hono<{ Variables: AppVariables }>;
  callbackRoute: Hono<{ Variables: AppVariables }>;
  hub: OAuthCallbackHub;
} {
  const pending = new Map<string, PendingOAuthWaiter>();
  const dashboardSessions = new Map<string, DashboardOAuthSession>();

  function clearWaiter(state: string): void {
    const entry = pending.get(state);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(state);
  }

  function clearDashboardSession(state: string): void {
    const entry = dashboardSessions.get(state);
    if (!entry) return;
    clearTimeout(entry.timer);
    dashboardSessions.delete(state);
  }

  function scheduleDashboardCleanup(state: string, delayMs: number): void {
    const entry = dashboardSessions.get(state);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      dashboardSessions.delete(state);
    }, delayMs);
    entry.timer.unref?.();
  }

  function settle(state: string, outcome: CallbackOutcome): boolean {
    const entry = pending.get(state);
    if (!entry) return false;
    entry.outcome = outcome;
    if (entry.resolve) {
      const resolve = entry.resolve;
      clearWaiter(state);
      resolve(outcome);
    }
    return true;
  }

  const hub: OAuthCallbackHub = {
    registerDashboardSession(input) {
      clearDashboardSession(input.state);
      const timeoutMs = Math.min(
        Math.max(1_000, input.timeoutMs ?? MAX_TIMEOUT_MS),
        MAX_TIMEOUT_MS,
      );
      const timer = setTimeout(() => {
        dashboardSessions.delete(input.state);
      }, timeoutMs);
      timer.unref?.();
      dashboardSessions.set(input.state, {
        status: "pending",
        verifier: input.verifier,
        redirectUri: input.redirectUri,
        issuer: input.issuer,
        timer,
      });
    },
    getDashboardSession(state) {
      const entry = dashboardSessions.get(state);
      if (!entry) {
        return { status: "expired", error: "登录会话已过期，请重新发起连接" };
      }
      return {
        status: entry.status === "exchanging" ? "pending" : entry.status,
        error: entry.error,
        synced: entry.synced,
      };
    },
  };

  const register = factory.createHandlers(async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      state?: unknown;
      timeoutMs?: unknown;
    };
    const state = typeof body.state === "string" ? body.state.trim() : "";
    if (!state) return c.json({ error: "state 必填" }, 400);
    const rawTimeout = typeof body.timeoutMs === "number" ? body.timeoutMs : DEFAULT_TIMEOUT_MS;
    const timeoutMs = Math.min(Math.max(1_000, rawTimeout), MAX_TIMEOUT_MS);

    clearWaiter(state);
    const timer = setTimeout(() => {
      settle(state, { error: "登录超时（180 秒未收到回调）" });
      clearWaiter(state);
    }, timeoutMs);
    timer.unref?.();
    pending.set(state, { timer });
    return c.json({ ok: true });
  });

  const wait = factory.createHandlers(async (c) => {
    const state = c.req.query("state")?.trim() ?? "";
    if (!state) return c.json({ error: "state 必填" }, 400);
    const entry = pending.get(state);
    if (!entry) return c.json({ error: "登录会话不存在或已过期" }, 404);

    let outcome = entry.outcome;
    if (!outcome) {
      outcome = await new Promise<CallbackOutcome>((resolve) => {
        entry.resolve = resolve;
        c.req.raw.signal.addEventListener(
          "abort",
          () => {
            clearWaiter(state);
            resolve({ error: "客户端已取消等待" });
          },
          { once: true },
        );
      });
    } else {
      clearWaiter(state);
    }

    if (outcome.error) {
      const status = outcome.error.includes("超时") ? 408 : 400;
      return c.json({ error: outcome.error }, status);
    }
    return c.json({ code: outcome.code });
  });

  const relaySync = factory.createHandlers(async (c) => {
    const runtime = await c.var.deps.getRuntime();
    const issuer = process.env.TRENDPUBLISH_BECOMEOPC_ISSUER?.trim() || DEFAULT_ISSUER;
    const result = await runEntitlementSync({
      issuer,
      connections: runtime.connectionManager,
      fetchImpl,
    });
    return c.json({ ok: true, result });
  });

  const callback = factory.createHandlers(async (c) => {
    const state = c.req.query("state")?.trim() ?? "";
    const code = c.req.query("code")?.trim() ?? "";
    const oauthError = c.req.query("error")?.trim() ?? "";

    // 1. CLI handoff flow
    if (state && pending.has(state)) {
      if (oauthError) {
        settle(state, { error: `OAuth 错误：${oauthError}` });
        return c.html(
          renderCallbackPage({
            title: "登录失败",
            message: `OAuth 错误：${oauthError}，可关闭此页面。`,
          }),
          400,
        );
      }
      if (!code) {
        settle(state, { error: "OAuth 回调缺少 code" });
        return c.html(
          renderCallbackPage({
            title: "登录回调无效",
            message: "回调缺少授权码，可关闭此页面重试。",
          }),
          400,
        );
      }
      settle(state, { code });
      return c.html(
        renderCallbackPage({
          title: "登录成功",
          message: "可关闭此页面返回 TrendPublish。",
          autoClose: true,
        }),
        200,
      );
    }

    // 2. Dashboard-initiated BecomeOPC OAuth flow
    const dashboardSession = state ? dashboardSessions.get(state) : undefined;
    if (dashboardSession) {
      if (dashboardSession.status !== "pending") {
        return c.html(
          renderCallbackPage({
            title: "登录已处理",
            message: "请返回 TrendPublish 工作台查看状态。",
            autoClose: true,
          }),
          200,
        );
      }
      if (oauthError) {
        dashboardSession.status = "error";
        dashboardSession.error = `OAuth 错误：${oauthError}`;
        scheduleDashboardCleanup(state, COMPLETED_RETENTION_MS);
        return c.html(
          renderCallbackPage({
            title: "登录已取消或失败",
            message: dashboardSession.error,
          }),
          400,
        );
      }
      if (!code) {
        dashboardSession.status = "error";
        dashboardSession.error = "OAuth 回调缺少 code";
        scheduleDashboardCleanup(state, COMPLETED_RETENTION_MS);
        return c.html(
          renderCallbackPage({
            title: "登录回调无效",
            message: "回调缺少授权码，请返回工作台重试。",
          }),
          400,
        );
      }

      dashboardSession.status = "exchanging";
      try {
        const tokens = await exchangeCode(
          {
            issuer: dashboardSession.issuer,
            redirectUri: dashboardSession.redirectUri,
            code,
            verifier: dashboardSession.verifier,
          },
          fetchImpl,
        );
        const entitlement = await fetchEntitlement(
          {
            issuer: dashboardSession.issuer,
            accessToken: tokens.access_token,
          },
          fetchImpl,
        );
        writeRelayCredential({
          token: entitlement.token,
          refreshToken: tokens.refresh_token,
          expiresAt: entitlement.expires_at,
          product: entitlement.product,
          plan: entitlement.plan,
          status: entitlement.status,
          periodEnd: entitlement.period_end,
          trialEnd: entitlement.trial_end,
        });
        const runtime = await c.var.deps.getRuntime();
        const synced = await syncRelayConnections(runtime.connectionManager, entitlement.token);
        dashboardSession.status = "completed";
        dashboardSession.synced = synced;
        scheduleDashboardCleanup(state, COMPLETED_RETENTION_MS);
        return c.html(
          renderCallbackPage({
            title: "BecomeOPC 订阅已连接",
            message: "凭证已自动同步到 TrendPublish 工作台，此页面将自动关闭。",
            autoClose: true,
          }),
          200,
        );
      } catch (error) {
        if (error instanceof NotEntitledError) {
          dashboardSession.status = "not_entitled";
          dashboardSession.error = error.message;
          scheduleDashboardCleanup(state, COMPLETED_RETENTION_MS);
          const urls = resolveBecomeOpcUrls(dashboardSession.issuer);
          return c.html(
            renderCallbackPage({
              title: "尚未订阅 TrendPublish",
              message: "你已登录 BecomeOPC，但当前账户尚未开通 TrendPublish 订阅或试用。",
              cta: { label: "前往 BecomeOPC 订阅 / 开始试用", href: urls.subscribe },
            }),
            200,
          );
        }
        dashboardSession.status = "error";
        dashboardSession.error = error instanceof Error ? error.message : String(error);
        scheduleDashboardCleanup(state, COMPLETED_RETENTION_MS);
        return c.html(
          renderCallbackPage({
            title: "连接 BecomeOPC 失败",
            message: dashboardSession.error,
          }),
          400,
        );
      }
    }

    return c.html(
      renderCallbackPage({
        title: "登录会话已过期",
        message: "state 不匹配或登录会话已过期，可关闭此页面。",
      }),
      400,
    );
  });

  const apiRoutes = new Hono<{ Variables: AppVariables }>()
    .post("/api/cli/oauth-callback/register", ...register)
    .get("/api/cli/oauth-callback/wait", ...wait)
    .post("/api/cli/relay-sync", ...relaySync);

  const callbackRoute = new Hono<{ Variables: AppVariables }>().get("/callback", ...callback);

  return { apiRoutes, callbackRoute, hub };
}
