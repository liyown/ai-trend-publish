import { SourceFeedType } from "@trendpublish/contracts";
import {
  EmbeddingCapability,
  SourceFeedCapability,
  SourceFetchCapability,
  SourceSearchCapability,
  assertPublicHttpUrl,
  parseFeedXml,
  filterCandidatesByTimeRange,
  type ConnectorClientResolver,
  type ConnectorManager,
  type PublicConnection,
  type SourceDocument,
} from "#connectors";
import type { ExecutorStore } from "#db";
import { fingerprint } from "#runtime";
import type { MaterialSnapshot } from "../domain.ts";
import type {
  ArticleOperationContext,
  ResearchCandidate,
  ResearchFeedInput,
  ResearchFeedTool,
  ResearchFetchOptions,
  ResearchFetchTool,
  ResearchSearchOptions,
  ResearchSearchTool,
  ResearchTool,
} from "../extensions.ts";
import type { CandidateAnnotator } from "./research-adapter.ts";

const LOGIN_WALLED_HOSTS = [
  "mp.weixin.qq.com",
  "zhihu.com",
  "zhuanlan.zhihu.com",
  "xiaohongshu.com",
  "xhslink.com",
  "weibo.com",
  "m.weibo.cn",
  "x.com",
  "twitter.com",
  "zsxq.com",
];

const AUDIO_EXTENSIONS = [".mp3", ".m4a", ".wav", ".ogg", ".aac", ".flac", ".opus"];

const CN_SEARCH_PRIORITY = [
  "bocha-search",
  "tavily-search",
  "exa-search",
  "serper-search",
  "brave-search",
  "searxng",
  "jina-search",
  "newsapi",
];

const GLOBAL_SEARCH_PRIORITY = [
  "tavily-search",
  "exa-search",
  "serper-search",
  "brave-search",
  "bocha-search",
  "searxng",
  "jina-search",
  "newsapi",
];

const WEB_FETCH_PRIORITY = ["firecrawl", "jina"];

export interface ResearchRouterOptions {
  connectors: ConnectorClientResolver;
  connectionManager: ConnectorManager;
  executors?: ExecutorStore;
  /** Optional plan-level preferred tool connections (for advanced overrides). */
  preferredConnectionIds?: string[];
}

/**
 * Unified research capability router that combines zero-config built-in capabilities
 * with user-configured external engines (Firecrawl, Jina, Tavily, Bocha, SearXNG, RSSHub,
 * Whisper ASR, Browser Extension) into automatic URL-type dispatch and fallback chains.
 */
export class ResearchRouter {
  constructor(private readonly options: ResearchRouterOptions) {}

  async fetchUrl(
    rawUrl: string,
    context: ArticleOperationContext,
    fetchOptions: ResearchFetchOptions = {},
  ): Promise<MaterialSnapshot[]> {
    throwIfAborted(context.signal);
    const url = rawUrl.trim();
    assertPublicHttpUrl(url);
    const call = {
      signal: context.signal,
      traceId: context.task.jobId,
      taskId: context.task.taskId,
    };

    const errors: string[] = [];

    // 1. Explicit preferred connection override
    if (!fetchOptions.useBuiltIn && fetchOptions.preferredConnectionId) {
      throwIfAborted(context.signal);
      try {
        const docs = await (
          await this.options.connectors.get(
            fetchOptions.preferredConnectionId,
            SourceFetchCapability,
          )
        ).fetch(url, call);
        throwIfAborted(context.signal);
        if (docs.length) {
          return await toMaterialSnapshots(docs, fetchOptions.preferredConnectionId, context);
        }
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`preferred(${fetchOptions.preferredConnectionId}): ${describe(error)}`);
      }
    }

