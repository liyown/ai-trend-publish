import type {
  ExtensionAccountSlot,
  ExtensionPlatformId,
  ExtensionPlatformSession,
} from "@trendpublish/contracts";
import { PlatformDriverError, type PlatformDriver } from "../drivers/types.ts";
import { t } from "../i18n/index.ts";
import {
  captureCookiesForDomains,
  clearCookiesForDomains,
  restoreCookies,
  saveVaultSlotCookies,
  toPublicAccountSlot,
  withIsolatedAccountSlot,
  withPlatformLock,
} from "./session-vault.ts";
import { delay } from "./tab-injector.ts";

export interface ActiveLoginState {
  platform: ExtensionPlatformId;
  tabId: number;
  startedAt: string;
  reloginSlotId?: string;
}

interface LoginController {
  cancelled: boolean;
  tabId?: number;
}

let currentLoginController: LoginController | null = null;

export function cancelGuidedLogin(): void {
  if (!currentLoginController) return;
  currentLoginController.cancelled = true;
  if (currentLoginController.tabId !== undefined) {
    void chrome.tabs.remove(currentLoginController.tabId).catch(() => undefined);
  }
}

export async function captureCurrentBrowserAccount(
  driver: PlatformDriver,
  label?: string,
): Promise<ExtensionAccountSlot> {
  return await withPlatformLock(driver.meta.id, async () => {
    const session = await driver.checkSession();
    if (!session.loggedIn) {
      throw new PlatformDriverError(
        "NOT_LOGGED_IN",
        t("lib.notLoggedIn", { platform: driver.meta.name }),
      );
    }
    const cookies = await captureCookiesForDomains(driver.meta.cookieDomains);
    if (cookies.length === 0) {
      throw new PlatformDriverError(
        "NOT_LOGGED_IN",
        t("lib.cookiesUnreadable", { platform: driver.meta.name }),
      );
    }
    const saved = await saveVaultSlotCookies({
      platform: driver.meta.id,
      session,
      label,
      cookies,
    });
    return toPublicAccountSlot(saved);
  });
}

export async function hasLocalCookiesForDomains(
  domains: readonly string[],
  cookiesApi: Pick<typeof chrome.cookies, "getAll"> | undefined = globalThis.chrome?.cookies,
): Promise<boolean> {
  if (!cookiesApi?.getAll) return true;
  for (const domain of domains) {
    try {
      const list = await cookiesApi.getAll({ domain });
      if (list.length > 0) return true;
    } catch {
      // Ignore individual domain permission/lookup errors and fall through safely.
    }
  }
  return false;
}

/**
 * Checks platform login sessions with a zero-network local Cookie pre-screen and
 * bounded concurrency so scanning all 20 platforms stays fast and rate-limit safe.
 */
export async function checkPlatformsWithCookiePreScreen(
  drivers: readonly PlatformDriver[],
  options: {
    concurrency?: number;
    cookiesApi?: Pick<typeof chrome.cookies, "getAll">;
  } = {},
): Promise<ExtensionPlatformSession[]> {
  const concurrency = Math.max(1, options.concurrency ?? 4);
  const cookiesApi = options.cookiesApi ?? globalThis.chrome?.cookies;
  const results = Array.from<ExtensionPlatformSession>({ length: drivers.length });
  const toProbe: Array<{ index: number; driver: PlatformDriver }> = [];
  const now = new Date().toISOString();

  await Promise.all(
    drivers.map(async (driver, index) => {
      const hasCookies = await hasLocalCookiesForDomains(driver.meta.cookieDomains, cookiesApi);
      if (!hasCookies) {
        results[index] = {
          platform: driver.meta.id,
          loggedIn: false,
          checkedAt: now,
        };
      } else {
        toProbe.push({ index, driver });
      }
    }),
  );

  let cursor = 0;
  const worker = async () => {
    while (cursor < toProbe.length) {
      const next = toProbe[cursor++];
      if (!next) return;
      try {
        results[next.index] = await next.driver.checkSession();
      } catch (error) {
        results[next.index] = {
          platform: next.driver.meta.id,
          loggedIn: false,
          checkedAt: new Date().toISOString(),
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, toProbe.length) }, () => worker()));

  return results;
}

