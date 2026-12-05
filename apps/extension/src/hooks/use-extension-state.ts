import { useCallback, useEffect, useState } from "react";
import type { ExtensionPlatformId } from "@trendpublish/contracts";
import { sendBackgroundCommand } from "../lib/messages.ts";
import {
  DEFAULT_RUNTIME_STATE,
  DEFAULT_SETTINGS,
  getRuntimeState,
  getSettings,
  getSyncHistory,
  subscribeStorageChanges,
  type ExtensionRuntimeState,
  type ExtensionSettings,
  type SyncHistoryEntry,
} from "../lib/storage.ts";

export function useExtensionState() {
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [runtime, setRuntime] = useState<ExtensionRuntimeState>(DEFAULT_RUNTIME_STATE);
  const [history, setHistory] = useState<SyncHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([getSettings(), getRuntimeState(), getSyncHistory()]).then(
      ([initialSettings, initialRuntime, initialHistory]) => {
        if (!active) return;
        setSettings(initialSettings);
        setRuntime(initialRuntime);
        setHistory(initialHistory);
        setLoading(false);
      },
    );
    const unsubscribe = subscribeStorageChanges({
      onSettings: setSettings,
      onRuntime: setRuntime,
      onHistory: setHistory,
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const runAction = useCallback(
    async (
      actionKey: string,
      command: Parameters<typeof sendBackgroundCommand>[0],
    ): Promise<boolean> => {
      setBusyAction(actionKey);
      setBannerError(null);
      setBannerNotice(null);
      const res = await sendBackgroundCommand(command);
      setBusyAction(null);
      if (!res.ok) {
        setBannerError(res.error);
        return false;
      }
      if (res.message) {
        setBannerNotice(res.message);
      }
      return true;
    },
    [],
  );

  const syncNow = useCallback(() => runAction("sync", { type: "SYNC_NOW" }), [runAction]);

  const checkPlatforms = useCallback(
    (platform?: ExtensionPlatformId) =>
      runAction(platform ? `check:${platform}` : "check-all", {
        type: "CHECK_PLATFORMS",
        platform,
      }),
    [runAction],
  );

  const runDelivery = useCallback(
    (deliveryId: string) => runAction(`run:${deliveryId}`, { type: "RUN_DELIVERY", deliveryId }),
    [runAction],
  );

  const runAllPending = useCallback(
    () => runAction("run-all", { type: "RUN_ALL_PENDING" }),
    [runAction],
  );

  const clearHistory = useCallback(async () => {
    const ok = await runAction("clear-history", { type: "CLEAR_HISTORY" });
    if (ok) setHistory([]);
  }, [runAction]);

  const saveConfig = useCallback(
    (patch: Partial<ExtensionSettings>) =>
      runAction("save-settings", { type: "SAVE_SETTINGS", patch }),
    [runAction],
  );

  const testConnection = useCallback(async (serverUrl: string, pairingToken: string) => {
    return await sendBackgroundCommand({
      type: "TEST_CONNECTION",
      serverUrl,
      pairingToken,
    });
  }, []);

  const exchangePairingTicket = useCallback(
    (serverUrl: string, ticket: string) =>
      runAction("pair-ticket", { type: "EXCHANGE_PAIRING_TICKET", serverUrl, ticket }),
    [runAction],
  );

  const scanAndImportLoggedIn = useCallback(
    (platforms?: ExtensionPlatformId[]) =>
      runAction("scan-import", { type: "SCAN_AND_IMPORT_LOGGED_IN", platforms, autoBind: true }),
    [runAction],
  );

  const captureCurrentAccount = useCallback(
    (platform: ExtensionPlatformId, label?: string) =>
      runAction(`capture:${platform}`, { type: "CAPTURE_CURRENT_ACCOUNT", platform, label }),
    [runAction],
  );

  const startAddAccount = useCallback(
    (platform: ExtensionPlatformId, label?: string) =>
      runAction(`login:${platform}`, { type: "START_ADD_ACCOUNT", platform, label }),
    [runAction],
  );

  const startReloginAccount = useCallback(
    (platform: ExtensionPlatformId, slotId: string) =>
      runAction(`relogin:${slotId}`, { type: "START_RELOGIN_ACCOUNT", platform, slotId }),
    [runAction],
  );

  const cancelLogin = useCallback(
    () => runAction("cancel-login", { type: "CANCEL_LOGIN" }),
    [runAction],
  );

  const verifyAccountSlot = useCallback(
    (platform: ExtensionPlatformId, slotId: string) =>
      runAction(`verify:${slotId}`, { type: "VERIFY_ACCOUNT_SLOT", platform, slotId }),
    [runAction],
  );

  const deleteAccountSlot = useCallback(
    (slotId: string) => runAction(`delete:${slotId}`, { type: "DELETE_ACCOUNT_SLOT", slotId }),
    [runAction],
  );

  const clipCurrentPage = useCallback(
    (options?: {
      target?: "source" | "knowledge-base";
      sourceId?: string;
      knowledgeBaseId?: string;
    }) =>
      runAction("clip-page", {
        type: "CLIP_CURRENT_PAGE",
        target: options?.target ?? "source",
        sourceId: options?.sourceId,
        knowledgeBaseId: options?.knowledgeBaseId,
      }),
    [runAction],
  );

  return {
    settings,
    runtime,
    history,
    loading,
    busyAction,
    bannerError,
    bannerNotice,
    setBannerError,
    setBannerNotice,
    syncNow,
    checkPlatforms,
    runDelivery,
    runAllPending,
    clearHistory,
    saveConfig,
    testConnection,
    exchangePairingTicket,
    scanAndImportLoggedIn,
    captureCurrentAccount,
    startAddAccount,
    startReloginAccount,
    cancelLogin,
    verifyAccountSlot,
    deleteAccountSlot,
    clipCurrentPage,
  };
}
