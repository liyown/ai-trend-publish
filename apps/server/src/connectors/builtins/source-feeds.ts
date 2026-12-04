import { z } from "zod";
import { SourceFeedType } from "@trendpublish/contracts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { assertPublicHttpUrl } from "../url-policy.ts";
import type { CallContext, SourceCandidate, SourceFeedClient, SourceFeedInput } from "../types.ts";
import { decodeXmlEntities, filterCandidatesByTimeRange, parseFeedXml } from "./source-parsers.ts";

const empty = z.object({});
const feedOp = { name: "source.feed", capability: "source-feed" } as const;

// ── 1. RSSHub ────────────────────────────────────────────────────────────────

const rsshubSettingsSchema = z.object({
  baseUrl: z.string().url().default("https://rsshub.app"),
});
const rsshubCredentialsSchema = z.object({
  accessKey: z.string().min(1).optional(),
});

export const rsshubConnector = defineConnector({
  id: "rsshub",
  version: 1,
  displayName: "RSSHub",
  description:
    "接入自建或公共 RSSHub 实例，用路由一键订阅微博、B 站、即刻、知乎、36 氪、小红书等全网动态。",
  category: ConnectorCategory.Source,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: rsshubSettingsSchema,
  credentialsSchema: rsshubCredentialsSchema,
  fields: [
    {
      key: "baseUrl",
      location: "settings",
      label: "RSSHub 实例地址",
      input: "url",
      required: true,
      defaultValue: "https://rsshub.app",
      placeholder: "https://rsshub.example.com",
      order: 10,
    },
    {
      key: "accessKey",
      location: "credentials",
      label: "Access Key（自建加密实例可选）",
      input: "password",
      required: false,
      order: 20,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "source-feed": new RsshubFeedClient(context) };
  },
  async check(context, signal) {
    const client = new RsshubFeedClient(context);
    const items = await client.list(
      { feedType: SourceFeedType.Rsshub, target: "/github/trending/daily/any", limit: 1 },
      { signal },
    );
    return `已连接 RSSHub，测试路由返回 ${items.length} 条条目`;
  },
});

class RsshubFeedClient implements SourceFeedClient {
  constructor(
    private readonly context: ConnectorCreateContext<
      z.infer<typeof rsshubSettingsSchema>,
      z.infer<typeof rsshubCredentialsSchema>
    >,
  ) {}

