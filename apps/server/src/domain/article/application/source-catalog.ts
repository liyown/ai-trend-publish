import { parse, type DefaultTreeAdapterTypes } from "parse5";
import {
  SourceFeedType,
  SourceKind,
  SourceTimeRange,
  type CustomApiSourceConfig,
  type SaveSourcePayload,
  type SourceFilters,
  type SourcePackDefinition,
} from "@trendpublish/contracts";
import { decodeXmlEntities, filterCandidatesByTimeRange } from "#connectors";
import type { ResearchCandidate } from "../extensions.ts";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;
type TextNode = DefaultTreeAdapterTypes.TextNode;

const IGNORED_LINK_PATTERNS = [
  /\/(?:login|signin|signup|register|logout|account|settings|privacy|terms|about|contact|careers|jobs|pricing|search|tag|tags|category|categories|author|authors|page|archive|feed|rss|sitemap)\b/i,
  /\.(?:png|jpg|jpeg|gif|webp|svg|ico|css|js|xml|json|zip|gz|tar)$/i,
];

const NAV_CHROME_TAGS = new Set(["nav", "header", "footer", "aside"]);

export const SOURCE_PACKS: readonly SourcePackDefinition[] = [
  {
    id: "ai-engineering-frontier",
    name: "AI 工程与前沿论文雷达",
    description:
      "追踪 Hugging Face 每日高赞论文、GitHub AI 热榜、HN、r/LocalLLaMA 与 Anthropic 官方动态。",
    tags: ["AI", "工程"],
    sources: [
      {
        name: "Hugging Face Daily Papers",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["AI", "论文"],
        priorityWeight: 1.5,
        config: { provider: SourceFeedType.HfPapers },
        filters: { timeRange: SourceTimeRange.ThreeDays, limit: 12 },
      },
      {
        name: "GitHub Trending（全语言每日）",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["AI", "开源"],
        priorityWeight: 1.3,
        config: {
          provider: SourceFeedType.GithubTrending,
          githubLanguage: "all",
          githubSince: "daily",
        },
        filters: { limit: 15 },
      },
      {
        name: "Hacker News 首页热榜",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["AI", "工程"],
        priorityWeight: 1.2,
        config: { provider: SourceFeedType.HnTop, hnCategory: "front_page" },
        filters: { minScore: 80, timeRange: SourceTimeRange.Day, limit: 15 },
      },
      {
        name: "Reddit r/LocalLLaMA",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["AI", "开源"],
        priorityWeight: 1.1,
        config: {
          provider: SourceFeedType.Reddit,
          redditSubreddit: "LocalLLaMA",
          redditSort: "hot",
        },
        filters: { minScore: 50, timeRange: SourceTimeRange.ThreeDays, limit: 12 },
      },
      {
        name: "Anthropic 官方新闻监控",
        enabled: true,
        kind: SourceKind.SiteMonitor,
        tags: ["AI", "官方"],
        priorityWeight: 2.0,
        config: { url: "https://www.anthropic.com/news", linkPattern: "/news/" },
        filters: { limit: 10 },
      },
    ],
  },
  {
    id: "cn-tech-express",
    name: "中文科技与创投快讯包",
    description: "聚合 36 氪、少数派、V2EX 热榜、IT 之家与虎嗅，开箱即跑中文科技日报。",
    tags: ["中文科技", "创投"],
    sources: [
      {
        name: "36 氪快讯与深度",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["中文科技", "创投"],
        priorityWeight: 1.4,
        config: { provider: SourceFeedType.CnHotlist, cnPlatform: "36kr" },
        filters: { timeRange: SourceTimeRange.Day, limit: 15 },
      },
      {
        name: "少数派",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["中文科技", "效率"],
        priorityWeight: 1.2,
        config: { provider: SourceFeedType.CnHotlist, cnPlatform: "sspai" },
        filters: { timeRange: SourceTimeRange.ThreeDays, limit: 12 },
      },
      {
        name: "V2EX 热门讨论",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["中文科技", "开发者"],
        priorityWeight: 1.0,
        config: { provider: SourceFeedType.CnHotlist, cnPlatform: "v2ex" },
        filters: {
          excludeKeywords: ["相亲", "租房", "求职", "招聘", "出二手"],
          minScore: 20,
          limit: 15,
        },
      },
      {
        name: "IT 之家",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["中文科技", "数码"],
        priorityWeight: 1.0,
        config: { provider: SourceFeedType.CnHotlist, cnPlatform: "ithome" },
        filters: { timeRange: SourceTimeRange.Day, limit: 15 },
      },
      {
        name: "虎嗅网",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["中文科技", "商业"],
        priorityWeight: 1.2,
        config: { provider: SourceFeedType.CnHotlist, cnPlatform: "huxiu" },
        filters: { timeRange: SourceTimeRange.ThreeDays, limit: 12 },
      },
    ],
  },
  {
    id: "indie-saas-radar",
    name: "独立开发与出海观察",
    description: "跟踪 Product Hunt 新品、Show HN、GitHub TypeScript 热榜与 SaaS 社区。",
    tags: ["出海", "产品"],
    sources: [
      {
        name: "Product Hunt 每日新品",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["出海", "产品"],
        priorityWeight: 1.5,
        config: { provider: SourceFeedType.ProductHunt },
        filters: { timeRange: SourceTimeRange.ThreeDays, limit: 15 },
      },
      {
        name: "Show HN 独立项目",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["出海", "独立开发"],
        priorityWeight: 1.3,
        config: { provider: SourceFeedType.HnTop, hnCategory: "show_hn" },
        filters: { minScore: 30, timeRange: SourceTimeRange.ThreeDays, limit: 15 },
      },
      {
        name: "GitHub TypeScript 周榜",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["开源", "独立开发"],
        priorityWeight: 1.1,
        config: {
          provider: SourceFeedType.GithubTrending,
          githubLanguage: "typescript",
          githubSince: "weekly",
        },
        filters: { limit: 12 },
      },
      {
        name: "Reddit r/SaaS",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["出海", "SaaS"],
        priorityWeight: 1.0,
        config: { provider: SourceFeedType.Reddit, redditSubreddit: "SaaS", redditSort: "hot" },
        filters: { minScore: 20, timeRange: SourceTimeRange.Week, limit: 10 },
      },
    ],
  },
  {
    id: "cn-social-ecosystem",
    name: "中文深度生态与剪藏套件",
    description:
      "涵盖知乎热榜（RSSHub 模板）、微信公众号全网热议搜索，以及专属「浏览器剪藏信号源」。",
    tags: ["中文生态", "深度"],
    sources: [
      {
        name: "知乎热榜（RSSHub）",
        enabled: true,
        kind: SourceKind.Feed,
        tags: ["中文生态", "知乎"],
        priorityWeight: 1.2,
        config: { provider: SourceFeedType.Rsshub, rsshubRoute: "/zhihu/hot" },
        filters: { limit: 15 },
      },
      {
        name: "公众号行业深度检索",
        enabled: true,
        kind: SourceKind.Search,
        tags: ["中文生态", "公众号"],
        priorityWeight: 1.3,
        config: {
          query: "AI Agent 工程实践 复盘",
          language: "zh-CN",
          includeDomains: ["mp.weixin.qq.com", "zhuanlan.zhihu.com"],
        },
        filters: { timeRange: SourceTimeRange.Week, limit: 10 },
      },
      {
        name: "浏览器剪藏信号源",
        enabled: true,
        kind: SourceKind.Webhook,
        tags: ["中文生态", "剪藏"],
        priorityWeight: 2.0,
        config: {
          description: "接收浏览器扩展一键剪藏的微信/知乎/小红书高价值文章，供定时任务消费。",
        },
        filters: { limit: 20 },
      },
    ],
  },
];

