import { t } from "../i18n/index.ts";

export interface SerializedFileAsset {
  filename: string;
  mimeType: string;
  base64: string;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function openAndWaitForTab(
  url: string,
  options: { active?: boolean; timeoutMs?: number } = {},
): Promise<chrome.tabs.Tab> {
  const tab = await chrome.tabs.create({
    url,
    active: options.active ?? false,
  });
  const tabId = tab.id;
  if (tabId === undefined) {
    throw new Error(t("lib.platformTabFailed"));
  }
  await waitForTabComplete(tabId, options.timeoutMs ?? 25_000);
  // Allow client-side SPA frameworks (React/Vue/ProseMirror) a brief settle window.
  await delay(1200);
  return await chrome.tabs.get(tabId);
}

export async function waitForTabComplete(tabId: number, timeoutMs = 25_000): Promise<void> {
  const current = await chrome.tabs.get(tabId);
  if (current.status === "complete") return;

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      reject(new Error(t("lib.editorLoadTimeout")));
    }, timeoutMs);

    const onUpdated = (updatedTabId: number, changeInfo: chrome.tabs.OnUpdatedInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        resolve();
      }
    };

    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        chrome.tabs.onRemoved.removeListener(onRemoved);
        reject(new Error(t("lib.tabClosedEarly")));
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
  });
}

export async function executeInTab<TArgs extends unknown[], TResult>(
  tabId: number,
  func: (...args: TArgs) => TResult | Promise<TResult>,
  args: TArgs,
): Promise<TResult> {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args,
  });
  const first = results[0];
  if (!first) {
    throw new Error(t("lib.scriptNoResult"));
  }
  return first.result as TResult;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