    // 2. Specialized URL type routing: PDF, YouTube, Bilibili, Audio
    if (isPdfUrl(url) && this.options.connectors.hasBuiltIn("pdf-document")) {
      throwIfAborted(context.signal);
      try {
        const docs = await this.options.connectors
          .getBuiltIn("pdf-document", SourceFetchCapability)
          .fetch(url, call);
        throwIfAborted(context.signal);
        if (docs.length) return await toMaterialSnapshots(docs, "builtin:pdf-document", context);
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`pdf-document: ${describe(error)}`);
      }
    }

    if (isYoutubeVideoUrl(url) && this.options.connectors.hasBuiltIn("youtube-transcript")) {
      throwIfAborted(context.signal);
      try {
        const docs = await this.options.connectors
          .getBuiltIn("youtube-transcript", SourceFetchCapability)
          .fetch(url, call);
        throwIfAborted(context.signal);
        if (docs.length) {
          return await toMaterialSnapshots(docs, "builtin:youtube-transcript", context);
        }
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`youtube-transcript: ${describe(error)}`);
      }
    }

    if (isBilibiliVideoUrl(url) && this.options.connectors.hasBuiltIn("bilibili-subtitle")) {
      if (fetchOptions.useExtension) {
        const ext = await this.tryExtensionCapture(url, context);
        if (ext) return ext;
      }
      throwIfAborted(context.signal);
      try {
        const docs = await this.options.connectors
          .getBuiltIn("bilibili-subtitle", SourceFetchCapability)
          .fetch(url, call);
        throwIfAborted(context.signal);
        if (docs.length) {
          return await toMaterialSnapshots(docs, "builtin:bilibili-subtitle", context);
        }
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`bilibili-subtitle: ${describe(error)}`);
      }
    }

    if (isAudioUrl(url)) {
      const asrConnections = await this.listPreferredConnections("audio-transcribe");
      for (const conn of asrConnections) {
        throwIfAborted(context.signal);
        try {
          const docs = await (
            await this.options.connectors.get(conn.id, SourceFetchCapability)
          ).fetch(url, call);
          throwIfAborted(context.signal);
          if (docs.length) return await toMaterialSnapshots(docs, conn.id, context);
        } catch (error) {
          rethrowIfAborted(context.signal, error);
          errors.push(`asr(${conn.name}): ${describe(error)}`);
        }
      }
    }

    // 3. Login-walled sites or explicit extension preference: try online paired extension first
    throwIfAborted(context.signal);
    const preferExtension =
      !fetchOptions.useBuiltIn && (Boolean(fetchOptions.useExtension) || isLoginWalledUrl(url));
    if (preferExtension) {
      const captured = await this.tryExtensionCapture(url, context);
      if (captured) return captured;
    }

    // 4. Configured premium fetchers (Firecrawl -> Jina); agent can opt out via useBuiltIn
    const fetchConnections = fetchOptions.useBuiltIn
      ? []
      : await this.listPreferredConnections("source-fetch", WEB_FETCH_PRIORITY);
    for (const conn of fetchConnections) {
      if (
        conn.connectorId === "audio-transcribe" ||
        conn.connectorId === "pdf-document" ||
        conn.connectorId === "youtube-transcript" ||
        conn.connectorId === "bilibili-subtitle" ||
        conn.connectorId === "rss"
      ) {
        continue;
      }
      throwIfAborted(context.signal);
      try {
        const docs = await (
          await this.options.connectors.get(conn.id, SourceFetchCapability)
        ).fetch(url, call);
        throwIfAborted(context.signal);
        if (docs.length) return await toMaterialSnapshots(docs, conn.id, context);
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`${conn.connectorId}(${conn.name}): ${describe(error)}`);
      }
    }

    // 5. Built-in zero-config web extractor ("auto")
    if (this.options.connectors.hasBuiltIn("auto")) {
      throwIfAborted(context.signal);
      try {
        const docs = await this.options.connectors
          .getBuiltIn("auto", SourceFetchCapability)
          .fetch(url, call);
        throwIfAborted(context.signal);
        if (docs.length) return await toMaterialSnapshots(docs, "builtin:auto", context);
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`auto: ${describe(error)}`);
      }
    }

    // 6. Last-resort extension fallback for general URLs if not already attempted
    if (!fetchOptions.useBuiltIn && !preferExtension) {
      const captured = await this.tryExtensionCapture(url, context);
      if (captured) return captured;
    }

    throwIfAborted(context.signal);
    throw new Error(
      `无法抓取网页 ${url}${errors.length ? `（已尝试：${errors.join("；")}）` : ""}`,
    );
  }

  async searchWeb(
    query: string,
    context: ArticleOperationContext,
    searchOptions: ResearchSearchOptions = {},
  ): Promise<ResearchCandidate[]> {
    throwIfAborted(context.signal);
    const trimmed = query.trim();
    if (!trimmed) return [];
    const call = {
      signal: context.signal,
      traceId: context.task.jobId,
      taskId: context.task.taskId,
    };
    const isCjk = /[\u4e00-\u9fff]/.test(trimmed);
    const priorities = isCjk ? CN_SEARCH_PRIORITY : GLOBAL_SEARCH_PRIORITY;
    const errors: string[] = [];

    const configured = await this.listPreferredConnections("source-search", priorities);
    const ordered: PublicConnection[] = [];
    if (searchOptions.preferredConnectionId) {
      const explicit = configured.find((c) => c.id === searchOptions.preferredConnectionId);
      if (explicit) ordered.push(explicit);
    }
    for (const conn of configured) {
      if (!ordered.some((item) => item.id === conn.id)) ordered.push(conn);
    }

    for (const conn of ordered) {
      throwIfAborted(context.signal);
      try {
        const client = await this.options.connectors.get(conn.id, SourceSearchCapability);
        const candidates = await client.search(
          {
            query: trimmed,
            limit: searchOptions.limit ?? 10,
            ...(searchOptions.timeRange ? { timeRange: searchOptions.timeRange } : {}),
            ...(searchOptions.language ? { language: searchOptions.language } : {}),
            ...(searchOptions.includeDomains?.length
              ? { includeDomains: searchOptions.includeDomains }
              : {}),
          },
          call,
        );
        throwIfAborted(context.signal);
        const filtered = applyExcludeDomains(candidates, searchOptions.excludeDomains);
        if (filtered.length > 0) return filtered;
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`${conn.connectorId}(${conn.name}): ${describe(error)}`);
      }
    }

    // Built-in zero-config search fallback (DuckDuckGo -> GDELT / HackerNews)
    for (const builtInId of ["duckduckgo", "hackernews", "gdelt"]) {
      if (!this.options.connectors.hasBuiltIn(builtInId)) continue;
      throwIfAborted(context.signal);
      try {
        const client = this.options.connectors.getBuiltIn(builtInId, SourceSearchCapability);
        const candidates = await client.search(
          {
            query: trimmed,
            limit: searchOptions.limit ?? 10,
            ...(searchOptions.timeRange ? { timeRange: searchOptions.timeRange } : {}),
            ...(searchOptions.language ? { language: searchOptions.language } : {}),
            ...(searchOptions.includeDomains?.length
              ? { includeDomains: searchOptions.includeDomains }
              : {}),
          },
          call,
        );
        throwIfAborted(context.signal);
        const filtered = applyExcludeDomains(candidates, searchOptions.excludeDomains);
        if (filtered.length > 0) return filtered;
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        errors.push(`${builtInId}: ${describe(error)}`);
      }
    }

    throwIfAborted(context.signal);
    if (errors.length) {
      throw new Error(`联网搜索失败（已尝试：${errors.join("；")}）`);
    }
    return [];
  }

  async browseFeed(
    input: ResearchFeedInput,
    context: ArticleOperationContext,
  ): Promise<ResearchCandidate[]> {
    throwIfAborted(context.signal);
    const call = {
      signal: context.signal,
      traceId: context.task.jobId,
      taskId: context.task.taskId,
    };

    if (input.feedType === SourceFeedType.Rsshub) {
      const rsshubConnections = await this.listPreferredConnections("source-feed", ["rsshub"]);
      const matching = rsshubConnections.filter((conn) => conn.connectorId === "rsshub");
      const preferred = input.rsshubConnectionId
        ? matching.find((conn) => conn.id === input.rsshubConnectionId)
        : matching[0];
      if (preferred) {
        throwIfAborted(context.signal);
        const client = await this.options.connectors.get(preferred.id, SourceFeedCapability);
        const candidates = await client.list(input, call);
        throwIfAborted(context.signal);
        return candidates;
      }
      // Graceful public fallback if user hasn't configured a private RSSHub instance
      throwIfAborted(context.signal);
      const route = input.target.trim().startsWith("http")
        ? input.target.trim()
        : `https://rsshub.app/${input.target.trim().replace(/^\/+/, "")}`;
      assertPublicHttpUrl(route);
      const response = await this.options.connectors.executeHttp(
        "source.feed.rsshub_public",
        { url: route, method: "GET", headers: { "User-Agent": "TrendPublish/4.0" } },
        call,
      );
      throwIfAborted(context.signal);
      const entries = parseFeedXml(response.text(), route);
      const candidates: ResearchCandidate[] = entries.map((entry, index) => ({
        id: `rsshub-${index}-${crypto.randomUUID()}`,
        title: entry.title,
        url: entry.url,
        ...(entry.summary ? { snippet: entry.summary } : {}),
        ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
        ...(entry.author ? { author: entry.author } : {}),
        sourceName: "rsshub",
      }));
      return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, input.limit ?? 20);
    }

    const builtInId = input.feedType;
    if (this.options.connectors.hasBuiltIn(builtInId)) {
      throwIfAborted(context.signal);
      const client = this.options.connectors.getBuiltIn(builtInId, SourceFeedCapability);
      const candidates = await client.list(input, call);
      throwIfAborted(context.signal);
      return candidates;
    }

    // Fallback to any configured feed connection matching this connectorId
    const configured = await this.listPreferredConnections("source-feed", [builtInId]);
    const matched = configured.find((conn) => conn.connectorId === builtInId);
    if (matched) {
      throwIfAborted(context.signal);
      const client = await this.options.connectors.get(matched.id, SourceFeedCapability);
      const candidates = await client.list(input, call);
      throwIfAborted(context.signal);
      return candidates;
    }

    throw new Error(`不支持的订阅/榜单类型：${input.feedType}`);
  }

  /**
   * Computes semantic embeddings when an enabled `embedding` model connection exists.
   * Returns `null` when unavailable or failing so callers cleanly fall back to title similarity.
   */
  async embedTexts(texts: string[], signal?: AbortSignal): Promise<number[][] | null> {
    if (!texts.length) return null;
    if (signal) throwIfAborted(signal);
    try {
      const embeddingConnections =
        await this.options.connectionManager.listByCapability("embedding");
      const preferred = embeddingConnections[0];
      if (!preferred) return null;
      if (signal) throwIfAborted(signal);
      const client = await this.options.connectors.get(preferred.id, EmbeddingCapability);
      const result = await client.embed({ input: texts }, { signal });
      if (signal) throwIfAborted(signal);
      if (!result.embeddings || result.embeddings.length !== texts.length) return null;
      return result.embeddings;
    } catch (error) {
      if (signal) rethrowIfAborted(signal, error);
      else if (isAbortError(error)) throw error;
      return null;
    }
  }

  asAgentTools(
    options: {
      allowAdHocSearch?: boolean;
      annotateCandidates?: CandidateAnnotator;
    } = {},
  ): ResearchTool[] {
    const fetchTool: ResearchFetchTool = {
      capability: "fetch",
      id: "smart-router:fetch",
      version: "2",
      fetch: (url, context, fetchOpts) => this.fetchUrl(url, context, fetchOpts),
    };

    const feedTool: ResearchFeedTool = {
      capability: "feed",
      id: "smart-router:feed",
      version: "2",
      list: async (input, context) => {
        const candidates = await this.browseFeed(input, context);
        return options.annotateCandidates
          ? await options.annotateCandidates(candidates)
          : candidates;
      },
    };

    const tools: ResearchTool[] = [fetchTool, feedTool];
    if (options.allowAdHocSearch !== false) {
      const searchTool: ResearchSearchTool = {
        capability: "search",
        id: "smart-router:search",
        version: "2",
        search: async (query, context, searchOpts) => {
          const candidates = await this.searchWeb(query, context, searchOpts);
          return options.annotateCandidates
            ? await options.annotateCandidates(candidates)
            : candidates;
        },
      };
      tools.unshift(searchTool);
    }
    return tools;
  }

  private async listPreferredConnections(
    capability: string,
    priorities: string[] = [],
  ): Promise<PublicConnection[]> {
    const all = await this.options.connectionManager.listByCapability(capability, priorities);
    const preferredIds = this.options.preferredConnectionIds;
    if (!preferredIds?.length) return all;
    const preferredSet = new Set(preferredIds);
    const preferred = all.filter((conn) => preferredSet.has(conn.id));
    const rest = all.filter((conn) => !preferredSet.has(conn.id));
    return [...preferred, ...rest];
  }

  private async tryExtensionCapture(
    url: string,
    context: ArticleOperationContext,
  ): Promise<MaterialSnapshot[] | null> {
    if (!this.options.executors) return null;
    throwIfAborted(context.signal);
    const extensionConnections = await this.listPreferredConnections("browser-extension");
    for (const conn of extensionConnections) {
      throwIfAborted(context.signal);
      try {
        const status = await this.options.executors.getExecutorStatus(conn.id, context.now());
        throwIfAborted(context.signal);
        if (!status?.online) continue;
        throwIfAborted(context.signal);
        const capture = await this.options.executors.enqueueCapture({
          executorConnectionId: conn.id,
          url,
          jobId: context.task.jobId,
          now: context.now(),
        });
        throwIfAborted(context.signal);
        const finished = await this.options.executors.waitForCapture(
          capture.id,
          30_000,
          context.signal,
        );
        throwIfAborted(context.signal);
        if (!finished || finished.status !== "succeeded" || !finished.result) continue;
        const captured = finished.result;
        const retrievedAt = context.now().toISOString();
        const contentHash = await fingerprint({
          content: captured.content,
          url: captured.url,
          title: captured.title,
        });
        return [
          {
            id: `material:ext-capture:${capture.id}`,
            mediaType: "webpage",
            title: captured.title || url,
            sourceUrl: captured.url || url,
            content: captured.content,
            publishedAt: captured.publishedAt,
            author: captured.author,
            sourceName: captured.siteName || "browser-extension",
            retrievedAt,
            contentHash,
            snapshotRef: `extension-capture:${conn.id}:${capture.id}`,
            metadata: {
              connectionId: conn.id,
              connectorId: "browser-extension",
              captureId: capture.id,
            },
          },
        ];
      } catch (error) {
        rethrowIfAborted(context.signal, error);
        // Fall through cleanly to next engine.
      }
    }
    return null;
  }
}

