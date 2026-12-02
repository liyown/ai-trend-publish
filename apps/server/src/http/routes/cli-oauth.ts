import { Hono } from "hono";
import { factory, type AppVariables } from "../deps.ts";
import { runEntitlementSync } from "../../relay/entitlement-sync.ts";
import { DEFAULT_ISSUER } from "../../relay/oauth.ts";

interface CallbackOutcome {
  code?: string;
  error?: string;
}

interface PendingOAuthWaiter {
  outcome?: CallbackOutcome;
  resolve?: (outcome: CallbackOutcome) => void;
  timer: ReturnType<typeof setTimeout>;
}

const DEFAULT_TIMEOUT_MS = 180_000;
const MAX_TIMEOUT_MS = 300_000;

/**
 * Coordinates `trendpublish login` OAuth loopback callbacks when the main server
 * already occupies CLI_PORT (53683).
 *
 * - Authenticated `/api/cli/oauth-callback/register` registers an expected `state`
 *   before the CLI opens the browser (zero race window).
 * - Public `GET /callback` validates `state` against registered entries and delivers
 *   the code/error to the waiting CLI.
 * - Authenticated `GET /api/cli/oauth-callback/wait?state=...` returns immediately if
 *   already delivered, or long-polls until delivery/timeout.
 */
export function createCliOAuthRoutes(): {
  apiRoutes: Hono<{ Variables: AppVariables }>;
  callbackRoute: Hono<{ Variables: AppVariables }>;
} {
  const pending = new Map<string, PendingOAuthWaiter>();

  function clearWaiter(state: string): void {
    const entry = pending.get(state);
    if (!entry) return;
    clearTimeout(entry.timer);
    pending.delete(state);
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
    const result = await runEntitlementSync({ issuer, connections: runtime.connectionManager });
    return c.json({ ok: true, result });
  });

  const callback = factory.createHandlers((c) => {
    const state = c.req.query("state")?.trim() ?? "";
    const code = c.req.query("code")?.trim() ?? "";
    const oauthError = c.req.query("error")?.trim() ?? "";
    if (!state || !pending.has(state)) {
      return c.html(
        "<html><body><h2>state 不匹配或登录会话已过期，可关闭此页面。</h2></body></html>",
        400,
      );
    }
    if (oauthError) {
      settle(state, { error: `OAuth 错误：${oauthError}` });
      return c.html("<html><body><h2>登录失败，可关闭此页面。</h2></body></html>", 400);
    }
    if (!code) {
      settle(state, { error: "OAuth 回调缺少 code" });
      return c.html("<html><body><h2>登录回调无效，可关闭此页面。</h2></body></html>", 400);
    }
    settle(state, { code });
    return c.html(
      "<html><body><h2>登录成功，可关闭此页面返回 TrendPublish。</h2></body></html>",
      200,
    );
  });

  const apiRoutes = new Hono<{ Variables: AppVariables }>()
    .post("/api/cli/oauth-callback/register", ...register)
    .get("/api/cli/oauth-callback/wait", ...wait)
    .post("/api/cli/relay-sync", ...relaySync);

  const callbackRoute = new Hono<{ Variables: AppVariables }>().get("/callback", ...callback);

  return { apiRoutes, callbackRoute };
}
