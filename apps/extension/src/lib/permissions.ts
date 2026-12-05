export interface OriginPermissionResult {
  ok: boolean;
  originPattern?: string;
  error?: string;
}

export function getExtensionVersion(fallback = "1.1.0"): string {
  try {
    const version = chrome.runtime?.getManifest?.()?.version?.trim();
    return version || fallback;
  } catch {
    return fallback;
  }
}

export function toOriginPattern(urlString: string): string | null {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    // Chromium match patterns forbid port numbers (e.g. :53683); always use hostname.
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}

export async function ensureOriginPermissionForUrl(
  urlString: string,
  permissionsApi: Pick<typeof chrome.permissions, "contains" | "request"> | undefined = globalThis
    .chrome?.permissions,
): Promise<OriginPermissionResult> {
  const originPattern = toOriginPattern(urlString);
  if (!originPattern) {
    return {
      ok: false,
      error: "仅支持剪藏 http:// 或 https:// 网页，请先切换到目标网页标签页",
    };
  }
  if (!permissionsApi?.contains || !permissionsApi?.request) {
    return { ok: true, originPattern };
  }
  try {
    const alreadyGranted = await permissionsApi.contains({ origins: [originPattern] });
    if (alreadyGranted) {
      return { ok: true, originPattern };
    }
    const granted = await permissionsApi.request({ origins: [originPattern] });
    if (!granted) {
      return {
        ok: false,
        originPattern,
        error: "未授予当前网页访问权限，已取消剪藏（点击剪藏并允许权限后即可提取正文）",
      };
    }
    return { ok: true, originPattern };
  } catch (error) {
    return {
      ok: false,
      originPattern,
      error: `申请网页访问权限失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function queryActiveTab(
  tabsApi: Pick<typeof chrome.tabs, "query"> | undefined = globalThis.chrome?.tabs,
): Promise<chrome.tabs.Tab | undefined> {
  if (!tabsApi?.query) return undefined;
  const [current] = await tabsApi.query({ active: true, currentWindow: true });
  if (current?.url && /^https?:\/\//i.test(current.url)) {
    return current;
  }
  const [lastFocused] = await tabsApi.query({ active: true, lastFocusedWindow: true });
  if (lastFocused?.url && /^https?:\/\//i.test(lastFocused.url)) {
    return lastFocused;
  }
  return current ?? lastFocused;
}

export async function ensureActiveTabOriginPermission(
  tabsApi: Pick<typeof chrome.tabs, "query"> | undefined = globalThis.chrome?.tabs,
  permissionsApi: Pick<typeof chrome.permissions, "contains" | "request"> | undefined = globalThis
    .chrome?.permissions,
): Promise<OriginPermissionResult> {
  if (!tabsApi?.query) {
    return { ok: true };
  }
  const activeTab = await queryActiveTab(tabsApi);
  if (!activeTab?.url) {
    return {
      ok: false,
      error: "请先切换到需要剪藏的网页标签页（仅支持 http/https 页面）",
    };
  }
  return await ensureOriginPermissionForUrl(activeTab.url, permissionsApi);
}
