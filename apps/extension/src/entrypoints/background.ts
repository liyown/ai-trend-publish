import {
  ExtensionDeliveryStatus,
  type ExtensionAccountSlot,
  type ExtensionDeliveryRecord,
  type ExtensionPlatformId,
  type ExtensionPlatformSession,
} from "@trendpublish/contracts";
import { getPlatformDriver, PLATFORM_DRIVERS, PlatformDriverError } from "../drivers/index.ts";
import { t } from "../i18n/index.ts";
import { validateLoopbackServerUrl } from "../lib/dashboard-origin.ts";
import { executeDeliveryWithReceipts } from "../lib/delivery-execution.ts";
import { installPlatformDnrRules } from "../lib/dnr.ts";
import {
  batchImportLoggedInAccounts,
  cancelGuidedLogin,
  captureCurrentBrowserAccount,
  checkPlatformsWithCookiePreScreen,
  startGuidedLogin,
  verifyVaultAccountSlot,
} from "../lib/login-manager.ts";
import { verifyBackgroundMessageSender } from "../lib/message-security.ts";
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

  chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
    const command = rawMessage as BackgroundCommand;
    void (async () => {
      const settings = await getSettings();
      const senderCheck = verifyBackgroundMessageSender(command, sender, chrome.runtime.id, {
        serverUrl: settings.serverUrl,
      });
      if (!senderCheck.ok) {
        return { ok: false, error: senderCheck.error } satisfies BackgroundResponse;
      }
      return await handleCommand(command);
    })()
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
      const currentSettings = await getSettings();
      const serverCheck = validateLoopbackServerUrl(command.serverUrl, currentSettings.serverUrl);
      if (!serverCheck.ok) {
        return { ok: false, error: t("bg.pairOriginCheckFailed") };
      }
      const exchanged = await exchangePairingTicket(serverCheck.origin, command.ticket);
      const settings = await saveSettings({
        serverUrl: serverCheck.origin,
        pairingToken: exchanged.pairingToken,
      });
      await reschedulePollAlarm(settings);
      // Complete initial heartbeat immediately without blocking pairing on 20 platform probes,
      // then run full platform session probing asynchronously in the background.
      await syncWithServer({ allowAutoRun: false, skipPlatformProbe: true });
      void syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return {
        ok: true,
        settings,
        runtime,
        message: t("bg.pairedOneClick", {
          nodeName: exchanged.nodeName,
          serverVersion: exchanged.serverVersion,
        }),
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
        message: t("bg.connectionOk", {
          nodeName: ping.nodeName,
          serverVersion: ping.serverVersion,
          pendingCount: ping.pendingCount,
        }),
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
          ? boundCount > 0
            ? t("bg.importedAndBound", { imported: batch.imported.length, bound: boundCount })
            : t("bg.imported", { imported: batch.imported.length })
          : boundCount > 0
            ? t("bg.vaultBound", { total: allSlots.length, bound: boundCount })
            : batch.skipped > 0
              ? t("bg.scanAllInVault", { skipped: batch.skipped })
              : t("bg.scanNoneFound");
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
        return { ok: false, error: t("bg.unsupportedPlatform", { platform: command.platform }) };
      }
      const account = await captureCurrentBrowserAccount(driver, command.label);
      await refreshVaultSlotsInRuntime();
      await syncWithServer({ allowAutoRun: false });
      const runtime = await getRuntimeState();
      return {
        ok: true,
        account,
        runtime,
        message: t("bg.accountCaptured", {
          platform: driver.meta.shortName,
          username: account.username,
        }),
      };
    }

    case "START_ADD_ACCOUNT":
    case "START_RELOGIN_ACCOUNT": {
      const driver = getPlatformDriver(command.platform);
      if (!driver) {
        return { ok: false, error: t("bg.unsupportedPlatform", { platform: command.platform }) };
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
        message: t("bg.guidedLoginDone", {
          platform: driver.meta.shortName,
          username: account.username,
        }),
      };
    }

    case "CANCEL_LOGIN": {
      cancelGuidedLogin();
      await updateRuntimeState((current) => ({
        ...current,
        activeLogin: undefined,
      }));
      const runtime = await getRuntimeState();
      return { ok: true, runtime, message: t("bg.guidedLoginCancelled") };
    }

    case "VERIFY_ACCOUNT_SLOT": {
      const driver = getPlatformDriver(command.platform);
      if (!driver) {
        return { ok: false, error: t("bg.unsupportedPlatform", { platform: command.platform }) };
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
          message: t("bg.slotVerified", { username: verified.username }),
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
      return { ok: true, runtime, message: t("bg.slotRemoved") };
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
            ? t("bg.clippedToSource", {
                title: clipped.title,
                sourceName: clipped.sourceName ?? "",
              })
            : t("bg.clippedToKb", {
                title: clipped.title,
                knowledgeBaseName: clipped.knowledgeBaseName ?? "",
              }),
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

async function syncWithServer(options: {
  allowAutoRun: boolean;
  skipPlatformProbe?: boolean;
}): Promise<void> {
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
    if (!platformList.length && !options.skipPlatformProbe) {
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
    throw new Error(t("bg.syncInFlight"));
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
    throw new Error(t("bg.deliveryNotFound"));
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
      const error = new PlatformDriverError(
        "UNKNOWN",
        t("bg.unsupportedChannel", { channel: delivery.channel }),
      );
      await recordDeliveryFailure(delivery, undefined, error, "UNKNOWN", startedAtMs, settings);
      return;
    }
    reportProgress(t("bg.progressClaim"), 5);
    const outcome = await executeDeliveryWithReceipts({
      delivery,
      client,
      onReceipt: () => reportProgress(t("bg.progressReceipt"), 95),
      publish: async (claimed) =>
        await withIsolatedAccountSlot({
          driver,
          targetAccount: claimed.payload.targetAccount,
          onProgress: reportProgress,
          run: async (verifiedSession) =>
            await driver.publish({
              verifiedSession,
              deliveryId: claimed.id,
              payload: claimed.payload,
              draftOnly: settings.draftOnlyOverride || claimed.payload.draftOnly,
              reportProgress,
              async loadAsset(assetId) {
                const assetMeta = claimed.payload.assets.find((item) => item.id === assetId);
                if (!assetMeta) {
                  throw new PlatformDriverError("ASSET_ERROR", t("bg.assetNotFound", { assetId }));
                }
                const fetched = await client.fetchAsset(claimed.id, assetId);
                return {
                  ...assetMeta,
                  bytes: fetched.bytes,
                  mimeType: fetched.mimeType || assetMeta.mimeType,
                };
              },
            }),
        }),
    });

    if (!outcome.ok) {
      await recordDeliveryFailure(
        delivery,
        driver,
        outcome.error,
        outcome.errorCode,
        startedAtMs,
        settings,
      );
      return;
    }

    const { claimed, result, receiptError } = outcome;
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
      notifyUser(
        t("bg.notifySuccessTitle", { platform: driver.meta.name }),
        t("bg.notifySuccessBody", { title: claimed.payload.title, message: result.message }),
      );
    }
    if (receiptError) {
      // Publishing succeeded locally; never send a contradicting failed receipt. The server
      // reconciles the still-claimed delivery instead.
      console.warn("[TrendPublish] Failed to report success receipt:", receiptError);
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

async function recordDeliveryFailure(
  delivery: ExtensionDeliveryRecord,
  driver: ReturnType<typeof getPlatformDriver>,
  error: unknown,
  errorCode: string,
  startedAtMs: number,
  settings: ExtensionSettings,
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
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
      t("bg.notifyFailureTitle", { platform: driver?.meta.name ?? delivery.channel }),
      t("bg.notifyFailureBody", { title: delivery.payload.title, message }),
    );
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