export function findSourcePack(packId: string): SourcePackDefinition | undefined {
  return SOURCE_PACKS.find((pack) => pack.id === packId);
}

/** Parses standard OPML 1.0/2.0 XML into ready-to-save RSS Source payloads, preserving folder tags. */
export function parseOpmlFeeds(opmlXml: string, extraTags: string[] = []): SaveSourcePayload[] {
  const results: SaveSourcePayload[] = [];
  const seenUrls = new Set<string>();
  const folderStack: string[] = [];

  const tokenRegex = /<(\/?)outline\b([^>]*)(\/?)>/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(opmlXml)) !== null) {
    const isClosing = match[1] === "/";
    const attrsRaw = match[2] ?? "";
    const isSelfClosing = match[3] === "/";

    if (isClosing) {
      folderStack.pop();
      continue;
    }

    const xmlUrl = readXmlAttr(attrsRaw, "xmlUrl");
    const title = readXmlAttr(attrsRaw, "title") || readXmlAttr(attrsRaw, "text") || "";

    if (xmlUrl) {
      const normalizedUrl = xmlUrl.trim();
      if (/^https?:\/\//i.test(normalizedUrl) && !seenUrls.has(normalizedUrl)) {
        seenUrls.add(normalizedUrl);
        const tags = [
          ...new Set([...extraTags, ...folderStack].map((t) => t.trim()).filter(Boolean)),
        ];
        results.push({
          name: (title.trim() || hostnameLabel(normalizedUrl)).slice(0, 120),
          enabled: true,
          kind: SourceKind.Rss,
          tags: tags.slice(0, 20),
          priorityWeight: 1,
          config: { url: normalizedUrl },
          filters: { limit: 15 },
        });
      }
      if (!isSelfClosing) {
        // Rare nested outline inside an rss outline; push placeholder so closing tag stays balanced.
        folderStack.push("");
      }
    } else if (!isSelfClosing) {
      folderStack.push(title.trim());
    }
  }
  return results;
}

