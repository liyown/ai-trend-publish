import {
  SourceFeedType,
  SourceKind,
  WorkspaceKind,
  type ContentPlan,
  type FeedSourceConfig,
  type SaveSourcePayload,
  type Source,
  type SourceHealth,
  type SourcePreviewItem,
  type SourcePreviewResult,
  type SourceProbeResult,
} from "@trendpublish/contracts";
import {
  assertPublicHttpUrl,
  extractReadableHtml,
  parseFeedXml,
  type ConnectorClientResolver,
} from "#connectors";
import {
  canonicalizeSourceUrl,
  hashCanonicalUrl,
  type ConsumedSourceStore,
  type SourceSignalStore,
} from "#db";
import { fingerprint } from "#runtime";
import type { ContentPackage, MaterialSnapshot } from "../domain.ts";
import type {
  ArticleOperationContext,
  PreGatherFocus,
  PreGatherOutcome,
  PreGatheredBriefing,
  PreGatheredSignal,
  PreGatheredSourceReport,
  RecentArticleMemory,
  ResearchCandidate,
} from "../extensions.ts";
import {
  ResearchRouter,
  isAudioUrl,
  isBilibiliVideoUrl,
  isPdfUrl,
  isYoutubeVideoUrl,
} from "./research-router.ts";
import {
  applySourceFilters,
  cosineSimilarity,
  discoverFeedsFromHtml,
  extractCustomApiCandidates,
  extractSiteMonitorLinks,
  titleSimilarity,
} from "./source-catalog.ts";
import { reviseWorkspaceEntity, type WorkspaceRepository } from "./workspace.ts";

const PULL_CACHE_TTL_MS = 10 * 60 * 1000;
const PER_SOURCE_TIMEOUT_MS = 20_000;
const TITLE_CLUSTER_THRESHOLD = 0.62;
const EMBEDDING_DUPLICATE_THRESHOLD = 0.86;
const RECENT_ARTICLE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const SITE_MONITOR_FRESHNESS_MS = 72 * 60 * 60 * 1000;
const MAX_BRIEFING_SIGNALS = 30;
const FORBIDDEN_CUSTOM_API_HEADERS = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "upgrade",
]);

export interface SourceHealthAlert {
  sourceId: string;
  sourceName: string;
  kind: Source["kind"];
  consecutiveFailures: number;
  error: string;
  checkedAt: string;
}

export interface HotspotDetectionResult {
  triggered: boolean;
  topic?: string;
  signalCount: number;
  resonanceCount: number;
  reason?: string;
}

export interface SourceGathererOptions {
  workspace: WorkspaceRepository;
  connectors: ConnectorClientResolver;
  router: ResearchRouter;
  consumedSources?: ConsumedSourceStore;
  sourceSignals?: SourceSignalStore;
  onSourceAlert?: (alert: SourceHealthAlert) => Promise<void>;
  now?: () => Date;
}

export interface PullSourceResult {
  raw: ResearchCandidate[];
  kept: ResearchCandidate[];
  rejected: Array<{ candidate: ResearchCandidate; reason: string }>;
  preFetchedMaterials: MaterialSnapshot[];
  latencyMs: number;
  error?: string;
}

/**
 * Owns smart source probing, dry-run previewing, deterministic concurrent pre-gathering,
 * source health tracking, and 3-layer cross-source / cross-run deduplication.
 */
export class SourceGatherer {
  private readonly now: () => Date;