  async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
    const base = this.context.settings.baseUrl.replace(/\/+$/, "");
    assertPublicHttpUrl(base);
    const route = input.target.trim().startsWith("http")
      ? input.target.trim()
      : `${base}/${input.target.trim().replace(/^\/+/, "")}`;
    const url = new URL(route);
    if (this.context.credentials.accessKey && !url.searchParams.has("key")) {
      url.searchParams.set("key", this.context.credentials.accessKey);
    }
    assertPublicHttpUrl(url.toString());
    const response = await this.context.execute(
      feedOp,
      { url: url.toString(), method: "GET" },
      call,
    );
    const entries = parseFeedXml(response.text(), url.toString());
    const candidates: SourceCandidate[] = entries.map((entry, index) => ({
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
}

// ── 2. GitHub Trending ───────────────────────────────────────────────────────

type EmptyFeedContext = ConnectorCreateContext<Record<string, never>, Record<string, never>>;

function createGithubTrendingClient(context: EmptyFeedContext): SourceFeedClient {
  return {
    async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
      const [rawLang = "", rawSince = "daily"] = input.target
        .trim()
        .split(":")
        .map((part) => part.trim());
      const since = ["daily", "weekly", "monthly"].includes(rawSince) ? rawSince : "daily";
      const langPath =
        rawLang && rawLang !== "all" ? `/${encodeURIComponent(rawLang.toLowerCase())}` : "";
      const url = `https://github.com/trending${langPath}?since=${since}`;
      const response = await context.execute(
        feedOp,
        {
          url,
          method: "GET",
          headers: {
            "User-Agent": "TrendPublish/4.0",
            Accept: "text/html",
          },
        },
        call,
      );
      const html = response.text();
      return parseGithubTrendingHtml(html).slice(0, input.limit ?? 20);
    },
  };
}

export const githubTrendingConnector = defineConnector({
  id: "github-trending",
  version: 1,
  displayName: "GitHub Trending",
  description: "免 Key 拉取 GitHub 每日 / 每周 / 每月热门开源项目榜单（支持按编程语言筛选）。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return { "source-feed": createGithubTrendingClient(context) };
  },
  async check(context, signal) {
    const items = await createGithubTrendingClient(context).list(
      { feedType: SourceFeedType.GithubTrending, target: "all:daily", limit: 3 },
      { signal },
    );
    return `已拉取 GitHub Trending，返回 ${items.length} 个热门仓库`;
  },
});

export function parseGithubTrendingHtml(html: string): SourceCandidate[] {
  const articles = [
    ...html.matchAll(/<article\b[^>]*class="[^"]*Box-row[^"]*"[^>]*>([\s\S]*?)<\/article>/gi),
  ];
  const results: SourceCandidate[] = [];
  for (const [index, match] of articles.entries()) {
    const block = match[1] ?? "";
    const repoMatch = /<h2[^>]*>[\s\S]*?<a[^>]*href="(\/[^/"\s]+\/[^/"\s]+)"/i.exec(block);
    if (!repoMatch?.[1]) continue;
    const repoPath = repoMatch[1].trim();
    const repoName = repoPath.replace(/^\//, "");
    const descMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block);
    const desc = descMatch?.[1]
      ? decodeXmlEntities(descMatch[1].replace(/<[^>]+>/g, " "))
          .replace(/\s+/g, " ")
          .trim()
      : "";
    const starsTodayMatch = /([\d,]+)\s+stars\s+(?:today|this week|this month)/i.exec(block);
    const score = starsTodayMatch?.[1]
      ? Number.parseInt(starsTodayMatch[1].replaceAll(",", ""), 10)
      : undefined;
    results.push({
      id: `github-trending-${index}-${crypto.randomUUID()}`,
      title: repoName,
      url: `https://github.com${repoPath}`,
      ...(desc ? { snippet: desc } : {}),
      ...(Number.isFinite(score) ? { score } : {}),
      sourceName: "github-trending",
    });
  }
  return results;
}

// ── 3. Hugging Face Daily Papers ─────────────────────────────────────────────

function createHfPapersClient(context: EmptyFeedContext): SourceFeedClient {
  return {
    async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
      const dateParam = /^\d{4}-\d{2}-\d{2}$/.test(input.target.trim())
        ? `?date=${input.target.trim()}`
        : "";
      const response = await context.execute(
        feedOp,
        {
          url: `https://huggingface.co/api/daily_papers${dateParam}`,
          method: "GET",
          headers: { Accept: "application/json" },
        },
        call,
      );
      const rows = response.json<
        Array<{
          title?: string;
          publishedAt?: string;
          paper?: {
            id?: string;
            title?: string;
            summary?: string;
            upvotes?: number;
            publishedAt?: string;
            authors?: Array<{ name?: string }>;
          };
        }>
      >();
      const candidates: SourceCandidate[] = (Array.isArray(rows) ? rows : [])
        .map((row, index): SourceCandidate | undefined => {
          const paperId = row.paper?.id;
          if (!paperId) return undefined;
          const title = row.paper?.title || row.title || paperId;
          return {
            id: `hf-papers-${index}-${crypto.randomUUID()}`,
            title,
            url: `https://arxiv.org/abs/${paperId}`,
            ...(row.paper?.summary ? { snippet: row.paper.summary.slice(0, 400) } : {}),
            ...(row.paper?.publishedAt || row.publishedAt
              ? { publishedAt: row.paper?.publishedAt || row.publishedAt }
              : {}),
            ...(row.paper?.authors?.[0]?.name ? { author: row.paper.authors[0].name } : {}),
            ...(typeof row.paper?.upvotes === "number" ? { score: row.paper.upvotes } : {}),
            sourceName: "hf-papers",
          };
        })
        .filter((item): item is SourceCandidate => Boolean(item));
      return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, input.limit ?? 20);
    },
  };
}

export const hfPapersConnector = defineConnector({
  id: "hf-papers",
  version: 1,
  displayName: "Hugging Face Daily Papers",
  description: "免 Key 拉取 Hugging Face 每日高赞 AI 论文榜单（含点赞数、摘要与 arXiv 原文链接）。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return { "source-feed": createHfPapersClient(context) };
  },
  async check(context, signal) {
    const items = await createHfPapersClient(context).list(
      { feedType: SourceFeedType.HfPapers, target: "", limit: 3 },
      { signal },
    );
    return `已拉取 Hugging Face Daily Papers，返回 ${items.length} 篇论文`;
  },
});

// ── 4. Hacker News Top / Best / Show HN ──────────────────────────────────────

