import {
  ExtensionDeliveryStatus,
  type ExtensionAccountSlot,
  type ExtensionDeliveryRecord,
  type ExtensionPlatformId,
  type ExtensionPlatformSession,
} from "@trendpublish/contracts";
import { getPlatformDriver, PLATFORM_DRIVERS, PlatformDriverError } from "../drivers/index.ts";
import { installPlatformDnrRules } from "../lib/dnr.ts";
import {
  batchImportLoggedInAccounts,
  cancelGuidedLogin,
  captureCurrentBrowserAccount,
  checkPlatformsWithCookiePreScreen,
  startGuidedLogin,
  verifyVaultAccountSlot,
} from "../lib/login-manager.ts";
import type { BackgroundCommand, BackgroundResponse } from "../lib/messages.ts";
import { captureUrlInBackgroundTab, clipActiveTabToServer } from "../lib/page-capture.ts";
import { getExtensionVersion } from "../lib/permissions.ts";
import { exchangePairingTicket, TrendPublishServerClient } from "../lib/server-client.ts";
import {
  deleteVaultSlot,
  listPublicAccountSlots,
  withIsolatedAccountSlot,
} from "../lib/session-vault.ts";
import {
  appendSyncHistory,
  clearSyncHistory,
  getRuntimeState,
  getSettings,
  getSyncHistory,
  saveSettings,
  updateRuntimeState,
  type ExtensionSettings,
} from "../lib/storage.ts";

const POLL_ALARM_NAME = "trendpublish-poll";

let executionInFlight = false;

export default defineBackground(() => {
  void bootstrap();

  chrome.runtime.onInstalled.addListener(() => {
    void bootstrap();
  });

  chrome.runtime.onStartup.addListener(() => {
    void bootstrap();
  });

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === POLL_ALARM_NAME) {
      void syncWithServer({ allowAutoRun: true });
    }
  });

  chrome.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
    const command = rawMessage as BackgroundCommand;
    void handleCommand(command)
      .then((response) => sendResponse(response))
      .catch((error) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        } satisfies BackgroundResponse),
      );
    return true;
  });
});

async function refreshVaultSlotsInRuntime(): Promise<ExtensionAccountSlot[]> {
  const accountSlots = await listPublicAccountSlots();
  await updateRuntimeState((current) => ({
    ...current,
    accountSlots,
  }));
  return accountSlots;
}

async function bootstrap(): Promise<void> {
  try {
    await installPlatformDnrRules();
  } catch (error) {
    console.warn("[TrendPublish] Failed to install DNR rules:", error);
  }
  try {
    await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
  } catch {
    // Firefox / older Chromium fall back cleanly to popup.
  }
  await refreshVaultSlotsInRuntime();
  const settings = await getSettings();
  await reschedulePollAlarm(settings);
  if (settings.serverUrl && settings.pairingToken) {
    await syncWithServer({ allowAutoRun: false });
  }
}

async function reschedulePollAlarm(settings: ExtensionSettings): Promise<void> {
  await chrome.alarms.clear(POLL_ALARM_NAME);
  if (!settings.serverUrl || !settings.pairingToken) return;
  const periodInMinutes = Math.max(0.5, settings.pollIntervalSec / 60);
  await chrome.alarms.create(POLL_ALARM_NAME, {
    delayInMinutes: periodInMinutes,
    periodInMinutes,
  });
}