async function toMaterialSnapshots(
  documents: SourceDocument[],
  sourceRef: string,
  context: ArticleOperationContext,
): Promise<MaterialSnapshot[]> {
  return await Promise.all(
    documents.map(async (document, index): Promise<MaterialSnapshot> => {
      const retrievedAt = context.now().toISOString();
      const contentHash = await fingerprint({
        content: document.content,
        transcript: document.transcript,
        url: document.url,
        title: document.title,
      });
      return {
        id: `material:${sourceRef}:${document.id || index}`,
        mediaType: document.mediaType ?? "webpage",
        title: document.title,
        sourceUrl: document.url,
        content: document.content,
        transcript: document.transcript,
        durationMs: document.durationMs,
        publishedAt: document.publishedAt,
        author: document.author,
        sourceName: document.sourceName,
        retrievedAt,
        contentHash,
        snapshotRef: `${sourceRef}:${document.id || index}`,
        metadata: {
          sourceRef,
        },
      };
    }),
  );
}

function applyExcludeDomains(
  candidates: ResearchCandidate[],
  excludeDomains?: string[],
): ResearchCandidate[] {
  if (!excludeDomains?.length) return candidates;
  const normalized = excludeDomains
    .map((d) =>
      d
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, ""),
    )
    .filter(Boolean);
  if (!normalized.length) return candidates;
  return candidates.filter((candidate) => {
    try {
      const host = new URL(candidate.url).hostname.toLowerCase();
      return !normalized.some((domain) => host === domain || host.endsWith(`.${domain}`));
    } catch {
      return true;
    }
  });
}