  constructor(private readonly options: SourceGathererOptions) {
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Smart Paste: inspects a user-pasted URL or topic text and auto-detects the best Source kind,
   * RSS auto-discovery links, title, and structured config.
   */
  async probeSource(rawInput: string, signal?: AbortSignal): Promise<SourceProbeResult> {
    const input = rawInput.trim();

    // 1. Bare Reddit shorthand (e.g. "r/LocalLLaMA")
    const bareSub = /^r\/([a-z0-9_]{2,40})$/i.exec(input);
    if (bareSub?.[1]) {
      return {
        detectedKind: SourceKind.Feed,
        suggestedName: `Reddit r/${bareSub[1]}`,
        suggestedTags: ["社区"],
        config: {
          provider: SourceFeedType.Reddit,
          redditSubreddit: bareSub[1],
          redditSort: "hot",
        },
        note: "已识别为 Reddit 子版块热榜。",
      };
    }

    // 2. Plain text (not a URL) -> recurring Search source
    if (!/^https?:\/\//i.test(input)) {
      return {
        detectedKind: SourceKind.Search,
        suggestedName: input.slice(0, 60),
        suggestedTags: ["检索"],
        config: { query: input },
        note: "已识别为定时搜索主题。",
      };
    }

    assertPublicHttpUrl(input);
    const parsed = new URL(input);
    const host = parsed.hostname.toLowerCase();

    // 3. Known platform URL patterns
    if (host === "github.com" && parsed.pathname.toLowerCase().startsWith("/trending")) {
      const lang = parsed.pathname.split("/").filter(Boolean)[1] || "all";
      const sinceParam = parsed.searchParams.get("since");
      const githubSince =
        sinceParam === "weekly" || sinceParam === "monthly" ? sinceParam : "daily";
      return {
        detectedKind: SourceKind.Feed,
        suggestedName: `GitHub Trending (${lang})`,
        suggestedTags: ["开源"],
        config: {
          provider: SourceFeedType.GithubTrending,
          githubLanguage: lang,
          githubSince,
        },
        note: "已识别为 GitHub Trending 榜单。",
      };
    }

    if (host.endsWith("reddit.com")) {
      const subMatch = /^\/r\/([^/]+)/i.exec(parsed.pathname);
      if (subMatch?.[1]) {
        return {
          detectedKind: SourceKind.Feed,
          suggestedName: `Reddit r/${subMatch[1]}`,
          suggestedTags: ["社区"],
          config: {
            provider: SourceFeedType.Reddit,
            redditSubreddit: subMatch[1],
            redditSort: "hot",
          },
          note: "已识别为 Reddit 子版块。",
        };
      }
    }

    if (host.endsWith("youtube.com") && !isYoutubeVideoUrl(input)) {
      if (
        parsed.pathname.startsWith("/@") ||
        parsed.pathname.startsWith("/channel/") ||
        parsed.pathname.startsWith("/feeds/videos.xml")
      ) {
        return {
          detectedKind: SourceKind.MediaChannel,
          suggestedName: `YouTube ${parsed.pathname.replace(/^\/+/, "")}`,
          suggestedTags: ["视频", "YouTube"],
          config: { platform: "youtube-channel", target: input },
          note: "已识别为 YouTube 频道订阅，将自动追踪最新视频并提取字幕。",
        };
      }
    }

    if (host === "space.bilibili.com") {
      const midMatch = /^\/(\d+)/.exec(parsed.pathname);
      if (midMatch?.[1]) {
        return {
          detectedKind: SourceKind.MediaChannel,
          suggestedName: `B 站 UP 主 (${midMatch[1]})`,
          suggestedTags: ["视频", "B站"],
          config: { platform: "bilibili-up", target: midMatch[1] },
          note: "已识别为 B 站 UP 主空间，将追踪最新投稿视频。",
        };
      }
    }

    if (
      isPdfUrl(input) ||
      isYoutubeVideoUrl(input) ||
      isBilibiliVideoUrl(input) ||
      isAudioUrl(input)
    ) {
      return {
        detectedKind: SourceKind.Url,
        suggestedName: decodeURIComponent(
          parsed.pathname.split("/").filter(Boolean).at(-1) || host,
        ).slice(0, 80),
        suggestedTags: [isPdfUrl(input) ? "文档" : isAudioUrl(input) ? "音频" : "视频"],
        config: { url: input },
        note: "已识别为单篇多模态/文档链接，运行时会自动路由到对应解析器。",
      };
    }

    // 4. Inspect live HTTP response to auto-discover RSS / Podcast / Site Monitor / URL
    try {
      const response = await this.options.connectors.executeHttp(
        "source.probe",
        {
          url: input,
          method: "GET",
          headers: {
            "User-Agent": "TrendPublish/4.0",
            Accept:
              "application/rss+xml, application/atom+xml, application/xml, text/html;q=0.9, */*;q=0.8",
          },
        },
        { signal },
      );
      const body = response.text();
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";

      if (contentType.includes("xml") || /<(?:rss|feed|rdf:rdf)[\s>]/i.test(body.slice(0, 600))) {
        const entries = parseFeedXml(body, input);
        const hasAudioEnclosure = entries.some(
          (entry) =>
            entry.enclosureType?.toLowerCase().startsWith("audio/") ||
            (entry.enclosureUrl ? isAudioUrl(entry.enclosureUrl) : false),
        );
        const feedTitle = extractFeedChannelTitle(body) || host.replace(/^www\./, "");
        if (hasAudioEnclosure) {
          return {
            detectedKind: SourceKind.MediaChannel,
            suggestedName: feedTitle,
            suggestedTags: ["播客"],
            config: { platform: "podcast-rss", target: input },
            note: `已识别为播客 RSS（检测到 ${entries.length} 期音频节目）。`,
          };
        }
        return {
          detectedKind: SourceKind.Rss,
          suggestedName: feedTitle,
          suggestedTags: ["订阅"],
          config: { url: input },
          note: `已验证为标准 RSS/Atom 订阅源（解析到 ${entries.length} 条目）。`,
        };
      }

      const readable = extractReadableHtml(body, input);
      const discoveredFeeds = discoverFeedsFromHtml(body, input);
      if (discoveredFeeds.length > 0) {
        const primary = discoveredFeeds[0]!;
        return {
          detectedKind: SourceKind.Rss,
          suggestedName: primary.title || readable.title || host.replace(/^www\./, ""),
          suggestedTags: ["订阅"],
          config: { url: primary.url },
          discoveredFeeds,
          note: `在页面中自动发现了 ${discoveredFeeds.length} 个官方 RSS 订阅源，已优先切换为 RSS。`,
        };
      }

      const monitorLinks = extractSiteMonitorLinks(body, input);
      if (monitorLinks.length >= 4) {
        return {
          detectedKind: SourceKind.SiteMonitor,
          suggestedName: readable.title || host.replace(/^www\./, ""),
          suggestedTags: ["站点监控"],
          config: { url: input },
          note: `页面未提供 RSS，但识别到 ${monitorLinks.length} 篇站内文章链接，已推荐为「网页列表监控」。`,
        };
      }

      return {
        detectedKind: SourceKind.Url,
        suggestedName: readable.title || host.replace(/^www\./, ""),
        suggestedTags: ["网页"],
        config: { url: input },
        note: "已识别为单篇参考网页。",
      };
    } catch {
      return {
        detectedKind: SourceKind.Url,
        suggestedName: host.replace(/^www\./, ""),
        suggestedTags: ["网页"],
        config: { url: input },
        note: "目标站暂不支持直接探测，已默认为固定网页链接（可开启浏览器扩展辅助）。",
      };
    }
  }

  /** Dry-run preview for either a persisted Source or an unsaved draft payload. */
  async previewSource(
    sourceOrDraft: Source | SaveSourcePayload,
    signal?: AbortSignal,
  ): Promise<SourcePreviewResult> {
    const now = this.now();
    const ephemeral: Source =
      "id" in sourceOrDraft
        ? sourceOrDraft
        : ({
            id: `preview-${crypto.randomUUID()}`,
            revision: 1,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
            enabled: sourceOrDraft.enabled ?? true,
            tags: sourceOrDraft.tags ?? [],
            priorityWeight: sourceOrDraft.priorityWeight ?? 1,
            filters: sourceOrDraft.filters,
            name: sourceOrDraft.name,
            kind: sourceOrDraft.kind,
            config: sourceOrDraft.config,
          } as Source);

    const context = createAdHocContext(signal, this.now);
    const pulled = await this.pullSource(ephemeral, context, {
      bypassCache: true,
      updateHealth: "id" in sourceOrDraft,
      persistSignals: false,
    });

    if (pulled.error) {
      return {
        ok: false,
        latencyMs: pulled.latencyMs,
        rawCount: 0,
        keptCount: 0,
        items: [],
        error: pulled.error,
      };
    }

    const items: SourcePreviewItem[] = [
      ...pulled.kept.map((item) => ({
        title: item.title,
        url: item.url,
        ...(item.snippet ? { snippet: item.snippet } : {}),
        ...(item.publishedAt ? { publishedAt: item.publishedAt } : {}),
        ...(item.author ? { author: item.author } : {}),
        ...(typeof item.score === "number" ? { score: item.score } : {}),
        ...(item.sourceName ? { sourceName: item.sourceName } : {}),
      })),
      ...pulled.rejected.slice(0, 15).map(({ candidate, reason }) => ({
        title: candidate.title,
        url: candidate.url,
        ...(candidate.snippet ? { snippet: candidate.snippet } : {}),
        ...(candidate.publishedAt ? { publishedAt: candidate.publishedAt } : {}),
        ...(candidate.author ? { author: candidate.author } : {}),
        ...(typeof candidate.score === "number" ? { score: candidate.score } : {}),
        ...(candidate.sourceName ? { sourceName: candidate.sourceName } : {}),
        filteredOutReason: reason,
      })),
    ];

    return {
      ok: true,
      latencyMs: pulled.latencyMs,
      rawCount: pulled.raw.length,
      keptCount: pulled.kept.length,
      items,
    };
  }

  /** Pulls one Source, applies its filters, optionally caches signals & updates Source.health. */
  async pullSource(
    source: Source,
    context: ArticleOperationContext,
    options: {
      bypassCache?: boolean;
      updateHealth?: boolean;
      persistSignals?: boolean;
    } = {},
  ): Promise<PullSourceResult> {
    const startedAt = Date.now();
    const now = context.now();
    const persistSignals = options.persistSignals ?? true;

    try {
      throwIfAbortedSignal(context.signal);
      // Webhook sources read directly from persisted unconsumed push signals
      if (source.kind === SourceKind.Webhook) {
        const stored = this.options.sourceSignals
          ? await this.options.sourceSignals.listBySource(source.id, {
              unconsumedOnly: true,
              limit: source.filters?.limit ?? 30,
            })
          : [];
        throwIfAbortedSignal(context.signal);
        const raw: ResearchCandidate[] = stored.map((sig) => ({
          id: sig.id,
          title: sig.title,
          url: sig.url,
          ...(sig.snippet ? { snippet: sig.snippet } : {}),
          ...(sig.publishedAt ? { publishedAt: sig.publishedAt } : {}),
          ...(sig.author ? { author: sig.author } : {}),
          ...(typeof sig.score === "number" ? { score: sig.score } : {}),
          sourceName: sig.sourceName,
        }));
        const preFetchedMaterials: MaterialSnapshot[] = [];
        for (const sig of stored) {
          if (sig.content?.trim()) {
            preFetchedMaterials.push({
              id: `material:signal:${sig.id}`,
              mediaType: sig.mediaType ?? "webpage",
              title: sig.title,
              sourceUrl: sig.url,
              content: sig.content,
              publishedAt: sig.publishedAt,
              author: sig.author,
              sourceName: sig.sourceName,
              retrievedAt: sig.fetchedAt,
              contentHash: await fingerprint({
                title: sig.title,
                url: sig.url,
                content: sig.content,
              }),
              snapshotRef: `source-signal:${sig.id}`,
              metadata: { sourceId: source.id, origin: sig.origin },
            });
          }
        }
        const filtered = applySourceFilters(raw, source.filters, now);
        const latencyMs = Date.now() - startedAt;
        throwIfAbortedSignal(context.signal);
        if (options.updateHealth) {
          await this.recordHealth(source, {
            ok: true,
            itemCount: filtered.kept.length,
            latencyMs,
            checkedAt: now.toISOString(),
          });
        }
        return {
          raw,
          kept: filtered.kept,
          rejected: filtered.rejected,
          preFetchedMaterials,
          latencyMs,
        };
      }

      // Short-TTL pull cache across plans sharing the same source
      if (
        !options.bypassCache &&
        source.kind !== SourceKind.Url &&
        source.kind !== SourceKind.SiteMonitor &&
        this.options.sourceSignals
      ) {
        const sinceIso = new Date(now.getTime() - PULL_CACHE_TTL_MS).toISOString();
        const cached = await this.options.sourceSignals.listBySource(source.id, {
          sinceIso,
          limit: 50,
        });
        if (cached.length > 0) {
          throwIfAbortedSignal(context.signal);
          const raw: ResearchCandidate[] = cached.map((sig) => ({
            id: sig.id,
            title: sig.title,
            url: sig.url,
            ...(sig.snippet ? { snippet: sig.snippet } : {}),
            ...(sig.publishedAt ? { publishedAt: sig.publishedAt } : {}),
            ...(sig.author ? { author: sig.author } : {}),
            ...(typeof sig.score === "number" ? { score: sig.score } : {}),
            sourceName: source.name,
          }));
          const filtered = applySourceFilters(raw, source.filters, now);
          return {
            raw,
            kept: filtered.kept,
            rejected: filtered.rejected,
            preFetchedMaterials: [],
            latencyMs: Date.now() - startedAt,
          };
        }
      }

      let raw: ResearchCandidate[] = [];
      const preFetchedMaterials: MaterialSnapshot[] = [];

      if (source.kind === SourceKind.Rss) {
        raw = await this.options.router.browseFeed(
          {
            feedType: SourceFeedType.Rss,
            target: source.config.url,
            limit: Math.max(source.filters?.limit ?? 20, 25),
            timeRange: source.filters?.timeRange,
          },
          context,
        );
      } else if (source.kind === SourceKind.Feed) {
        raw = await this.options.router.browseFeed(
          {
            feedType: source.config.provider,
            target: buildFeedTarget(source.config),
            limit: Math.max(source.filters?.limit ?? 20, 25),
            timeRange: source.filters?.timeRange,
            rsshubConnectionId: source.config.rsshubConnectionId,
          },
          context,
        );
      } else if (source.kind === SourceKind.Search) {
        raw = await this.options.router.searchWeb(source.config.query, context, {
          limit: Math.max(source.filters?.limit ?? 15, 20),
          timeRange: source.filters?.timeRange,
          language: source.config.language,
          includeDomains: source.config.includeDomains,
          excludeDomains: source.config.excludeDomains,
          preferredConnectionId: source.config.preferredConnectionId,
        });
      } else if (source.kind === SourceKind.Url) {
        const fetched = await this.options.router.fetchUrl(source.config.url, context, {
          useExtension: source.config.useExtension,
        });
        preFetchedMaterials.push(...fetched);
        raw = fetched.map((material) => ({
          id: material.id,
          title: material.title,
          url: material.sourceUrl ?? source.config.url,
          snippet: (material.content ?? material.transcript ?? "").slice(0, 300),
          publishedAt: material.publishedAt,
          author: material.author,
          sourceName: source.name,
        }));
      } else if (source.kind === SourceKind.SiteMonitor) {
        raw = await this.pullSiteMonitor(source, context, persistSignals);
      } else if (source.kind === SourceKind.MediaChannel) {
        raw = await this.pullMediaChannel(source, context);
      } else if (source.kind === SourceKind.CustomApi) {
        raw = await this.pullCustomApi(source, context);
      }

      const labeledRaw = raw.map((item) => ({
        ...item,
        sourceName: item.sourceName || source.name,
      }));
      const filtered = applySourceFilters(labeledRaw, source.filters, now);
      throwIfAbortedSignal(context.signal);

      if (
        persistSignals &&
        this.options.sourceSignals &&
        source.kind !== SourceKind.Url &&
        filtered.kept.length > 0
      ) {
        await this.options.sourceSignals.upsertMany(
          filtered.kept.map((item) => ({
            sourceId: source.id,
            sourceName: source.name,
            url: item.url,
            title: item.title,
            snippet: item.snippet,
            author: item.author,
            publishedAt: item.publishedAt,
            score: item.score,
            origin: source.kind === SourceKind.SiteMonitor ? "site-monitor" : "pull",
            fetchedAt: now.toISOString(),
          })),
        );
      }

      const latencyMs = Date.now() - startedAt;
      throwIfAbortedSignal(context.signal);
      if (options.updateHealth) {
        await this.recordHealth(source, {
          ok: true,
          itemCount: filtered.kept.length,
          latencyMs,
          checkedAt: now.toISOString(),
        });
      }
      return {
        raw: labeledRaw,
        kept: filtered.kept,
        rejected: filtered.rejected,
        preFetchedMaterials,
        latencyMs,
      };
    } catch (error) {
      const latencyMs = Date.now() - startedAt;
      if (isCancellationAbort(context.signal, error)) {
        throw cancellationError(context.signal, error);
      }
      const message = error instanceof Error ? error.message : String(error);
      if (options.updateHealth) {
        await this.recordHealth(source, {
          ok: false,
          error: message,
          latencyMs,
          checkedAt: now.toISOString(),
        });
      }
      return {
        raw: [],
        kept: [],
        rejected: [],
        preFetchedMaterials: [],
        latencyMs,
        error: message,
      };
    }
  }

  /**
   * Resolves all enabled Sources bound to `plan` (by ID or tag), pulls them concurrently with
   * per-source timeout & fault isolation, runs 3-layer dedup + multi-source resonance clustering,
   * and returns the compact briefing + pre-fetched materials.
   */
  async gatherForPlan(
    plan: ContentPlan,
    context: ArticleOperationContext,
    options: { focus?: PreGatherFocus } = {},
  ): Promise<PreGatherOutcome> {
    throwIfCancellationAborted(context.signal);
    const resolvedSources = await this.resolvePlanSources(plan);
    throwIfCancellationAborted(context.signal);
    const now = context.now();
    const recentArticles = await this.loadRecentArticleMemories(plan, now);
    throwIfCancellationAborted(context.signal);
    const focusTerms = extractFocusTerms(options.focus);

    if (!resolvedSources.length) {
      return {
        briefing: {
          gatheredAt: now.toISOString(),
          totalSourcesChecked: 0,
          failedSourceCount: 0,
          rawCandidateCount: 0,
          freshSignals: [],
          recentArticles,
          sourceReports: [],
        },
        preFetchedMaterials: [],
        resolvedSourceIds: [],
      };
    }

    const pullOutcomes = await Promise.all(
      resolvedSources.map(async (source) => {
        const timeoutController = new AbortController();
        const timer = setTimeout(
          () => timeoutController.abort(new DOMException("数据源拉取超时", "TimeoutError")),
          PER_SOURCE_TIMEOUT_MS,
        );
        const onParentAbort = () => timeoutController.abort(context.signal.reason);
        if (context.signal.aborted) {
          timeoutController.abort(context.signal.reason);
        } else {
          context.signal.addEventListener("abort", onParentAbort, { once: true });
        }
        try {
          const result = await this.pullSource(
            source,
            { ...context, signal: timeoutController.signal },
            { updateHealth: true, persistSignals: true },
          );
          return { source, result };
        } finally {
          clearTimeout(timer);
          context.signal.removeEventListener("abort", onParentAbort);
        }
      }),
    );
    throwIfCancellationAborted(context.signal);

    const sourceReports: PreGatheredSourceReport[] = [];
    const preFetchedMaterials: MaterialSnapshot[] = [];
    const materialByCanonicalUrl = new Map<string, string>();
    const taggedCandidates: Array<{
      candidate: ResearchCandidate;
      source: Source;
    }> = [];
    let rawCandidateCount = 0;
    let failedSourceCount = 0;

    for (const { source, result } of pullOutcomes) {
      rawCandidateCount += result.raw.length;
      if (result.error) {
        failedSourceCount += 1;
        sourceReports.push({
          sourceId: source.id,
          sourceName: source.name,
          status: "error",
          count: 0,
          error: result.error,
        });
        continue;
      }
      sourceReports.push({
        sourceId: source.id,
        sourceName: source.name,
        status: result.kept.length > 0 ? "ok" : "empty",
        count: result.kept.length,
      });
      for (const material of result.preFetchedMaterials) {
        preFetchedMaterials.push(material);
        if (material.sourceUrl) {
          materialByCanonicalUrl.set(canonicalizeSourceUrl(material.sourceUrl), material.id);
        }
      }
      for (const candidate of result.kept) {
        taggedCandidates.push({ candidate, source });
      }
    }

    // Layer 1: Cross-run canonical URL dedup against `consumed_sources`
    const dedupScopes = [
      { kind: "identity" as const, id: plan.identityId },
      { kind: "plan" as const, id: plan.id },
    ];
    const coveredHashes = this.options.consumedSources
      ? await this.options.consumedSources.findCoveredUrlHashes(
          dedupScopes,
          taggedCandidates.map((entry) => entry.candidate.url),
        )
      : new Set<string>();

    const recentConsumed = this.options.consumedSources
      ? [
          ...(await this.options.consumedSources.listRecent("identity", plan.identityId, 120)),
          ...(await this.options.consumedSources.listRecent("plan", plan.id, 120)),
        ]
      : [];

    const urlFresh = taggedCandidates.filter(
      (entry) => !coveredHashes.has(hashCanonicalUrl(entry.candidate.url)),
    );

    // Layer 2: Optional Embedding semantic dedup + Cross-source title similarity clustering
    const candidateEmbeddings =
      urlFresh.length > 0
        ? await this.options.router.embedTexts(
            urlFresh.map((entry) => entry.candidate.title),
            context.signal,
          )
        : null;

    const consumedEmbeddings = recentConsumed
      .map((item) => item.embedding)
      .filter((vec): vec is number[] => Array.isArray(vec) && vec.length > 0);
    const consumedTitles = [
      ...recentConsumed.map((item) => item.title).filter((t): t is string => Boolean(t?.trim())),
      ...recentArticles.map((art) => art.title),
    ];

    interface Cluster {
      primary: ResearchCandidate;
      embedding?: number[];
      sourceNames: Set<string>;
      weightSum: number;
      maxWeight: number;
      maxScore: number;
    }
    const clusters: Cluster[] = [];

    for (const [index, entry] of urlFresh.entries()) {
      const vec = candidateEmbeddings?.[index];
      // Check against historical consumed topics (embedding or title similarity)
      const dupByHistoryEmbedding =
        vec &&
        consumedEmbeddings.some(
          (oldVec) => cosineSimilarity(vec, oldVec) >= EMBEDDING_DUPLICATE_THRESHOLD,
        );
      const dupByHistoryTitle = consumedTitles.some(
        (oldTitle) => titleSimilarity(entry.candidate.title, oldTitle) >= TITLE_CLUSTER_THRESHOLD,
      );
      if (dupByHistoryEmbedding || dupByHistoryTitle) {
        continue;
      }

      // Merge into an existing cross-source cluster if covering the same event
      const existingCluster = clusters.find((cluster) => {
        if (
          canonicalizeSourceUrl(cluster.primary.url) === canonicalizeSourceUrl(entry.candidate.url)
        ) {
          return true;
        }
        if (vec && cluster.embedding) {
          if (cosineSimilarity(vec, cluster.embedding) >= EMBEDDING_DUPLICATE_THRESHOLD)
            return true;
        }
        return (
          titleSimilarity(cluster.primary.title, entry.candidate.title) >= TITLE_CLUSTER_THRESHOLD
        );
      });

      const weight = entry.source.priorityWeight || 1;
      const score = entry.candidate.score ?? 0;

      if (existingCluster) {
        existingCluster.sourceNames.add(entry.source.name);
        existingCluster.weightSum += weight;
        existingCluster.maxWeight = Math.max(existingCluster.maxWeight, weight);
        existingCluster.maxScore = Math.max(existingCluster.maxScore, score);
        if (!existingCluster.primary.snippet && entry.candidate.snippet) {
          existingCluster.primary = {
            ...existingCluster.primary,
            snippet: entry.candidate.snippet,
          };
        }
      } else {
        clusters.push({
          primary: entry.candidate,
          embedding: vec,
          sourceNames: new Set([entry.source.name]),
          weightSum: weight,
          maxWeight: weight,
          maxScore: score,
        });
      }
    }

    const rankedSignals: PreGatheredSignal[] = clusters
      .map((cluster) => {
        const resonanceCount = cluster.sourceNames.size;
        const freshnessMultiplier = computeFreshnessMultiplier(cluster.primary.publishedAt, now);
        const scoreBonus =
          cluster.maxScore > 0 ? Math.min(Math.log10(cluster.maxScore + 1) * 0.4, 1.5) : 0;
        const priorityScore = Number(
          (
            (cluster.maxWeight * (1 + 0.35 * (resonanceCount - 1)) + scoreBonus) *
            freshnessMultiplier
          ).toFixed(3),
        );
        const preFetchedMaterialId = materialByCanonicalUrl.get(
          canonicalizeSourceUrl(cluster.primary.url),
        );
        return {
          title: cluster.primary.title,
          url: cluster.primary.url,
          ...(cluster.primary.snippet ? { snippet: cluster.primary.snippet.slice(0, 320) } : {}),
          ...(cluster.primary.publishedAt ? { publishedAt: cluster.primary.publishedAt } : {}),
          ...(cluster.primary.author ? { author: cluster.primary.author } : {}),
          ...(cluster.maxScore > 0 ? { score: cluster.maxScore } : {}),
          sourceNames: [...cluster.sourceNames],
          resonanceCount,
          priorityScore,
          ...(preFetchedMaterialId ? { preFetchedMaterialId } : {}),
        };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore);
    // A user-specified topic (or automation keywords) outranks source hotness: keep only signals
    // that mention the requested focus. Pre-fetched materials are always scoped to surviving
    // signals so consumed/dropped URL sources cannot bypass cross-run dedup or empty-signal skip.
    const focusedSignals = focusTerms.length
      ? rankedSignals.filter((signal) => signalMatchesFocus(signal, focusTerms))
      : rankedSignals;
    const freshSignals = focusedSignals.slice(0, MAX_BRIEFING_SIGNALS);
    const focusedMaterialIds = new Set(
      freshSignals
        .map((signal) => signal.preFetchedMaterialId)
        .filter((id): id is string => Boolean(id)),
    );
    const materials = preFetchedMaterials.filter((material) => focusedMaterialIds.has(material.id));

    const briefing: PreGatheredBriefing = {
      gatheredAt: now.toISOString(),
      totalSourcesChecked: resolvedSources.length,
      failedSourceCount,
      rawCandidateCount,
      freshSignals,
      recentArticles,
      sourceReports,
    };

    return {
      briefing,
      preFetchedMaterials: materials,
      resolvedSourceIds: resolvedSources.map((s) => s.id),
    };
  }

  /** Records consumed URLs + optional title embeddings after a ContentPackage is produced. */
  async recordConsumedMaterials(
    plan: ContentPlan,
    contentPackage: ContentPackage,
    jobId: string,
    packageId: string,
    consumedAt: string,
  ): Promise<void> {
    const materials = contentPackage.materials.filter(
      (material) => typeof material.sourceUrl === "string" && material.sourceUrl.trim(),
    );
    if (!materials.length) return;

    const embeddings = await this.options.router.embedTexts(
      materials.map((m) => m.title || m.sourceUrl!),
    );

    if (this.options.consumedSources) {
      await this.options.consumedSources.record({
        scopes: [
          { kind: "identity", id: plan.identityId },
          { kind: "plan", id: plan.id },
        ],
        urls: materials.map((material, index) => ({
          url: material.sourceUrl!,
          title: material.title,
          ...(embeddings?.[index] ? { embedding: embeddings[index] } : {}),
        })),
        jobId,
        packageId,
        consumedAt,
      });
    }

    if (this.options.sourceSignals) {
      const resolvedSources = await this.resolvePlanSources(plan);
      await this.options.sourceSignals.markConsumed(
        resolvedSources.map((s) => s.id),
        materials.map((m) => m.sourceUrl!),
        consumedAt,
      );
    }
  }

  /**
   * Probes bound sources (and optional hotspot query) to decide whether a breaking / multi-source
   * hotspot warrants automatically triggering an automation run.
   */
  async detectHotspot(
    plan: ContentPlan,
    input: { query?: string; keywords?: string[]; now?: Date; signal?: AbortSignal },
  ): Promise<HotspotDetectionResult> {
    const now = input.now ?? this.now();
    const context = createAdHocContext(input.signal, () => now);
    const terms = [
      ...(input.query
        ? input.query
            .split(/[,，\s]+/)
            .map((t) => t.trim().toLowerCase())
            .filter((t) => t.length >= 2)
        : []),
      ...(input.keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean),
    ];

    const gathered = await this.gatherForPlan(plan, context);
    const candidates = gathered.briefing.freshSignals;

    const matching = terms.length
      ? candidates.filter((sig) => {
          const hay = `${sig.title}\n${sig.snippet ?? ""}`.toLowerCase();
          return terms.some((term) => hay.includes(term));
        })
      : candidates;

    // A hotspot fires on multi-source resonance (>= 2 distinct sources) or high priority / hot score.
    const hot = matching.find(
      (sig) =>
        sig.resonanceCount >= 2 ||
        sig.priorityScore >= 1.5 ||
        (typeof sig.score === "number" && sig.score >= 100),
    );
    if (hot) {
      return {
        triggered: true,
        topic: hot.title,
        signalCount: matching.length,
        resonanceCount: hot.resonanceCount,
        reason:
          hot.resonanceCount >= 2
            ? `多源共振热点（${hot.resonanceCount} 个来源同时提及）`
            : `高热突发信号（综合权重 ${hot.priorityScore}）`,
      };
    }

    // If no sources are bound to the plan but a hotspot query is provided, probe ad-hoc search directly.
    if (gathered.resolvedSourceIds.length === 0 && input.query?.trim()) {
      const searched = await this.options.router.searchWeb(input.query.trim(), context, {
        timeRange: "24h",
        limit: 8,
      });
      const dedupScopes = [
        { kind: "identity" as const, id: plan.identityId },
        { kind: "plan" as const, id: plan.id },
      ];
      const covered = this.options.consumedSources
        ? await this.options.consumedSources.findCoveredUrlHashes(
            dedupScopes,
            searched.map((c) => c.url),
          )
        : new Set<string>();
      const fresh = searched.filter((c) => !covered.has(hashCanonicalUrl(c.url)));
      if (fresh.length > 0) {
        return {
          triggered: true,
          topic: fresh[0]!.title,
          signalCount: fresh.length,
          resonanceCount: 1,
          reason: `24 小时内检索到 ${fresh.length} 条未覆盖热点`,
        };
      }
    }

    return {
      triggered: false,
      signalCount: matching.length,
      resonanceCount: matching[0]?.resonanceCount ?? 0,
    };
  }

  async resolvePlanSources(plan: ContentPlan): Promise<Source[]> {
    const allSources = await this.options.workspace.list(WorkspaceKind.Source);
    const idSet = new Set(plan.sourceIds ?? []);
    const tagSet = new Set(
      (plan.sourceTags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean),
    );
    return allSources.filter((source) => {
      if (!source.enabled) return false;
      if (idSet.has(source.id)) return true;
      if (tagSet.size > 0 && source.tags.some((tag) => tagSet.has(tag.trim().toLowerCase()))) {
        return true;
      }
      return false;
    });
  }

  private async pullSiteMonitor(
    source: Extract<Source, { kind: "site-monitor" }>,
    context: ArticleOperationContext,
    diffAgainstSeen: boolean,
  ): Promise<ResearchCandidate[]> {
    assertPublicHttpUrl(source.config.url);
    let html = "";
    if (source.config.useExtension) {
      try {
        const materials = await this.options.router.fetchUrl(source.config.url, context, {
          useExtension: true,
        });
        const linksFromMarkdown = extractMarkdownLinks(
          materials[0]?.content ?? "",
          source.config.url,
          source.config.linkPattern,
        );
        if (linksFromMarkdown.length > 0) {
          return await this.diffSiteMonitorCandidates(
            source.id,
            linksFromMarkdown,
            diffAgainstSeen,
            context.now(),
          );
        }
      } catch {
        // Fall through to direct HTML fetch.
      }
    }
    const response = await this.options.connectors.executeHttp(
      "source.site_monitor",
      {
        url: source.config.url,
        method: "GET",
        headers: {
          "User-Agent": "TrendPublish/4.0",
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
        },
      },
      { signal: context.signal, traceId: context.task.jobId, taskId: context.task.taskId },
    );
    html = response.text();
    const links = extractSiteMonitorLinks(
      html,
      source.config.url,
      source.config.linkPattern,
      Math.max(source.filters?.limit ?? 20, 30),
    );
    return await this.diffSiteMonitorCandidates(source.id, links, diffAgainstSeen, context.now());
  }

  private async diffSiteMonitorCandidates(
    sourceId: string,
    candidates: ResearchCandidate[],
    diffAgainstSeen: boolean,
    now: Date,
  ): Promise<ResearchCandidate[]> {
    if (!diffAgainstSeen || !this.options.sourceSignals || !candidates.length) {
      return candidates;
    }
    const existing = await this.options.sourceSignals.listBySource(sourceId, { limit: 1 });
    if (!existing.length) {
      // First run: return current latest items (they will be persisted by caller)
      return candidates;
    }
    if (this.options.sourceSignals.findByUrlHashes) {
      const byHash = await this.options.sourceSignals.findByUrlHashes(
        sourceId,
        candidates.map((c) => c.url),
      );
      const freshnessCutoff = now.getTime() - SITE_MONITOR_FRESHNESS_MS;
      return candidates.filter((candidate) => {
        const prev = byHash.get(hashCanonicalUrl(candidate.url));
        if (!prev) return true;
        if (prev.consumedAt) return false;
        const discoveredAt = Date.parse(prev.fetchedAt);
        return Number.isFinite(discoveredAt) && discoveredAt >= freshnessCutoff;
      });
    }
    const seen = await this.options.sourceSignals.hasSeenUrlHashes(
      sourceId,
      candidates.map((c) => c.url),
    );
    return candidates.filter((c) => !seen.has(hashCanonicalUrl(c.url)));
  }

  private async pullMediaChannel(
    source: Extract<Source, { kind: "media-channel" }>,
    context: ArticleOperationContext,
  ): Promise<ResearchCandidate[]> {
    const target = source.config.target.trim();
    const limit = Math.max(source.filters?.limit ?? 15, 20);
    const call = {
      signal: context.signal,
      traceId: context.task.jobId,
      taskId: context.task.taskId,
    };

    if (source.config.platform === "podcast-rss") {
      assertPublicHttpUrl(target);
      const response = await this.options.connectors.executeHttp(
        "source.media_channel.podcast",
        { url: target, method: "GET", headers: { "User-Agent": "TrendPublish/4.0" } },
        call,
      );
      const entries = parseFeedXml(response.text(), target);
      return entries.slice(0, limit).map((entry, index) => ({
        id: `podcast-${index}-${crypto.randomUUID()}`,
        title: entry.title,
        url: entry.enclosureUrl || entry.url,
        ...(entry.summary ? { snippet: entry.summary } : {}),
        ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
        ...(entry.author ? { author: entry.author } : {}),
        sourceName: source.name,
      }));
    }

    if (source.config.platform === "youtube-channel") {
      const feedUrl = await this.resolveYoutubeChannelFeedUrl(target, call);
      assertPublicHttpUrl(feedUrl);
      return await this.options.router.browseFeed(
        {
          feedType: SourceFeedType.Rss,
          target: feedUrl,
          limit,
          timeRange: source.filters?.timeRange,
        },
        context,
      );
    }

    // Bilibili UP: use RSSHub `/bilibili/user/video/:mid` (falls back cleanly via router)
    const mid = extractBilibiliMid(target);
    if (!mid) {
      throw new Error(`无法从 “${target}” 解析 B 站 UP 主 UID，请填写数字 UID 或空间链接`);
    }
    return await this.options.router.browseFeed(
      {
        feedType: SourceFeedType.Rsshub,
        target: `/bilibili/user/video/${mid}`,
        limit,
        timeRange: source.filters?.timeRange,
      },
      context,
    );
  }

  private async resolveYoutubeChannelFeedUrl(
    target: string,
    call: { signal?: AbortSignal; traceId?: string; taskId?: string },
  ): Promise<string> {
    if (target.includes("/feeds/videos.xml")) return target;
    if (/^UC[0-9A-Za-z_-]{20,}$/.test(target)) {
      return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(target)}`;
    }
    const channelIdFromUrl = /\/channel\/(UC[0-9A-Za-z_-]{20,})/.exec(target);
    if (channelIdFromUrl?.[1]) {
      return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelIdFromUrl[1])}`;
    }
    const channelUrl = target.startsWith("http")
      ? target
      : `https://www.youtube.com/${target.startsWith("@") ? target : `@${target}`}`;
    assertPublicHttpUrl(channelUrl);
    const response = await this.options.connectors.executeHttp(
      "source.media_channel.youtube_resolve",
      {
        url: channelUrl,
        method: "GET",
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        },
      },
      call,
    );
    const html = response.text();
    const rssMatch =
      /https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=([0-9A-Za-z_-]+)/.exec(html);
    if (rssMatch?.[0]) return rssMatch[0];
    const idMatch = /"externalId":"(UC[0-9A-Za-z_-]{20,})"/.exec(html);
    if (idMatch?.[1]) {
      return `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(idMatch[1])}`;
    }
    throw new Error(`未能解析 YouTube 频道 ID：${target}`);
  }

