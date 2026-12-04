import type { ExtensionAccountSlot, ExtensionPlatformId } from "@trendpublish/contracts";
import { PlatformDriverError, type PlatformDriver } from "../drivers/types.ts";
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
        `当前浏览器尚未登录${driver.meta.name}，请先登录或点击「+ 添加新账号」进行引导登录。`,
      );
    }
    const cookies = await captureCookiesForDomains(driver.meta.cookieDomains);
    if (cookies.length === 0) {
      throw new PlatformDriverError(
        "NOT_LOGGED_IN",
        `未能读取到${driver.meta.name}的会话 Cookie，请确认浏览器已授予扩展访问该站点的权限。`,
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
    username: session.username || "已验证",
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
    throw new Error("当前已有正在进行的引导登录流程，请先完成或取消");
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
          throw new Error(`无法打开${driver.meta.name}登录标签页`);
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
            throw new Error(`已取消${driver.meta.name}引导登录`);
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

        throw new Error(`${driver.meta.name}引导登录超时（3 分钟内未检测到登录成功）`);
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