/** Finds `<link rel="alternate" type="application/rss+xml|atom+xml">` feed URLs inside HTML. */
export function discoverFeedsFromHtml(
  html: string,
  pageUrl: string,
): Array<{ title?: string; url: string }> {
  const doc = parse(html);
  const links = collectElements(doc, (el) => el.tagName === "link");
  const found: Array<{ title?: string; url: string }> = [];
  const seen = new Set<string>();

  for (const link of links) {
    const rel = (getAttr(link, "rel") ?? "").toLowerCase();
    const type = (getAttr(link, "type") ?? "").toLowerCase();
    const href = getAttr(link, "href")?.trim();
    if (!href) continue;
    const isFeedType =
      type.includes("rss") ||
      type.includes("atom") ||
      type === "application/xml" ||
      type === "text/xml";
    if (!rel.includes("alternate") || !isFeedType) continue;
    try {
      const absolute = new URL(href, pageUrl).toString();
      if (!/^https?:\/\//i.test(absolute) || seen.has(absolute)) continue;
      seen.add(absolute);
      const title = getAttr(link, "title")?.trim();
      found.push({ url: absolute, ...(title ? { title } : {}) });
    } catch {
      // Skip invalid URLs.
    }
  }
  return found;
}

/**
 * Extracts article/post links from a blog or news listing page while ignoring navigation chrome,
 * pagination, and boilerplate footer links.
 */
export function extractSiteMonitorLinks(
  html: string,
  pageUrl: string,
  linkPattern?: string,
  limit = 30,
): ResearchCandidate[] {
  const doc = parse(html);
  let baseUrl: URL;
  try {
    baseUrl = new URL(pageUrl);
  } catch {
    return [];
  }

  let patternRegex: RegExp | undefined;
  const trimmedPattern = linkPattern?.trim();
  // Only treat explicit `/pattern/` syntax as regex (with length & nested-quantifier guard against ReDoS);
  // plain text patterns (e.g. "/news/") match as fast, safe case-insensitive substrings.
  if (
    trimmedPattern &&
    trimmedPattern.length >= 3 &&
    trimmedPattern.length <= 122 &&
    trimmedPattern.startsWith("/") &&
    trimmedPattern.endsWith("/") &&
    trimmedPattern.slice(1, -1).includes("\\")
  ) {
    const inner = trimmedPattern.slice(1, -1);
    const hasNestedQuantifier = /\([^)]*[+*][^)]*\)[+*?]/.test(inner);
    if (!hasNestedQuantifier) {
      try {
        patternRegex = new RegExp(inner, "i");
      } catch {
        patternRegex = undefined;
      }
    }
  }

  const anchors = collectContentAnchors(doc);
  const candidates: ResearchCandidate[] = [];
  const seen = new Set<string>();
  const baseNormalized = baseUrl.toString().replace(/\/+$/, "");

  for (const anchor of anchors) {
    const href = getAttr(anchor, "href")?.trim();
    if (
      !href ||
      href.startsWith("#") ||
      href.startsWith("javascript:") ||
      href.startsWith("mailto:")
    ) {
      continue;
    }
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
    resolved.hash = "";
    const resolvedStr = resolved.toString();
    if (resolvedStr.replace(/\/+$/, "") === baseNormalized) continue;
    if (seen.has(resolvedStr)) continue;

    // Require same site unless user explicitly wrote a pattern matching external URLs
    if (!trimmedPattern && resolved.hostname !== baseUrl.hostname) continue;
    if (IGNORED_LINK_PATTERNS.some((re) => re.test(resolved.pathname))) continue;

    if (trimmedPattern) {
      const matched = patternRegex
        ? patternRegex.test(resolvedStr)
        : resolvedStr.toLowerCase().includes(trimmedPattern.toLowerCase());
      if (!matched) continue;
    } else {
      // Heuristic: article URLs usually have deeper path segments than bare top-level pages
      const segments = resolved.pathname.split("/").filter(Boolean);
      if (segments.length < 2 && resolved.pathname.length < 18) continue;
    }

    const title = extractPlainText(anchor).replace(/\s+/g, " ").trim();
    if (title.length < 6) continue;
    seen.add(resolvedStr);
    candidates.push({
      id: `site-monitor-${candidates.length}-${crypto.randomUUID()}`,
      title: title.slice(0, 240),
      url: resolvedStr,
      sourceName: baseUrl.hostname,
    });
    if (candidates.length >= limit) break;
  }

  return candidates;
}