function createHnTopClient(context: EmptyFeedContext): SourceFeedClient {
  return {
    async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
      const target = input.target.trim().toLowerCase();
      const tag =
        target === "show" || target === "show_hn"
          ? "show_hn"
          : target === "ask" || target === "ask_hn"
            ? "ask_hn"
            : "front_page";
      const limit = input.limit ?? 20;
      const response = await context.execute(
        feedOp,
        {
          url: `https://hn.algolia.com/api/v1/search?tags=${tag}&hitsPerPage=${limit}`,
          method: "GET",
          headers: { Accept: "application/json" },
        },
        call,
      );
      const data = response.json<{
        hits?: Array<{
          objectID?: string;
          title?: string;
          url?: string;
          author?: string;
          points?: number;
          num_comments?: number;
          created_at?: string;
        }>;
      }>();
      const candidates: SourceCandidate[] = (data.hits ?? []).map((hit, index) => ({
        id: `hn-top-${index}-${crypto.randomUUID()}`,
        title: hit.title || `HN #${hit.objectID ?? index}`,
        url: hit.url || `https://news.ycombinator.com/item?id=${hit.objectID}`,
        snippet: `Points: ${hit.points ?? 0} · Comments: ${hit.num_comments ?? 0}`,
        ...(hit.created_at ? { publishedAt: hit.created_at } : {}),
        ...(hit.author ? { author: hit.author } : {}),
        ...(typeof hit.points === "number" ? { score: hit.points } : {}),
        sourceName: "hn-top",
      }));
      return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, limit);
    },
  };
}

export const hnTopConnector = defineConnector({
  id: "hn-top",
  version: 1,
  displayName: "Hacker News 热榜",
  description:
    "免 Key 拉取 Hacker News 首页热榜（front_page / show_hn / ask_hn），带点赞分与评论数。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return { "source-feed": createHnTopClient(context) };
  },
  async check(context, signal) {
    const items = await createHnTopClient(context).list(
      { feedType: SourceFeedType.HnTop, target: "front_page", limit: 3 },
      { signal },
    );
    return `已拉取 Hacker News 热榜，返回 ${items.length} 条帖子`;
  },
});

// ── 5. Reddit Subreddit Feed ─────────────────────────────────────────────────

function createRedditClient(context: EmptyFeedContext): SourceFeedClient {
  return {
    async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
      const [rawSub = "LocalLLaMA", rawSort = "hot"] = input.target
        .trim()
        .replace(/^r\//i, "")
        .split(":")
        .map((p) => p.trim());
      const subreddit = rawSub || "LocalLLaMA";
      const sort = ["hot", "top", "new", "rising"].includes(rawSort) ? rawSort : "hot";
      const limit = Math.min(input.limit ?? 20, 50);
      const response = await context.execute(
        feedOp,
        {
          url: `https://www.reddit.com/r/${encodeURIComponent(subreddit)}/${sort}.json?limit=${limit}&t=week`,
          method: "GET",
          headers: {
            "User-Agent": "TrendPublish/4.0 (Open Source Editorial Workbench)",
            Accept: "application/json",
          },
        },
        call,
      );
      const json = response.json<{
        data?: {
          children?: Array<{
            data?: {
              id?: string;
              title?: string;
              url?: string;
              permalink?: string;
              selftext?: string;
              author?: string;
              score?: number;
              created_utc?: number;
            };
          }>;
        };
      }>();
      const candidates: SourceCandidate[] = (json.data?.children ?? [])
        .map((child, index): SourceCandidate | undefined => {
          const post = child.data;
          if (!post?.title) return undefined;
          const targetUrl =
            post.url && !post.url.includes("reddit.com/r/")
              ? post.url
              : `https://www.reddit.com${post.permalink ?? ""}`;
          return {
            id: `reddit-${index}-${crypto.randomUUID()}`,
            title: post.title,
            url: targetUrl,
            ...(post.selftext ? { snippet: post.selftext.slice(0, 350) } : {}),
            ...(post.author ? { author: post.author } : {}),
            ...(typeof post.score === "number" ? { score: post.score } : {}),
            ...(typeof post.created_utc === "number"
              ? { publishedAt: new Date(post.created_utc * 1000).toISOString() }
              : {}),
            sourceName: `reddit:r/${subreddit}`,
          };
        })
        .filter((item): item is SourceCandidate => Boolean(item));
      return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, limit);
    },
  };
}

export const redditConnector = defineConnector({
  id: "reddit",
  version: 1,
  displayName: "Reddit 子版块",
  description:
    "免 Key 拉取指定 Reddit 子版块（如 LocalLLaMA / MachineLearning / webdev）热门帖子。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return { "source-feed": createRedditClient(context) };
  },
  async check(context, signal) {
    const items = await createRedditClient(context).list(
      { feedType: SourceFeedType.Reddit, target: "LocalLLaMA:hot", limit: 2 },
      { signal },
    );
    return `已拉取 Reddit r/LocalLLaMA，返回 ${items.length} 条帖子`;
  },
});

// ── 6. Product Hunt ──────────────────────────────────────────────────────────

