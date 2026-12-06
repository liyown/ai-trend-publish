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
  const tabId = await openPlatformTab(url, options.active);
  await waitForTabComplete(tabId, options.timeoutMs ?? 25_000);
  // Legacy callers may switch composer modes before checking their input selectors.
  await delay(1200);
  return await chrome.tabs.get(tabId);
}

export async function openPlatformTab(url: string, active = false): Promise<number> {
  const { id } = await chrome.tabs.create({ url, active });
  if (id === undefined) throw new Error(t("lib.platformTabFailed"));
  return id;
}

export async function waitForTabComplete(tabId: number, timeoutMs = 25_000): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const finish = (error?: unknown) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (error !== undefined) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error(t("lib.editorLoadTimeout"))), timeoutMs);
    const onUpdated = (updatedTabId: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (updatedTabId === tabId && change.status === "complete") finish();
    };
    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) finish(new Error(t("lib.tabClosedEarly")));
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    // Register first so a fast redirect cannot complete between the read and subscription.
    void chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") finish();
    }, finish);
  });
}

export class DocumentChangedError extends Error {}

export function isDocumentChanged(error: unknown): boolean {
  if (error instanceof DocumentChangedError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return [
    /frame (?:with id \d+ )?(?:was removed|does not exist|(?:was )?not found)/i,
    /no (?:frame|document) with id/i,
    /document (?:was (?:unloaded|removed)|with id .* (?:not found|does not exist))/i,
    /context (?:was )?(?:invalidated|destroyed)|cannot find context with specified id/i,
    /(?:tab|page) (?:was )?navigat/i,
  ].some((pattern) => pattern.test(message));
}

export function isTabClosed(error: unknown): boolean {
  return /no tab with id|invalid tab id/i.test(
    error instanceof Error ? error.message : String(error),
  );
}

export async function injectIntoDocument<TArgs extends unknown[], TResult>(
  target: chrome.scripting.InjectionTarget,
  func: (...args: TArgs) => TResult | Promise<TResult>,
  args: TArgs,
): Promise<{ result: TResult; target: chrome.scripting.InjectionTarget }> {
  const [injection] = await chrome.scripting.executeScript({ target, func, args });
  if (!injection || injection.result === undefined) {
    throw new DocumentChangedError(t("lib.scriptNoResult"));
  }
  return {
    result: injection.result as TResult,
    target: {
      tabId: target.tabId,
      ...(injection.documentId
        ? { documentIds: [injection.documentId] }
        : { frameIds: [injection.frameId] }),
    },
  };
}

export async function executeInTab<TArgs extends unknown[], TResult>(
  tabId: number,
  func: (...args: TArgs) => TResult | Promise<TResult>,
  args: TArgs,
): Promise<TResult> {
  return (await injectIntoDocument({ tabId }, func, args)).result;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
