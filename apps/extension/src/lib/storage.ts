import type {
  ExtensionAccountSlot,
  ExtensionDeliveryRecord,
  ExtensionPlatformId,
  ExtensionPlatformSession,
} from "@trendpublish/contracts";
import type { ActiveLoginState } from "./login-manager.ts";

export interface ExtensionSettings {
  serverUrl: string;
  pairingToken: string;
  autoSync: boolean;
  pollIntervalSec: number;
  draftOnlyOverride: boolean;
  desktopNotifications: boolean;
}

export interface SyncHistoryEntry {
  id: string;
  deliveryId: string;
  channel: string;
  title: string;
  status: "succeeded" | "failed";
  url?: string;
  externalId?: string;
  stage?: "draft" | "published";
  message?: string;
  errorCode?: string;
  durationMs: number;
  completedAt: string;
}

export interface ActiveExecutionState {
  deliveryId: string;
  channel: string;
  title: string;
  stepLabel: string;
  progress: number;
  startedAt: string;
}

export interface ExtensionRuntimeState {
  connected: boolean;
  nodeName?: string;
  connectionId?: string;
  serverVersion?: string;
  lastError?: string;
  lastSyncedAt?: string;
  platforms: Partial<Record<ExtensionPlatformId, ExtensionPlatformSession>>;
  accountSlots: ExtensionAccountSlot[];
  activeLogin?: ActiveLoginState;
  pendingDeliveries: ExtensionDeliveryRecord[];
  activeExecution?: ActiveExecutionState;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  serverUrl: "http://127.0.0.1:53683",
  pairingToken: "",
  autoSync: true,
  pollIntervalSec: 30,
  draftOnlyOverride: true,
  desktopNotifications: true,
};

export const DEFAULT_RUNTIME_STATE: ExtensionRuntimeState = {
  connected: false,
  platforms: {},
  accountSlots: [],
  pendingDeliveries: [],
};

const KEYS = {
  settings: "tp_settings_v1",
  runtime: "tp_runtime_v1",
  history: "tp_history_v1",
} as const;

const MAX_HISTORY_ITEMS = 100;

// Serializes all read-modify-write mutations on chrome.storage.local so concurrent sync ticks,
// message handlers and delivery progress updates cannot overwrite each other's changes.
let storageTail: Promise<unknown> = Promise.resolve();

function withStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = storageTail.catch(() => undefined).then(fn);
  storageTail = next.catch(() => undefined);
  return next;
}

export async function getSettings(): Promise<ExtensionSettings> {
  const data = await chrome.storage.local.get(KEYS.settings);
  const stored = data[KEYS.settings] as Partial<ExtensionSettings> | undefined;
  const merged = { ...DEFAULT_SETTINGS, ...stored };
  merged.pollIntervalSec = Math.min(300, Math.max(30, Math.round(merged.pollIntervalSec || 30)));
  return merged;
}

export async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  return withStorageLock(async () => {
    const next = { ...(await getSettings()), ...patch };
    next.serverUrl = normalizeServerUrl(next.serverUrl);
    next.pairingToken = next.pairingToken.trim();
    next.pollIntervalSec = Math.min(300, Math.max(30, Math.round(next.pollIntervalSec || 30)));
    await chrome.storage.local.set({ [KEYS.settings]: next });
    return next;
  });
}

export async function getRuntimeState(): Promise<ExtensionRuntimeState> {
  const data = await chrome.storage.local.get(KEYS.runtime);
  const stored = data[KEYS.runtime] as Partial<ExtensionRuntimeState> | undefined;
  return {
    ...DEFAULT_RUNTIME_STATE,
    ...stored,
    platforms: stored?.platforms ?? {},
    accountSlots: Array.isArray(stored?.accountSlots) ? stored.accountSlots : [],
    pendingDeliveries: stored?.pendingDeliveries ?? [],
  };
}

export async function updateRuntimeState(
  updater: (current: ExtensionRuntimeState) => ExtensionRuntimeState,
): Promise<ExtensionRuntimeState> {
  return withStorageLock(async () => {
    const current = await getRuntimeState();
    const next = updater(current);
    await chrome.storage.local.set({ [KEYS.runtime]: next });
    return next;
  });
}

export async function getSyncHistory(): Promise<SyncHistoryEntry[]> {
  const data = await chrome.storage.local.get(KEYS.history);
  return Array.isArray(data[KEYS.history]) ? (data[KEYS.history] as SyncHistoryEntry[]) : [];
}

export async function appendSyncHistory(entry: SyncHistoryEntry): Promise<SyncHistoryEntry[]> {
  return withStorageLock(async () => {
    const current = await getSyncHistory();
    const next = [entry, ...current.filter((item) => item.id !== entry.id)].slice(
      0,
      MAX_HISTORY_ITEMS,
    );
    await chrome.storage.local.set({ [KEYS.history]: next });
    return next;
  });
}

export async function clearSyncHistory(): Promise<void> {
  await withStorageLock(async () => {
    await chrome.storage.local.set({ [KEYS.history]: [] });
  });
}

export function subscribeStorageChanges(callbacks: {
  onSettings?(settings: ExtensionSettings): void;
  onRuntime?(state: ExtensionRuntimeState): void;
  onHistory?(history: SyncHistoryEntry[]): void;
}): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== "local") return;
    const settingsChange = changes[KEYS.settings];
    if (settingsChange?.newValue && callbacks.onSettings) {
      callbacks.onSettings({
        ...DEFAULT_SETTINGS,
        ...(settingsChange.newValue as Partial<ExtensionSettings>),
      });
    }
    const runtimeChange = changes[KEYS.runtime];
    if (runtimeChange?.newValue && callbacks.onRuntime) {
      const next = runtimeChange.newValue as Partial<ExtensionRuntimeState>;
      callbacks.onRuntime({
        ...DEFAULT_RUNTIME_STATE,
        ...next,
        platforms: next.platforms ?? {},
        accountSlots: Array.isArray(next.accountSlots) ? next.accountSlots : [],
        pendingDeliveries: next.pendingDeliveries ?? [],
      });
    }
    const historyChange = changes[KEYS.history];
    if (historyChange?.newValue && callbacks.onHistory) {
      callbacks.onHistory(historyChange.newValue as SyncHistoryEntry[]);
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export function normalizeServerUrl(value: string): string {
  return value.trim().replace(/\/+$/, "");
}
