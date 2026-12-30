import { t } from "../i18n/index.ts";
import { validateDashboardPage, validatePairingTarget } from "./dashboard-origin.ts";
import type { BackgroundCommand } from "./messages.ts";

export interface BackgroundMessageSender {
  id?: string;
  url?: string;
  origin?: string;
  frameId?: number;
  tab?: unknown;
}

export type MessageSenderCheck = { ok: true; origin?: string } | { ok: false; error: string };

function rejected(): MessageSenderCheck {
  return { ok: false, error: t("bg.unauthorizedSender") };
}

/**
 * Verifies who sent a background command:
 * - only this extension may talk to the service worker (`sender.id === runtime.id`);
 * - extension pages (popup/options/sidepanel) may issue any command;
 * - Dashboard content scripts may only GET_SNAPSHOT / EXCHANGE_PAIRING_TICKET, only from a
 *   top-level loopback Dashboard page, and pairing must target an allowed loopback server with
 *   the same origin as the page.
 */
export function verifyBackgroundMessageSender(
  command: BackgroundCommand | null | undefined,
  sender: BackgroundMessageSender | undefined,
  runtimeId: string,
  settings?: { serverUrl?: string },
): MessageSenderCheck {
  if (
    !command ||
    typeof command !== "object" ||
    typeof (command as { type?: unknown }).type !== "string"
  ) {
    return { ok: false, error: t("bg.unauthorizedSender") };
  }
  if (!sender || sender.id !== runtimeId) return rejected();
  const senderUrl = typeof sender.url === "string" ? sender.url.trim() : "";
  if (!senderUrl) return rejected();
  let parsed: URL;
  try {
    parsed = new URL(senderUrl);
  } catch {
    return rejected();
  }

  if (parsed.protocol === "chrome-extension:") {
    // Chrome extension pages are served from chrome-extension://<runtimeId>/...
    if (parsed.hostname && parsed.hostname !== runtimeId) return rejected();
    return { ok: true };
  }
  if (parsed.protocol === "moz-extension:") {
    // Firefox moz-extension UUIDs can differ from the public add-on id; sender.id is authoritative.
    return { ok: true };
  }

  if (parsed.protocol !== "http:") return rejected();
  if (sender.frameId !== undefined && sender.frameId !== 0) return rejected();
  if (sender.origin && sender.origin !== parsed.origin) return rejected();

  if (command.type === "GET_SNAPSHOT") {
    const check = validateDashboardPage(senderUrl, settings?.serverUrl);
    if (!check.ok) return { ok: false, error: check.error };
    return { ok: true, origin: check.origin };
  }
  if (command.type === "EXCHANGE_PAIRING_TICKET") {
    const check = validatePairingTarget({
      serverUrl: command.serverUrl,
      pageUrl: senderUrl,
      configuredServerUrl: settings?.serverUrl,
    });
    if (!check.ok) return { ok: false, error: check.error };
    return { ok: true, origin: check.origin };
  }
  return rejected();
}