  private async pullCustomApi(
    source: Extract<Source, { kind: "custom-api" }>,
    context: ArticleOperationContext,
  ): Promise<ResearchCandidate[]> {
    assertPublicHttpUrl(source.config.url);
    const method = source.config.method ?? "GET";
    const safeCustomHeaders: Record<string, string> = {};
    for (const [key, value] of Object.entries(source.config.headers ?? {})) {
      if (!FORBIDDEN_CUSTOM_API_HEADERS.has(key.trim().toLowerCase())) {
        safeCustomHeaders[key] = value;
      }
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      ...safeCustomHeaders,
    };
    const response = await this.options.connectors.executeHttp(
      "source.custom_api",
      {
        url: source.config.url,
        method,
        headers,
        ...(method === "POST" && source.config.body !== undefined
          ? { body: JSON.stringify(source.config.body) }
          : {}),
      },
      { signal: context.signal, traceId: context.task.jobId, taskId: context.task.taskId },
    );
    return extractCustomApiCandidates(response.json(), source.config, source.name);
  }

  private async loadRecentArticleMemories(
    plan: ContentPlan,
    now: Date,
  ): Promise<RecentArticleMemory[]> {
    const cutoff = now.getTime() - RECENT_ARTICLE_WINDOW_MS;
    const packages = await this.options.workspace.list(WorkspaceKind.ContentPackage);
    return packages
      .filter((pkg) => {
        if (pkg.planId !== plan.id && pkg.contentPackage.identity.id !== plan.identityId) {
          return false;
        }
        const created = Date.parse(pkg.createdAt);
        return Number.isFinite(created) && created >= cutoff;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 15)
      .map((pkg) => ({
        title: pkg.contentPackage.document.title,
        synopsis: pkg.contentPackage.master?.synopsis ?? pkg.contentPackage.document.digest,
        publishedAt: pkg.createdAt,
      }));
  }

  private async recordHealth(
    source: Source,
    sample: {
      ok: boolean;
      itemCount?: number;
      error?: string;
      latencyMs: number;
      checkedAt: string;
    },
  ): Promise<void> {
    try {
      const current = await this.options.workspace.get(WorkspaceKind.Source, source.id);
      if (!current) return;
      const prev = current.health;
      const avgLatencyMs = prev?.avgLatencyMs
        ? Math.round(prev.avgLatencyMs * 0.7 + sample.latencyMs * 0.3)
        : sample.latencyMs;
      const nextHealth: SourceHealth = sample.ok
        ? {
            status: (sample.itemCount ?? 0) > 0 ? "ok" : "empty",
            lastCheckedAt: sample.checkedAt,
            lastItemCount: sample.itemCount ?? 0,
            consecutiveFailures: 0,
            avgLatencyMs,
          }
        : {
            status: "error",
            lastCheckedAt: sample.checkedAt,
            lastError: sample.error?.slice(0, 400),
            lastItemCount: 0,
            consecutiveFailures: (prev?.consecutiveFailures ?? 0) + 1,
            avgLatencyMs,
          };
      if (this.options.sourceSignals?.updateSourceHealth) {
        await this.options.sourceSignals.updateSourceHealth(current.id, nextHealth);
      } else {
        const updated = reviseWorkspaceEntity(
          current,
          {
            name: current.name,
            enabled: current.enabled,
            kind: current.kind,
            tags: current.tags,
            priorityWeight: current.priorityWeight,
            config: current.config,
            filters: current.filters,
            health: nextHealth,
          } as Omit<Source, "id" | "revision" | "createdAt" | "updatedAt">,
          new Date(sample.checkedAt),
        );
        await this.options.workspace.save(WorkspaceKind.Source, updated);
      }
      if (
        !sample.ok &&
        this.options.onSourceAlert &&
        shouldFireSourceFailureAlert(nextHealth.consecutiveFailures)
      ) {
        await this.options.onSourceAlert({
          sourceId: current.id,
          sourceName: current.name,
          kind: current.kind,
          consecutiveFailures: nextHealth.consecutiveFailures,
          error: sample.error || "拉取失败",
          checkedAt: sample.checkedAt,
        });
      }
    } catch {
      // Health updates and alert notifications are best-effort and must never fail a run.
    }
  }
}

export function shouldFireSourceFailureAlert(consecutiveFailures: number): boolean {
  return (
    consecutiveFailures === 3 || (consecutiveFailures > 3 && (consecutiveFailures - 3) % 6 === 0)
  );
}

function isAbortLike(value: unknown): value is Error | DOMException {
  return (value instanceof DOMException || value instanceof Error) && value.name === "AbortError";
}

function isTimeoutLike(value: unknown): boolean {
  return (value instanceof DOMException || value instanceof Error) && value.name === "TimeoutError";
}

function abortReason(signal: AbortSignal): Error | DOMException {
  const reason = signal.reason;
  if (reason instanceof Error || reason instanceof DOMException) return reason;
  return new DOMException("任务已取消", "AbortError");
}

/**
 * Only genuine job cancellation should unwind the caller. A per-source timeout uses the same
 * AbortSignal mechanism but must stay a normal per-source failure so health/alerts record it.
 */
function isCancellationAbort(signal: AbortSignal, error?: unknown): boolean {
  if (!signal.aborted) return false;
  if (isTimeoutLike(signal.reason)) return false;
  if (isAbortLike(signal.reason)) return true;
  return Boolean(error && isAbortLike(error));
}

function cancellationError(signal: AbortSignal, error?: unknown): Error | DOMException {
  if (error instanceof Error || error instanceof DOMException) {
    if (isAbortLike(error)) return error;
  }
  return abortReason(signal);
}

function throwIfAbortedSignal(signal: AbortSignal): void {
  if (signal.aborted) throw abortReason(signal);
}

function throwIfCancellationAborted(signal: AbortSignal): void {
  if (isCancellationAbort(signal)) throw cancellationError(signal);
}

export function buildFeedTarget(config: FeedSourceConfig): string {
  switch (config.provider) {
    case SourceFeedType.GithubTrending:
      return `${config.githubLanguage?.trim() || "all"}:${config.githubSince ?? "daily"}`;
    case SourceFeedType.HfPapers:
      return config.hfDate?.trim() || "";
    case SourceFeedType.HnTop:
      return config.hnCategory ?? "front_page";
    case SourceFeedType.Reddit:
      return `${config.redditSubreddit?.trim() || "LocalLLaMA"}:${config.redditSort ?? "hot"}`;
    case SourceFeedType.ProductHunt:
      return "";
    case SourceFeedType.CnHotlist:
      return config.cnPlatform ?? "v2ex";
    case SourceFeedType.Rsshub:
      return config.rsshubRoute?.trim() || "";
  }
}

const FOCUS_FILLER_PATTERN =
  /写一篇|生成一篇|写一篇文章|写文章|生成文章|帮我|请|关于|围绕|主题|文章|内容|选题|角度|谈谈|聊聊|分析一下|介绍一下|写点/g;
const FOCUS_STOP_BIGRAMS = new Set([
  "我们",
  "你们",
  "他们",
  "如何",
  "怎么",
  "什么",
  "为什",
  "为什么",
  "怎么样",
  "是什么",
  "有哪些",
  "这个",
  "那个",
  "以及",
  "一个",
  "一些",
  "可以",
  "需要",
  "进行",
  "通过",
  "对于",
  "目前",
  "现在",
  "最新",
  "今天",
  "今年",
  "相关",
  "发布",
  "推出",
  "上线",
  "更新",
  "升级",
  "功能",
  "新增",
  "调整",
  "消息",
  "报告",
  "行业",
  "市场",
  "新闻",
  "资讯",
  "动态",
  "热点",
  "趋势",
  "指南",
  "教程",
  "攻略",
]);
const FOCUS_STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "but",
  "to",
  "of",
  "in",
  "on",
  "at",
  "by",
  "for",
  "with",
  "from",
  "as",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "how",
  "what",
  "why",
  "when",
  "where",
  "which",
  "who",
  "whom",
  "whose",
  "this",
  "that",
  "these",
  "those",
  "it",
  "its",
  "i",
  "me",
  "my",
  "we",
  "our",
  "you",
  "your",
  "they",
  "their",
  "them",
  "he",
  "she",
  "his",
  "her",
  "do",
  "does",
  "did",
  "have",
  "has",
  "had",
  "can",
  "could",
  "should",
  "would",
  "will",
  "may",
  "might",
  "must",
  "about",
  "into",
  "over",
  "under",
  "between",
  "through",
  "after",
  "before",
  "more",
  "most",
  "some",
  "any",
  "all",
  "not",
  "no",
  "so",
  "too",
  "very",
  "just",
  "also",
  "than",
  "then",
  "use",
  "using",
  "used",
  "best",
  "guide",
  "latest",
  "new",
  "news",
  "update",
  "updates",
  "report",
  "reports",
  "review",
  "reviews",
  "top",
  "list",
  "vs",
  "versus",
  "tutorial",
  "introduction",
  "intro",
  "overview",
  "complete",
  "ultimate",
  "practical",
]);

