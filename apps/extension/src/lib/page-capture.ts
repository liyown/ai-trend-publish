import type { ExtensionCaptureResult, ExtensionClipResponse } from "@trendpublish/contracts";
import type { TrendPublishServerClient } from "./server-client.ts";
import { executeInTab, openAndWaitForTab } from "./tab-injector.ts";

/**
 * Extracts clean title, author, publish timestamp, and readable article text from a live browser tab.
 * Works across login-walled pages (WeChat MP, X/Twitter, Xiaohongshu, Jike, Zhihu, Substack, etc.).
 */
export async function extractArticleFromTab(tabId: number): Promise<ExtensionCaptureResult> {
  const result = await executeInTab(tabId, () => {
    const readMeta = (keys: string[]): string | undefined => {
      for (const key of keys) {
        const el =
          document.querySelector<HTMLMetaElement>(`meta[property="${key}"]`) ??
          document.querySelector<HTMLMetaElement>(`meta[name="${key}"]`);
        const content = el?.content?.trim();
        if (content) return content;
      }
      return undefined;
    };

    const title =
      readMeta(["og:title", "twitter:title"]) ||
      document.querySelector<HTMLElement>("#activity-name, h1")?.textContent?.trim() ||
      document.title.trim() ||
      window.location.href;

    const author =
      readMeta(["author", "article:author"]) ||
      document
        .querySelector<HTMLElement>("#js_name, .author-name, [rel='author']")
        ?.textContent?.trim() ||
      undefined;

    const publishedAt =
      readMeta(["article:published_time", "og:published_time", "pubdate"]) ||
      document.querySelector<HTMLTimeElement>("time[datetime]")?.dateTime ||
      undefined;

    const siteName = readMeta(["og:site_name"]) || window.location.hostname;
    const excerpt = readMeta(["description", "og:description"]);

    // Platform-specific high-precision selectors before falling back to semantic <article>/<main>.
    const containerSelectors = [
      "#js_content", // WeChat Official Account article
      ".RichText.ztext", // Zhihu
      ".markdown-body", // Juejin / GitHub / blogs
      ".note-content", // Xiaohongshu
      "[data-testid='primaryColumn']", // X / Twitter
      "article",
      "main",
      "[role='main']",
    ];

    let container: HTMLElement | null = null;
    for (const selector of containerSelectors) {
      const candidate = document.querySelector<HTMLElement>(selector);
      if (candidate && (candidate.innerText?.trim().length ?? 0) >= 80) {
        container = candidate;
        break;
      }
    }
    const root = container ?? document.body;
    const clone = root.cloneNode(true) as HTMLElement;
    for (const noise of clone.querySelectorAll(
      "script, style, noscript, nav, footer, header, aside, button, form, svg, iframe",
    )) {
      noise.remove();
    }
    const content = (clone.innerText || clone.textContent || "")
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 150_000);

    return {
      title,
      content,
      url: window.location.href,
      ...(author ? { author } : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(excerpt ? { excerpt } : {}),
      ...(siteName ? { siteName } : {}),
    };
  }, []);

  if (!result?.content?.trim()) {
    throw new Error("未能从当前页面提取到有效正文内容");
  }
  return result;
}

export async function captureUrlInBackgroundTab(url: string): Promise<ExtensionCaptureResult> {
  const tab = await openAndWaitForTab(url, { active: false, timeoutMs: 20_000 });
  const tabId = tab.id;
  if (tabId === undefined) {
    throw new Error("未能创建后台采集标签页");
  }
  try {
    return await extractArticleFromTab(tabId);
  } finally {
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Tab may already be closed.
    }
  }
}

export async function clipActiveTabToServer(
  client: TrendPublishServerClient,
  options: {
    target?: "source" | "knowledge-base";
    sourceId?: string;
    knowledgeBaseId?: string;
  } = {},
): Promise<ExtensionClipResponse & { title: string }> {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!activeTab?.id || !activeTab.url || !/^https?:\/\//i.test(activeTab.url)) {
    throw new Error("请先切换到需要剪藏的网页标签页（仅支持 http/https 页面）");
  }
  const article = await extractArticleFromTab(activeTab.id);
  const res = await client.clipPage({
    url: article.url,
    title: article.title,
    content: article.content,
    target: options.target ?? (options.knowledgeBaseId ? "knowledge-base" : "source"),
    ...(article.author ? { author: article.author } : {}),
    ...(article.publishedAt ? { publishedAt: article.publishedAt } : {}),
    ...(article.siteName ? { siteName: article.siteName } : {}),
    ...(options.sourceId ? { sourceId: options.sourceId } : {}),
    ...(options.knowledgeBaseId ? { knowledgeBaseId: options.knowledgeBaseId } : {}),
  });
  return { ...res, title: article.title };
}