async function handleCommand(command: BackgroundCommand): Promise<BackgroundResponse> {
  switch (command.type) {
    case "GET_SNAPSHOT": {
      await refreshVaultSlotsInRuntime();
      const [settings, runtime, history] = await Promise.all([
        getSettings(),
        getRuntimeState(),
        getSyncHistory(),
      ]);
      return {
        ok: true,
        settings,
        runtime,
        history,
        extensionVersion: getExtensionVersion(),
      };
    }

    case "EXCHANGE_PAIRING_TICKET": {
      const exchanged = await exchangePairingTicket(command.serverUrl, command.ticket);
      const settings = await saveSettings({
        serverUrl: command.serverUrl,
        pairingToken: exchanged.pairingToken,
      });
      await reschedulePollAlarm(settings);
      await syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return {
        ok: true,
        settings,
        runtime,
        message: `已完成一键配对：${exchanged.nodeName}（服务端 v${exchanged.serverVersion}）`,
      };
    }

    case "TEST_CONNECTION": {
      const client = new TrendPublishServerClient({
        serverUrl: command.serverUrl,
        pairingToken: command.pairingToken,
      });
      const ping = await client.ping();
      return {
        ok: true,
        message: `连接成功：${ping.nodeName}（服务端 v${ping.serverVersion}，当前待发 ${ping.pendingCount} 条）`,
      };
    }

    case "SAVE_SETTINGS": {
      const settings = await saveSettings(command.patch);
      await reschedulePollAlarm(settings);
      if (settings.serverUrl && settings.pairingToken) {
        await syncWithServer({ allowAutoRun: false });
      } else {
        await updateRuntimeState((current) => ({
          ...current,
          connected: false,
          pendingDeliveries: [],
          lastError: undefined,
        }));
        await updateBadge(0);
      }
      const runtime = await getRuntimeState();
      return { ok: true, settings, runtime };
    }

    case "SYNC_NOW": {
      await syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return { ok: true, runtime };
    }

    case "CHECK_PLATFORMS": {
      await checkPlatforms(command.platform);
      const settings = await getSettings();
      if (settings.serverUrl && settings.pairingToken) {
        await syncWithServer({ allowAutoRun: false });
      }
      const runtime = await getRuntimeState();
      return { ok: true, runtime };
    }

    case "SCAN_AND_IMPORT_LOGGED_IN": {
      const targetDrivers = command.platforms?.length
        ? PLATFORM_DRIVERS.filter((driver) => command.platforms!.includes(driver.meta.id))
        : PLATFORM_DRIVERS;
      const existingSlots = await listPublicAccountSlots();
      const batch = await batchImportLoggedInAccounts(targetDrivers, existingSlots);
      await updateRuntimeState((current) => {
        const nextPlatforms = { ...current.platforms };
        for (const session of batch.sessions) {
          nextPlatforms[session.platform] = session;
        }
        return { ...current, platforms: nextPlatforms };
      });
      const allSlots = await refreshVaultSlotsInRuntime();
      const settings = await getSettings();
      let boundCount = 0;
      if (settings.serverUrl && settings.pairingToken) {
        await syncWithServer({ allowAutoRun: false });
        if (command.autoBind !== false && allSlots.length > 0) {
          const client = new TrendPublishServerClient({
            serverUrl: settings.serverUrl,
            pairingToken: settings.pairingToken,
          });
          const bindSlots = (batch.imported.length > 0 ? batch.imported : allSlots).map((slot) => ({
            slotId: slot.slotId,
            platform: slot.platform,
            ...(slot.label ? { label: slot.label } : {}),
            platformUserId: slot.platformUserId,
            username: slot.username,
          }));
          try {
            const bindRes = await client.autoBindAccounts(bindSlots);
            boundCount = bindRes.created.length;
          } catch {
            // Auto-bind is best-effort; vault import still succeeded locally.
          }
        }
      }
      const runtime = await getRuntimeState();
      const summary =
        batch.imported.length > 0
          ? `已加密导入 ${batch.imported.length} 个已登录平台至本机保险库${boundCount > 0 ? `，并在工作台自动绑定 ${boundCount} 个发布账号` : ""}`
          : boundCount > 0
            ? `保险库已有 ${allSlots.length} 个账号，已在工作台自动补全绑定 ${boundCount} 个发布账号`
            : batch.skipped > 0
              ? `扫描完成：已登录的 ${batch.skipped} 个平台均已在保险库中`
              : "扫描完成：当前浏览器未检测到已登录的创作者平台，请先登录目标平台或点击「+ 添加账号」";
      return {
        ok: true,
        runtime,
        importedCount: batch.imported.length,
        boundCount,
        message: summary,
      };
    }

    case "RUN_DELIVERY": {
      await executeDeliveryById(command.deliveryId);
      const [runtime, history] = await Promise.all([getRuntimeState(), getSyncHistory()]);
      return { ok: true, runtime, history };
    }

    case "RUN_ALL_PENDING": {
      await runAllPendingDeliveries();
      const [runtime, history] = await Promise.all([getRuntimeState(), getSyncHistory()]);
      return { ok: true, runtime, history };
    }

    case "CLEAR_HISTORY": {
      await clearSyncHistory();
      return { ok: true, history: [] };
    }

    case "CAPTURE_CURRENT_ACCOUNT": {
      const driver = getPlatformDriver(command.platform);
      if (!driver) {
        return { ok: false, error: `不支持的平台：${command.platform}` };
      }
      const account = await captureCurrentBrowserAccount(driver, command.label);
      await refreshVaultSlotsInRuntime();
      await syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return {
        ok: true,
        account,
        runtime,
        message: `已加密导入${driver.meta.shortName}账号「${account.username}」至本机隔离保险库`,
      };
    }

    case "START_ADD_ACCOUNT":
    case "START_RELOGIN_ACCOUNT": {
      const driver = getPlatformDriver(command.platform);
      if (!driver) {
        return { ok: false, error: `不支持的平台：${command.platform}` };
      }
      const account = await startGuidedLogin({
        driver,
        reloginSlotId: command.type === "START_RELOGIN_ACCOUNT" ? command.slotId : undefined,
        label: command.type === "START_ADD_ACCOUNT" ? command.label : undefined,
        onStateChange(activeLogin) {
          void updateRuntimeState((current) => ({
            ...current,
            activeLogin,
          }));
        },
      });
      await refreshVaultSlotsInRuntime();
      await syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return {
        ok: true,
        account,
        runtime,
        message: `已完成${driver.meta.shortName}账号「${account.username}」登录并加密存入保险库，主浏览器会话已还原`,
      };
    }

    case "CANCEL_LOGIN": {
      cancelGuidedLogin();
      await updateRuntimeState((current) => ({
        ...current,
        activeLogin: undefined,
      }));
      const runtime = await getRuntimeState();
      return { ok: true, runtime, message: "已取消引导登录" };
    }

    case "VERIFY_ACCOUNT_SLOT": {
      const driver = getPlatformDriver(command.platform);
      if (!driver) {
        return { ok: false, error: `不支持的平台：${command.platform}` };
      }
      try {
        const verified = await verifyVaultAccountSlot(driver, command.slotId);
        await refreshVaultSlotsInRuntime();
        await syncWithServer({ allowAutoRun: false });
        const runtime = await getRuntimeState();
        return {
          ok: true,
          account: verified,
          runtime,
          message: `账号「${verified.username}」登录态有效，已自动续期快照`,
        };
      } catch (error) {
        await refreshVaultSlotsInRuntime();
        throw error;
      }
    }

    case "DELETE_ACCOUNT_SLOT": {
      await deleteVaultSlot(command.slotId);
      await refreshVaultSlotsInRuntime();
      await syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return { ok: true, runtime, message: "已从本机保险库移除该账号槽位" };
    }

    case "CLIP_CURRENT_PAGE": {
      const settings = await getSettings();
      const client = new TrendPublishServerClient({
        serverUrl: settings.serverUrl,
        pairingToken: settings.pairingToken,
      });
      const clipped = await clipActiveTabToServer(client, {
        target: command.target,
        sourceId: command.sourceId,
        knowledgeBaseId: command.knowledgeBaseId,
      });
      return {
        ok: true,
        message:
          clipped.target === "source"
            ? `已剪藏《${clipped.title}》推入数据源「${clipped.sourceName}」，下次定时任务将自动消费`
            : `已剪藏《${clipped.title}》至知识库「${clipped.knowledgeBaseName}」`,
      };
    }
  }
}