export async function batchImportLoggedInAccounts(
  drivers: readonly PlatformDriver[],
  existingSlots: readonly ExtensionAccountSlot[],
): Promise<{
  sessions: ExtensionPlatformSession[];
  imported: ExtensionAccountSlot[];
  skipped: number;
  failed: Array<{ platform: ExtensionPlatformId; message: string }>;
}> {
  const sessions = await checkPlatformsWithCookiePreScreen(drivers);
  const existingKeys = new Set(
    existingSlots.map((slot) => `${slot.platform}:${slot.platformUserId}`),
  );
  const imported: ExtensionAccountSlot[] = [];
  const failed: Array<{ platform: ExtensionPlatformId; message: string }> = [];
  let skipped = 0;

  for (let i = 0; i < drivers.length; i += 1) {
    const driver = drivers[i];
    const session = sessions[i];
    if (!driver || !session?.loggedIn) continue;
    const identityKey = `${driver.meta.id}:${session.platformUserId || session.username || ""}`;
    if (existingKeys.has(identityKey)) {
      skipped += 1;
      continue;
    }
    try {
      const slot = await captureCurrentBrowserAccount(driver);
      imported.push(slot);
      existingKeys.add(`${slot.platform}:${slot.platformUserId}`);
    } catch (error) {
      failed.push({
        platform: driver.meta.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { sessions, imported, skipped, failed };
}

export async function verifyVaultAccountSlot(
  driver: PlatformDriver,
  slotId: string,
): Promise<ExtensionAccountSlot> {
  const session = await withIsolatedAccountSlot({
    driver,
    targetAccount: { slotId },
    run: async (liveSession) => liveSession,
  });
  const now = new Date().toISOString();
  return {
    slotId,
    platform: driver.meta.id,
    label: session.username || driver.meta.shortName,
    platformUserId: session.platformUserId || session.username || slotId,
    username: session.username || t("lib.verifiedFallback"),
    ...(session.avatarUrl ? { avatarUrl: session.avatarUrl } : {}),
    ...(session.profileUrl ? { profileUrl: session.profileUrl } : {}),
    status: "active",
    lastVerifiedAt: now,
    createdAt: now,
  };
}

export async function startGuidedLogin(options: {
  driver: PlatformDriver;
  reloginSlotId?: string;
  label?: string;
  timeoutMs?: number;
  onStateChange?: (state: ActiveLoginState | undefined) => void;
}): Promise<ExtensionAccountSlot> {
  const { driver, reloginSlotId, label, timeoutMs = 180_000, onStateChange } = options;
  if (currentLoginController) {
    throw new Error(t("lib.loginInProgress"));
  }

  const controller: LoginController = { cancelled: false };
  currentLoginController = controller;

  try {
    return await withPlatformLock(driver.meta.id, async () => {
      const mainBackup = await captureCookiesForDomains(driver.meta.cookieDomains);
      let tabId: number | undefined;
      let tabClosed = false;

      const onTabRemoved = (removedId: number) => {
        if (removedId === tabId) {
          tabClosed = true;
        }
      };

      try {
        // Clear current platform cookies so the login page lets the user sign into a fresh/secondary account.
        await clearCookiesForDomains(driver.meta.cookieDomains);

        const tab = await chrome.tabs.create({
          url: driver.meta.loginUrl,
          active: true,
        });
        tabId = tab.id;
        if (tabId === undefined) {
          throw new Error(t("lib.loginTabFailed", { platform: driver.meta.name }));
        }
        controller.tabId = tabId;
        chrome.tabs.onRemoved.addListener(onTabRemoved);

        onStateChange?.({
          platform: driver.meta.id,
          tabId,
          startedAt: new Date().toISOString(),
          ...(reloginSlotId ? { reloginSlotId } : {}),
        });

        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          await delay(2000);
          if (controller.cancelled || tabClosed) {
            throw new Error(t("lib.loginCancelled", { platform: driver.meta.name }));
          }
          const session = await driver.checkSession();
          if (session.loggedIn) {
            // Brief settle window so post-login session cookies flush cleanly.
            await delay(800);
            const capturedCookies = await captureCookiesForDomains(driver.meta.cookieDomains);
            const saved = await saveVaultSlotCookies({
              slotId: reloginSlotId,
              platform: driver.meta.id,
              session,
              label,
              cookies: capturedCookies,
            });
            try {
              await chrome.tabs.remove(tabId);
            } catch {
              // User may have already closed the tab.
            }
            return toPublicAccountSlot(saved);
          }
        }

        throw new Error(t("lib.loginTimeout", { platform: driver.meta.name }));
      } finally {
        chrome.tabs.onRemoved.removeListener(onTabRemoved);
        onStateChange?.(undefined);
        // Always restore the user's primary browser session after capturing the secondary account.
        await clearCookiesForDomains(driver.meta.cookieDomains);
        await restoreCookies(mainBackup);
      }
    });
  } finally {
    if (currentLoginController === controller) {
      currentLoginController = null;
    }
  }
}