/** Extracts normalized candidates from an arbitrary JSON API response using dot-path mapping. */
export function extractCustomApiCandidates(
  json: unknown,
  config: CustomApiSourceConfig,
  sourceName: string,
): ResearchCandidate[] {
  const target = config.itemsPath?.trim() ? readDotPath(json, config.itemsPath.trim()) : json;
  if (!Array.isArray(target)) {
    throw new Error(
      config.itemsPath?.trim()
        ? `自定义 API 响应中路径 “${config.itemsPath}” 不是数组`
        : "自定义 API 响应根节点不是数组，请填写列表路径（itemsPath）",
    );
  }
  const results: ResearchCandidate[] = [];
  for (const [index, row] of target.entries()) {
    const rawUrl = readDotPath(row, config.urlField);
    if (typeof rawUrl !== "string" || !rawUrl.trim()) continue;
    const url = rawUrl.trim();
    if (!isHttpUrl(url)) continue;
    const rawTitle = readDotPath(row, config.titleField);
    const title = typeof rawTitle === "string" && rawTitle.trim() ? rawTitle.trim() : url;
    const rawSummary = config.summaryField ? readDotPath(row, config.summaryField) : undefined;
    const rawPublished = config.publishedAtField
      ? readDotPath(row, config.publishedAtField)
      : undefined;
    const rawScore = config.scoreField ? readDotPath(row, config.scoreField) : undefined;
    const rawAuthor = config.authorField ? readDotPath(row, config.authorField) : undefined;
    const score =
      typeof rawScore === "number"
        ? rawScore
        : typeof rawScore === "string" && rawScore.trim() && Number.isFinite(Number(rawScore))
          ? Number(rawScore)
          : undefined;
    const publishedAt = normalizeTimestamp(rawPublished);
    results.push({
      id: `custom-api-${index}-${crypto.randomUUID()}`,
      title,
      url,
      ...(typeof rawSummary === "string" && rawSummary.trim()
        ? { snippet: rawSummary.trim().slice(0, 500) }
        : {}),
      ...(publishedAt ? { publishedAt } : {}),
      ...(typeof rawAuthor === "string" && rawAuthor.trim() ? { author: rawAuthor.trim() } : {}),
      ...(score !== undefined ? { score } : {}),
      sourceName,
    });
  }
  return results;
}

/** Applies per-source signal-to-noise filters and reports exact rejection reasons for preview UI. */
export function applySourceFilters(
  candidates: ResearchCandidate[],
  filters?: SourceFilters,
  now = new Date(),
): {
  kept: ResearchCandidate[];
  rejected: Array<{ candidate: ResearchCandidate; reason: string }>;
} {
  if (!filters) {
    return { kept: candidates, rejected: [] };
  }
  const timeValidIds = new Set(
    filterCandidatesByTimeRange(candidates, filters.timeRange, now).map((item) => item.id),
  );
  const includes = (filters.includeKeywords ?? [])
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);
  const excludes = (filters.excludeKeywords ?? [])
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean);

  const kept: ResearchCandidate[] = [];
  const rejected: Array<{ candidate: ResearchCandidate; reason: string }> = [];

  for (const candidate of candidates) {
    if (!timeValidIds.has(candidate.id)) {
      rejected.push({ candidate, reason: `超出时间窗口（${filters.timeRange}）` });
      continue;
    }
    const haystack = `${candidate.title}\n${candidate.snippet ?? ""}`.toLowerCase();
    if (excludes.length) {
      const hitExclude = excludes.find((kw) => haystack.includes(kw));
      if (hitExclude) {
        rejected.push({ candidate, reason: `命中排除词 “${hitExclude}”` });
        continue;
      }
    }
    if (includes.length && !includes.some((kw) => haystack.includes(kw))) {
      rejected.push({ candidate, reason: "未命中任何包含关键词" });
      continue;
    }
    if (typeof filters.minScore === "number" && filters.minScore > 0) {
      if (typeof candidate.score === "number" && candidate.score < filters.minScore) {
        rejected.push({
          candidate,
          reason: `热度分 ${candidate.score} 低于阈值 ${filters.minScore}`,
        });
        continue;
      }
    }
    kept.push(candidate);
  }

  const limit = filters.limit ?? 20;
  if (kept.length > limit) {
    for (const overflow of kept.slice(limit)) {
      rejected.push({ candidate: overflow, reason: `超出返回上限（${limit}）` });
    }
    return { kept: kept.slice(0, limit), rejected };
  }
  return { kept, rejected };
}