async function checkPlatforms(
  targetPlatform?: ExtensionPlatformId,
): Promise<ExtensionPlatformSession[]> {
  const drivers = targetPlatform
    ? PLATFORM_DRIVERS.filter((driver) => driver.meta.id === targetPlatform)
    : PLATFORM_DRIVERS;
  const results = targetPlatform
    ? await Promise.all(drivers.map((driver) => driver.checkSession()))
    : await checkPlatformsWithCookiePreScreen(drivers);
  await updateRuntimeState((current) => {
    const nextPlatforms = { ...current.platforms };
    for (const session of results) {
      nextPlatforms[session.platform] = session;
    }
    return { ...current, platforms: nextPlatforms };
  });
  return results;
}

async function syncWithServer(options: { allowAutoRun: boolean }): Promise<void> {
  const settings = await getSettings();
  if (!settings.serverUrl || !settings.pairingToken) return;
  const client = new TrendPublishServerClient({
    serverUrl: settings.serverUrl,
    pairingToken: settings.pairingToken,
  });

  try {
    const ping = await client.ping();
    const stateBefore = await getRuntimeState();
    let platformList = Object.values(stateBefore.platforms).filter(
      (item): item is ExtensionPlatformSession => Boolean(item),
    );
    if (!platformList.length) {
      platformList = await checkPlatforms();
    }
    const accountSlots = await listPublicAccountSlots();
    await client.heartbeat({
      extensionVersion: getExtensionVersion(),
      platforms: platformList,
      accounts: accountSlots,
    });
    const pendingDeliveries = await client.listDeliveries("pending", 50);
    await updateRuntimeState((current) => ({
      ...current,
      connected: true,
      nodeName: ping.nodeName,
      connectionId: ping.connectionId,
      serverVersion: ping.serverVersion,
      lastError: undefined,
      lastSyncedAt: new Date().toISOString(),
      accountSlots,
      pendingDeliveries,
    }));
    await updateBadge(pendingDeliveries.length);

    // Process any live reverse-capture requests from the server (e.g. login-walled sources).
    void processPendingCaptures(client);

    if (options.allowAutoRun && settings.autoSync && pendingDeliveries.length > 0) {
      await runAllPendingDeliveries();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await updateRuntimeState((current) => ({
      ...current,
      connected: false,
      lastError: message,
    }));
  }
}

const capturesInFlight = new Set<string>();

async function processPendingCaptures(client: TrendPublishServerClient): Promise<void> {
  try {
    const captures = await client.listPendingCaptures(5);
    for (const capture of captures) {
      if (capturesInFlight.has(capture.id)) continue;
      capturesInFlight.add(capture.id);
      void (async () => {
        try {
          const result = await captureUrlInBackgroundTab(capture.url);
          await client.submitCaptureResult(capture.id, {
            status: "succeeded",
            result,
          });
        } catch (error) {
          await client
            .submitCaptureResult(capture.id, {
              status: "failed",
              error: error instanceof Error ? error.message : String(error),
            })
            .catch(() => undefined);
        } finally {
          capturesInFlight.delete(capture.id);
        }
      })();
    }
  } catch {
    // Best-effort polling; ignore if server is temporarily unavailable.
  }
}

async function runAllPendingDeliveries(): Promise<void> {
  if (executionInFlight) return;
  const state = await getRuntimeState();
  const queue = state.pendingDeliveries.filter(
    (item) => item.status === ExtensionDeliveryStatus.Pending,
  );
  for (const delivery of queue) {
    await executeDelivery(delivery);
  }
}

async function executeDeliveryById(deliveryId: string): Promise<void> {
  if (executionInFlight) {
    throw new Error("当前已有同步任务正在执行，请稍候完成");
  }
  const state = await getRuntimeState();
  let delivery = state.pendingDeliveries.find((item) => item.id === deliveryId);
  if (!delivery) {
    const settings = await getSettings();
    const client = new TrendPublishServerClient({
      serverUrl: settings.serverUrl,
      pairingToken: settings.pairingToken,
    });
    const refreshed = await client.listDeliveries("pending", 50);
    delivery = refreshed.find((item) => item.id === deliveryId);
  }
  if (!delivery) {
    throw new Error("未找到对应的待发任务（可能已完成或被取消）");
  }
  await executeDelivery(delivery);
}

async function executeDelivery(delivery: ExtensionDeliveryRecord): Promise<void> {
  if (executionInFlight) return;
  executionInFlight = true;
  const startedAtMs = Date.now();
  const settings = await getSettings();
  const client = new TrendPublishServerClient({
    serverUrl: settings.serverUrl,
    pairingToken: settings.pairingToken,
  });

  const driver = getPlatformDriver(delivery.channel);
  const reportProgress = (stepLabel: string, progress: number) => {
    void updateRuntimeState((current) => ({
      ...current,
      activeExecution: {
        deliveryId: delivery.id,
        channel: delivery.channel,
        title: delivery.payload.title,
        stepLabel,
        progress,
        startedAt: new Date(startedAtMs).toISOString(),
      },
    }));
  };

  try {
    if (!driver) {
      throw new PlatformDriverError("UNKNOWN", `扩展暂不支持渠道：${delivery.channel}`);
    }
    reportProgress("签收服务端任务…", 5);
    const claimed = await client.claimDelivery(delivery.id);

    const result = await withIsolatedAccountSlot({
      driver,
      targetAccount: claimed.payload.targetAccount,
      onProgress: reportProgress,
      run: async () =>
        await driver.publish({
          deliveryId: claimed.id,
          payload: claimed.payload,
          draftOnly: settings.draftOnlyOverride || claimed.payload.draftOnly,
          reportProgress,
          async loadAsset(assetId) {
            const assetMeta = claimed.payload.assets.find((item) => item.id === assetId);
            if (!assetMeta) {
              throw new PlatformDriverError("ASSET_ERROR", `未找到资产 ${assetId}`);
            }
            const fetched = await client.fetchAsset(claimed.id, assetId);
            return {
              ...assetMeta,
              bytes: fetched.bytes,
              mimeType: fetched.mimeType || assetMeta.mimeType,
            };
          },
        }),
    });

    reportProgress("回传发布回执…", 95);
    await client.submitReceipt(claimed.id, {
      status: "succeeded",
      externalId: result.externalId,
      url: result.url,
      message: result.message,
      stage: result.stage,
    });

    await appendSyncHistory({
      id: `${claimed.id}:${Date.now()}`,
      deliveryId: claimed.id,
      channel: claimed.channel,
      title: claimed.payload.title,
      status: "succeeded",
      url: result.url,
      externalId: result.externalId,
      stage: result.stage,
      message: result.message,
      durationMs: Date.now() - startedAtMs,
      completedAt: new Date().toISOString(),
    });

    if (settings.desktopNotifications) {
      notifyUser(`${driver.meta.name}同步成功`, `《${claimed.payload.title}》${result.message}`);
    }
  } catch (error) {
    const errorCode = error instanceof PlatformDriverError ? error.code : "UNKNOWN";
    const message = error instanceof Error ? error.message : String(error);
    try {
      await client.submitReceipt(delivery.id, {
        status: "failed",
        message,
        errorCode,
      });
    } catch {
      // Best-effort receipt reporting when server is unreachable.
    }
    await appendSyncHistory({
      id: `${delivery.id}:${Date.now()}`,
      deliveryId: delivery.id,
      channel: delivery.channel,
      title: delivery.payload.title,
      status: "failed",
      message,
      errorCode,
      durationMs: Date.now() - startedAtMs,
      completedAt: new Date().toISOString(),
    });
    if (settings.desktopNotifications) {
      notifyUser(
        `${driver?.meta.name ?? delivery.channel}同步失败`,
        `《${delivery.payload.title}》：${message}`,
      );
    }
  } finally {
    executionInFlight = false;
    await refreshVaultSlotsInRuntime();
    await updateRuntimeState((current) => ({
      ...current,
      activeExecution: undefined,
    }));
    await syncWithServer({ allowAutoRun: false });
  }
}

async function updateBadge(pendingCount: number): Promise<void> {
  try {
    await chrome.action.setBadgeText({
      text: pendingCount > 0 ? String(Math.min(pendingCount, 99)) : "",
    });
    if (pendingCount > 0) {
      await chrome.action.setBadgeBackgroundColor({ color: "#e85f35" });
    }
  } catch {
    // Ignore when action API is unavailable in test environments.
  }
}

function notifyUser(title: string, message: string): void {
  try {
    void chrome.notifications?.create({
      type: "basic",
      iconUrl: chrome.runtime.getURL("icon/128.png"),
      title,
      message,
    });
  } catch {
    // Ignore notification permission issues.
  }
}
