/**
 * Origin/path validation for the Dashboard <-> Companion extension bridge.
 *
 * The content script only runs on loopback dashboard pages and the background service worker
 * re-validates `sender.url` (and the posted `serverUrl`) against the same rules before accepting
 * a pairing ticket. This prevents arbitrary pages on other localhost ports from hijacking pairing.
 */

/** CLI default port and the common Docker/source dev port. */
export const DEFAULT_DASHBOARD_PORTS = [53683, 8000] as const;

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const SETTINGS_STORAGE_KEY = "tp_settings_v1";

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());
}

function effectivePort(url: URL): string {
  return url.port || (url.protocol === "https:" ? "443" : "80");
}

/** Allowed local dashboard ports: defaults plus whatever loopback port is configured in settings. */
export function allowedDashboardPorts(configuredServerUrl?: string): Set<string> {
  const ports = new Set<string>(DEFAULT_DASHBOARD_PORTS.map(String));
  if (!configuredServerUrl) return ports;
  try {
    const configured = new URL(configuredServerUrl.trim());
    if (configured.protocol === "http:" && isLoopbackHostname(configured.hostname)) {
      ports.add(effectivePort(configured));
    }
  } catch {
    // Malformed configured URL is ignored; defaults still apply.
  }
  return ports;
}

export function parseDashboardPageUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:") return null;
    if (!isLoopbackHostname(url.hostname)) return null;
    if (url.username || url.password) return null;
    if (url.pathname !== "/dashboard" && !url.pathname.startsWith("/dashboard/")) return null;
    return url;
  } catch {
    return null;
  }
}

export type DashboardOriginCheck = { ok: true; origin: string } | { ok: false; error: string };

/** Validates a sender/page URL as a top-level loopback Dashboard page on an allowed port. */
export function validateDashboardPage(
  pageUrl: string,
  configuredServerUrl?: string,
): DashboardOriginCheck {
  const page = parseDashboardPageUrl(pageUrl);
  if (!page) {
    return { ok: false, error: "仅允许来自本地 TrendPublish Dashboard 页面的请求" };
  }
  if (!allowedDashboardPorts(configuredServerUrl).has(effectivePort(page))) {
    return { ok: false, error: "Dashboard 端口不在允许的本地服务端口范围内" };
  }
  return { ok: true, origin: page.origin };
}

/** Validates a loopback server URL against allowed/configured local service ports. */
export function validateLoopbackServerUrl(
  serverUrl: string,
  configuredServerUrl?: string,
): DashboardOriginCheck {
  try {
    const url = new URL(serverUrl.trim());
    if (url.protocol !== "http:") {
      return { ok: false, error: "本地服务地址必须使用 http://" };
    }
    if (!isLoopbackHostname(url.hostname)) {
      return { ok: false, error: "一键配对仅支持本机回环地址" };
    }
    if (url.username || url.password) {
      return { ok: false, error: "本地服务地址不能包含凭据" };
    }
    if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
      return { ok: false, error: "本地服务地址必须是纯源地址" };
    }
    if (!allowedDashboardPorts(configuredServerUrl).has(effectivePort(url))) {
      return { ok: false, error: "服务端口不在允许的本地服务端口范围内" };
    }
    return { ok: true, origin: url.origin };
  } catch {
    return { ok: false, error: "本地服务地址格式无效" };
  }
}

export type PairingTargetCheck =
  | { ok: true; serverUrl: string; origin: string }
  | { ok: false; error: string };

/**
 * Validates a pairing attempt: the page must be a Dashboard page, the posted serverUrl must be an
 * allowed loopback server, and both must share the exact same origin.
 */
export function validatePairingTarget(input: {
  serverUrl: string;
  pageUrl: string;
  configuredServerUrl?: string;
}): PairingTargetCheck {
  const page = validateDashboardPage(input.pageUrl, input.configuredServerUrl);
  if (!page.ok) return page;
  const server = validateLoopbackServerUrl(input.serverUrl, input.configuredServerUrl);
  if (!server.ok) return server;
  if (server.origin !== page.origin) {
    return { ok: false, error: "配对服务地址与 Dashboard 来源不一致" };
  }
  return { ok: true, serverUrl: server.origin, origin: server.origin };
}

export { SETTINGS_STORAGE_KEY };
