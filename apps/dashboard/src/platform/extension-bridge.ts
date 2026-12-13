const DASHBOARD_SOURCE = "trendpublish-dashboard";
const EXTENSION_SOURCE = "trendpublish-extension";

export const EGO_BROWSER_OFFICIAL_URL = "https://lite.ego.app/";
export const EXTENSION_CHROME_STORE_URL =
  "https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo";
export const EXTENSION_DIRECT_ZIP_URL =
  "https://becomeopc.com/trendpublish/downloads/extension.zip";
export const EXTENSION_DOCS_URL = "https://becomeopc.com/trendpublish/zh/docs/browser-extension";

export interface ExtensionBridgeStatus {
  detected: true;
  version: string;
  paired: boolean;
  connected: boolean;
  nodeName?: string;
  serverUrl?: string;
}

export interface ExtensionBridgePairResult {
  ok: boolean;
  nodeName?: string;
  message?: string;
  error?: string;
}

export function formatQuickPairCode(serverUrl: string, ticket: string): string {
  return `${serverUrl.trim().replace(/\/+$/, "")}|${ticket.trim()}`;
}

export function pingCompanionExtension(timeoutMs = 700): Promise<ExtensionBridgeStatus | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const requestId = `ping_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    const finish = (value: ExtensionBridgeStatus | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(value);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data["source"] !== EXTENSION_SOURCE || data["type"] !== "TP_PONG") return;
      if (data["requestId"] && data["requestId"] !== requestId) return;
      finish({
        detected: true,
        version: typeof data["version"] === "string" ? data["version"] : "1.1.0",
        paired: Boolean(data["paired"]),
        connected: Boolean(data["connected"]),
        nodeName: typeof data["nodeName"] === "string" ? data["nodeName"] : undefined,
        serverUrl: typeof data["serverUrl"] === "string" ? data["serverUrl"] : undefined,
      });
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage(
      { source: DASHBOARD_SOURCE, type: "TP_PING", requestId },
      window.location.origin,
    );
  });
}

export function pairCompanionExtension(
  serverUrl: string,
  ticket: string,
  timeoutMs = 8000,
): Promise<ExtensionBridgePairResult> {
  if (typeof window === "undefined") {
    return Promise.resolve({ ok: false, error: "当前环境不支持浏览器扩展桥接" });
  }
  return new Promise((resolve) => {
    const requestId = `pair_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    const finish = (value: ExtensionBridgePairResult) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(value);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || data["source"] !== EXTENSION_SOURCE || data["type"] !== "TP_PAIR_RESULT") return;
      if (data["requestId"] && data["requestId"] !== requestId) return;
      finish({
        ok: Boolean(data["ok"]),
        nodeName: typeof data["nodeName"] === "string" ? data["nodeName"] : undefined,
        message: typeof data["message"] === "string" ? data["message"] : undefined,
        error: typeof data["error"] === "string" ? data["error"] : undefined,
      });
    };
    const timer = window.setTimeout(
      () =>
        finish({
          ok: false,
          error:
            "未检测到扩展响应（若未安装扩展或使用自定义域名，请先从 Chrome 商店安装扩展或用离线 ZIP 侧载，或复制下方 60 秒配对码粘贴到扩展「设置」页）。",
        }),
      timeoutMs,
    );
    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        source: DASHBOARD_SOURCE,
        type: "TP_PAIR_TICKET",
        requestId,
        serverUrl,
        ticket,
      },
      window.location.origin,
    );
  });
}
