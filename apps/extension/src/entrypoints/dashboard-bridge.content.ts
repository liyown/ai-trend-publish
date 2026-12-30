import { t } from "../i18n/index.ts";
import {
  SETTINGS_STORAGE_KEY,
  parseDashboardPageUrl,
  validateDashboardPage,
  validatePairingTarget,
} from "../lib/dashboard-origin.ts";

const DASHBOARD_SOURCE = "trendpublish-dashboard";
const EXTENSION_SOURCE = "trendpublish-extension";

interface DashboardPingMessage {
  source: typeof DASHBOARD_SOURCE;
  type: "TP_PING";
  requestId?: string;
}

interface DashboardPairMessage {
  source: typeof DASHBOARD_SOURCE;
  type: "TP_PAIR_TICKET";
  requestId?: string;
  serverUrl: string;
  ticket: string;
}

type IncomingDashboardMessage = DashboardPingMessage | DashboardPairMessage;

async function configuredServerUrl(): Promise<string | undefined> {
  try {
    const data = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
    const settings = data[SETTINGS_STORAGE_KEY] as { serverUrl?: unknown } | undefined;
    return typeof settings?.serverUrl === "string" ? settings.serverUrl : undefined;
  } catch {
    return undefined;
  }
}

async function pageIsAllowed(): Promise<{ allowed: boolean; configured?: string }> {
  const topFrame = (() => {
    try {
      return window.top === window;
    } catch {
      return false;
    }
  })();
  if (!topFrame) return { allowed: false };
  const configured = await configuredServerUrl();
  return {
    allowed: validateDashboardPage(window.location.href, configured).ok,
    configured,
  };
}

export default defineContentScript({
  // Path restriction in match patterns limits injection to the dashboard bundle; the exact
  // loopback port/origin is enforced below and again by the background service worker
  // (Chrome match patterns cannot express ports).
  matches: ["http://127.0.0.1/dashboard*", "http://localhost/dashboard*"],
  runAt: "document_idle",
  main() {
    if (!parseDashboardPageUrl(window.location.href)) return;
    window.addEventListener("message", (event) => {
      if (event.source !== window || event.origin !== window.location.origin) {
        return;
      }
      const data = event.data as Partial<IncomingDashboardMessage> | null;
      if (!data || data.source !== DASHBOARD_SOURCE || typeof data.type !== "string") {
        return;
      }
      if (data.type === "TP_PING") {
        void pageIsAllowed().then(({ allowed }) => {
          if (!allowed) return;
          void chrome.runtime
            .sendMessage({ type: "GET_SNAPSHOT" })
            .then(
              (response: {
                ok?: boolean;
                settings?: { serverUrl?: string; pairingToken?: string };
                runtime?: { connected?: boolean; nodeName?: string };
                extensionVersion?: string;
              }) => {
                window.postMessage(
                  {
                    source: EXTENSION_SOURCE,
                    type: "TP_PONG",
                    requestId: data.requestId,
                    version: response?.extensionVersion ?? chrome.runtime.getManifest().version,
                    paired: Boolean(
                      response?.settings?.serverUrl && response?.settings?.pairingToken,
                    ),
                    connected: Boolean(response?.runtime?.connected),
                    nodeName: response?.runtime?.nodeName,
                    serverUrl: response?.settings?.serverUrl,
                  },
                  window.location.origin,
                );
              },
            )
            .catch(() => {
              // Extension context invalidated during reload; ignore cleanly.
            });
        });
        return;
      }

      if (data.type === "TP_PAIR_TICKET") {
        const serverUrl = typeof data.serverUrl === "string" ? data.serverUrl.trim() : "";
        const ticket = typeof data.ticket === "string" ? data.ticket.trim() : "";
        void pageIsAllowed().then(({ allowed, configured }) => {
          if (!allowed) return;
          const target = validatePairingTarget({
            serverUrl,
            pageUrl: window.location.href,
            configuredServerUrl: configured,
          });
          if (!target.ok || !ticket) {
            window.postMessage(
              {
                source: EXTENSION_SOURCE,
                type: "TP_PAIR_RESULT",
                requestId: data.requestId,
                ok: false,
                error: t("bg.pairOriginCheckFailed"),
              },
              window.location.origin,
            );
            return;
          }

          void chrome.runtime
            .sendMessage({
              type: "EXCHANGE_PAIRING_TICKET",
              serverUrl: target.serverUrl,
              ticket,
            })
            .then(
              (response: {
                ok?: boolean;
                error?: string;
                runtime?: { nodeName?: string; connected?: boolean };
                message?: string;
              }) => {
                window.postMessage(
                  {
                    source: EXTENSION_SOURCE,
                    type: "TP_PAIR_RESULT",
                    requestId: data.requestId,
                    ok: Boolean(response?.ok),
                    nodeName: response?.runtime?.nodeName,
                    message: response?.message,
                    error: response?.error,
                  },
                  window.location.origin,
                );
              },
            )
            .catch((error) => {
              window.postMessage(
                {
                  source: EXTENSION_SOURCE,
                  type: "TP_PAIR_RESULT",
                  requestId: data.requestId,
                  ok: false,
                  error: error instanceof Error ? error.message : String(error),
                },
                window.location.origin,
              );
            });
        });
      }
    });
  },
});