function createProductHuntClient(context: EmptyFeedContext): SourceFeedClient {
  return {
    async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
      const response = await context.execute(
        feedOp,
        {
          url: "https://www.producthunt.com/feed",
          method: "GET",
          headers: { "User-Agent": "TrendPublish/4.0" },
        },
        call,
      );
      const entries = parseFeedXml(response.text(), "https://www.producthunt.com/feed");
      const candidates: SourceCandidate[] = entries.map((entry, index) => ({
        id: `producthunt-${index}-${crypto.randomUUID()}`,
        title: entry.title,
        url: entry.url,
        ...(entry.summary ? { snippet: entry.summary } : {}),
        ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
        ...(entry.author ? { author: entry.author } : {}),
        sourceName: "producthunt",
      }));
      return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, input.limit ?? 20);
    },
  };
}

export const productHuntConnector = defineConnector({
  id: "producthunt",
  version: 1,
  displayName: "Product Hunt",
  description: "免 Key 拉取 Product Hunt 每日新发布产品榜单。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return { "source-feed": createProductHuntClient(context) };
  },
  async check(context, signal) {
    const items = await createProductHuntClient(context).list(
      { feedType: SourceFeedType.ProductHunt, target: "", limit: 2 },
      { signal },
    );
    return `已拉取 Product Hunt 每日新品，返回 ${items.length} 条`;
  },
});

// ── 7. 国内科技与热榜聚合（CN Hotlist）────────────────────────────────────────

const CN_HOTLIST_RSS_MAP: Record<string, string> = {
  "36kr": "https://36kr.com/feed",
  sspai: "https://sspai.com/feed",
  ithome: "https://www.ithome.com/rss/",
  ifanr: "https://www.ifanr.com/feed",
  huxiu: "https://www.huxiu.com/rss/0.xml",
};

function createCnHotlistClient(context: EmptyFeedContext): SourceFeedClient {
  return {
    async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
      const target = input.target.trim().toLowerCase() || "v2ex";
      const limit = input.limit ?? 20;

      if (target === "v2ex") {
        const response = await context.execute(
          feedOp,
          {
            url: "https://www.v2ex.com/api/topics/hot.json",
            method: "GET",
            headers: { Accept: "application/json" },
          },
          call,
        );
        const rows = response.json<
          Array<{
            id?: number;
            title?: string;
            url?: string;
            content?: string;
            replies?: number;
            created?: number;
            member?: { username?: string };
          }>
        >();
        const candidates: SourceCandidate[] = (Array.isArray(rows) ? rows : [])
          .filter((row) => Boolean(row.title && row.url))
          .map((row, index) => ({
            id: `cn-hotlist-v2ex-${index}-${crypto.randomUUID()}`,
            title: row.title!,
            url: row.url!,
            ...(row.content ? { snippet: row.content.slice(0, 300) } : {}),
            ...(row.member?.username ? { author: row.member.username } : {}),
            ...(typeof row.replies === "number" ? { score: row.replies } : {}),
            ...(typeof row.created === "number"
              ? { publishedAt: new Date(row.created * 1000).toISOString() }
              : {}),
            sourceName: "v2ex",
          }));
        return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, limit);
      }

      const feedUrl = CN_HOTLIST_RSS_MAP[target] ?? CN_HOTLIST_RSS_MAP["36kr"]!;
      const response = await context.execute(
        feedOp,
        {
          url: feedUrl,
          method: "GET",
          headers: { "User-Agent": "TrendPublish/4.0" },
        },
        call,
      );
      const entries = parseFeedXml(response.text(), feedUrl);
      const candidates: SourceCandidate[] = entries.map((entry, index) => ({
        id: `cn-hotlist-${target}-${index}-${crypto.randomUUID()}`,
        title: entry.title,
        url: entry.url,
        ...(entry.summary ? { snippet: entry.summary } : {}),
        ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
        ...(entry.author ? { author: entry.author } : {}),
        sourceName: target,
      }));
      return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, limit);
    },
  };
}

export const cnHotlistConnector = defineConnector({
  id: "cn-hotlist",
  version: 1,
  displayName: "国内科技与热榜聚合",
  description:
    "免 Key 一键拉取 V2EX 热榜、36 氪、少数派、IT 之家、爱范儿、虎嗅等中文高质量科技与资讯榜。",
  category: ConnectorCategory.Source,
  builtIn: true,
  group: "榜单与订阅源",
  capabilities: ["source-feed"],
  settingsSchema: empty,
  credentialsSchema: empty,
  fields: [],
  requestOverrides: false,
  create(context) {
    return { "source-feed": createCnHotlistClient(context) };
  },
  async check(context, signal) {
    const items = await createCnHotlistClient(context).list(
      { feedType: SourceFeedType.CnHotlist, target: "v2ex", limit: 2 },
      { signal },
    );
    return `已拉取国内科技热榜（V2EX），返回 ${items.length} 条`;
  },
});

export const feedConnectors = [
  rsshubConnector,
  githubTrendingConnector,
  hfPapersConnector,
  hnTopConnector,
  redditConnector,
  productHuntConnector,
  cnHotlistConnector,
];