/** Deterministic bilingual (Chinese + English) title similarity in [0, 1] for cross-source clustering. */
export function titleSimilarity(left: string, right: string): number {
  const a = normalizeTitle(left);
  const b = normalizeTitle(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 10 && b.length >= 10 && (a.includes(b) || b.includes(a))) {
    return 0.92;
  }
  const leftBigrams = charBigrams(a);
  const rightBigrams = charBigrams(b);
  let bigramScore = 0;
  if (leftBigrams.size && rightBigrams.size) {
    let overlap = 0;
    for (const gram of leftBigrams) if (rightBigrams.has(gram)) overlap += 1;
    bigramScore = (2 * overlap) / (leftBigrams.size + rightBigrams.size);
  }
  const leftWords = wordSet(left);
  const rightWords = wordSet(right);
  let wordScore = 0;
  if (leftWords.size && rightWords.size) {
    let overlap = 0;
    for (const token of leftWords) if (rightWords.has(token)) overlap += 1;
    wordScore = (2 * overlap) / (leftWords.size + rightWords.size);
  }
  return Math.max(bigramScore, wordScore);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]+/gu, "")
    .trim();
}

function charBigrams(value: string): Set<string> {
  const grams = new Set<string>();
  for (let i = 0; i < value.length - 1; i += 1) {
    grams.add(value.slice(i, i + 2));
  }
  return grams;
}

function wordSet(value: string): Set<string> {
  const matches = value.toLowerCase().match(/[a-z0-9]{2,}|[\u4e00-\u9fff]{2,}/g) ?? [];
  return new Set(matches);
}

function isHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function readDotPath(target: unknown, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let current: unknown = target;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function normalizeTimestamp(raw: unknown): string | undefined {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw < 10_000_000_000 ? raw * 1000 : raw;
    return new Date(ms).toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return undefined;
}

function readXmlAttr(attrsRaw: string, name: string): string | undefined {
  const regex = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = regex.exec(attrsRaw);
  const value = match?.[1] ?? match?.[2];
  return value !== undefined ? decodeXmlEntities(value) : undefined;
}

function hostnameLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./i, "");
  } catch {
    return rawUrl;
  }
}

function isElement(node: Node): node is Element {
  return "tagName" in node;
}

function isText(node: Node): node is TextNode {
  return node.nodeName === "#text";
}

function getAttr(el: Element, name: string): string | undefined {
  return el.attrs.find((attr) => attr.name.toLowerCase() === name.toLowerCase())?.value;
}

function collectElements(
  root: Node,
  predicate: (el: Element) => boolean,
  out: Element[] = [],
): Element[] {
  if (isElement(root)) {
    if (predicate(root)) out.push(root);
    for (const child of root.childNodes) collectElements(child, predicate, out);
  } else if ("childNodes" in root && Array.isArray(root.childNodes)) {
    for (const child of root.childNodes) collectElements(child, predicate, out);
  }
  return out;
}

function collectContentAnchors(root: Node, out: Element[] = []): Element[] {
  if (isElement(root)) {
    const tag = root.tagName.toLowerCase();
    if (NAV_CHROME_TAGS.has(tag) || tag === "script" || tag === "style") return out;
    if (tag === "a") {
      out.push(root);
      return out;
    }
    for (const child of root.childNodes) collectContentAnchors(child, out);
  } else if ("childNodes" in root && Array.isArray(root.childNodes)) {
    for (const child of root.childNodes) collectContentAnchors(child, out);
  }
  return out;
}

function extractPlainText(node: Node): string {
  if (isText(node)) return node.value;
  if (isElement(node)) {
    if (node.tagName === "script" || node.tagName === "style") return "";
    return node.childNodes.map(extractPlainText).join(" ");
  }
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    return node.childNodes.map(extractPlainText).join(" ");
  }
  return "";
}