export function isPdfUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname.toLowerCase();
    return (
      pathname.endsWith(".pdf") ||
      (parsed.hostname.toLowerCase().endsWith("arxiv.org") && pathname.startsWith("/pdf/"))
    );
  } catch {
    return false;
  }
}

export function isYoutubeVideoUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === "youtu.be") return parsed.pathname.length > 1;
    if (host.endsWith("youtube.com")) {
      return (
        Boolean(parsed.searchParams.get("v")) ||
        /^\/(?:shorts|embed|live)\/[^/]+/i.test(parsed.pathname)
      );
    }
    return false;
  } catch {
    return false;
  }
}

export function isBilibiliVideoUrl(rawUrl: string): boolean {
  return /\bBV[0-9A-Za-z]{10}\b/.test(rawUrl);
}

export function isAudioUrl(rawUrl: string): boolean {
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    return AUDIO_EXTENSIONS.some((ext) => pathname.endsWith(ext));
  } catch {
    return false;
  }
}

export function isLoginWalledUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return LOGIN_WALLED_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return (error instanceof DOMException || error instanceof Error) && error.name === "AbortError";
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("请求已取消", "AbortError");
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw abortReason(signal);
}

function rethrowIfAborted(signal: AbortSignal, error: unknown): void {
  if (signal.aborted) throw abortReason(signal);
  if (isAbortError(error)) throw error;
}