/**
 * Converts a free-form requested topic/keywords into compact match terms: latin words are matched
 * on word boundaries, CJK runs become bigrams so e.g. "AI 编程工具" still matches a title that
 * only contains "编程". Returns an empty list when no usable focus is provided.
 */
export function extractFocusTerms(focus: PreGatherFocus | undefined): string[] {
  if (!focus) return [];
  // An explicit requested topic is authoritative; automation keywords only act as a fallback when
  // no topic was provided, so a broad keyword cannot re-admit unrelated signals.
  const topic = focus.topic?.trim();
  const sources = topic ? [topic] : (focus.keywords ?? []);
  const terms = new Set<string>();
  for (const source of sources) {
    const normalized = source.trim().toLowerCase();
    if (!normalized) continue;
    const cleaned = normalized.replace(FOCUS_FILLER_PATTERN, " ").replace(/[的了吗呢]+/g, " ");
    for (const token of cleaned.split(/[^\p{L}\p{N}]+/u)) {
      if (!token) continue;
      for (const latin of token.match(/[a-z0-9][a-z0-9.+#-]*/g) ?? []) {
        if (latin.length >= 2 && !FOCUS_STOP_WORDS.has(latin)) terms.add(latin);
      }
      for (const run of token.match(/[\u4e00-\u9fff]+/g) ?? []) {
        if (run.length >= 2 && run.length <= 3) {
          if (!FOCUS_STOP_BIGRAMS.has(run)) terms.add(run);
          continue;
        }
        for (let index = 0; index < run.length - 1; index += 1) {
          const bigram = run.slice(index, index + 2);
          if (!FOCUS_STOP_BIGRAMS.has(bigram)) terms.add(bigram);
        }
      }
    }
  }
  return [...terms];
}

export function signalMatchesFocus(signal: PreGatheredSignal, terms: string[]): boolean {
  const haystack = `${signal.title}\n${signal.snippet ?? ""}`.toLowerCase();
  return terms.some((term) => matchesFocusTerm(haystack, term));
}

function matchesFocusTerm(haystack: string, term: string): boolean {
  if (!/^[a-z0-9]/.test(term)) return haystack.includes(term);
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(haystack);
}

function computeFreshnessMultiplier(publishedAt: string | undefined, now: Date): number {
  if (!publishedAt) return 1;
  const parsed = Date.parse(publishedAt);
  if (!Number.isFinite(parsed)) return 1;
  const ageHours = Math.max(0, (now.getTime() - parsed) / (60 * 60 * 1000));
  if (ageHours <= 12) return 1.3;
  if (ageHours <= 24) return 1.15;
  if (ageHours <= 72) return 1.0;
  if (ageHours <= 168) return 0.85;
  return 0.7;
}

function extractFeedChannelTitle(xml: string): string | undefined {
  const beforeItem = xml.split(/<(?:item|entry)\b/i)[0] ?? xml;
  const match = /<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i.exec(beforeItem);
  if (!match?.[1]) return undefined;
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractBilibiliMid(target: string): string | undefined {
  const pureDigits = /^(\d{1,20})$/.exec(target.trim());
  if (pureDigits?.[1]) return pureDigits[1];
  const fromUrl = /space\.bilibili\.com\/(\d{1,20})/i.exec(target);
  return fromUrl?.[1];
}

function extractMarkdownLinks(
  markdown: string,
  baseUrl: string,
  linkPattern?: string,
): ResearchCandidate[] {
  const regex = /\[([^\]]{6,200})\]\((https?:\/\/[^)\s]+)\)/g;
  const seen = new Set<string>();
  const results: ResearchCandidate[] = [];
  let match: RegExpExecArray | null;
  const baseHost = new URL(baseUrl).hostname;
  while ((match = regex.exec(markdown)) !== null) {
    const title = match[1]!.trim();
    const url = match[2]!.trim();
    if (seen.has(url)) continue;
    if (linkPattern && !url.toLowerCase().includes(linkPattern.toLowerCase())) continue;
    try {
      if (!linkPattern && new URL(url).hostname !== baseHost) continue;
    } catch {
      continue;
    }
    seen.add(url);
    results.push({
      id: `site-monitor-md-${results.length}-${crypto.randomUUID()}`,
      title,
      url,
      sourceName: baseHost,
    });
  }
  return results;
}

function createAdHocContext(
  signal: AbortSignal | undefined,
  now: () => Date,
): ArticleOperationContext {
  const controller = new AbortController();
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  }
  return {
    signal: controller.signal,
    now,
    task: {
      jobId: "preview",
      taskId: "preview",
      scope: () => {
        throw new Error("preview context does not support nested tasks");
      },
      run: async (_meta: unknown, fn: (sig: AbortSignal) => Promise<unknown>) =>
        fn(controller.signal),
    } as unknown as ArticleOperationContext["task"],
  };
}
