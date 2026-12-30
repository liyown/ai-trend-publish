import { z } from "zod";
import { SourceFeedType, type SourceTimeRange } from "@trendpublish/contracts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { ConnectorError } from "../errors.ts";
import type { HttpRequest } from "../http.ts";
import { assertPublicHttpUrl } from "../url-policy.ts";
import type {
  CallContext,
  ConnectorOperation,
  SourceCandidate,
  SourceDocument,
  SourceFeedClient,
  SourceFeedInput,
  SourceFetchClient,
  SourceSearchClient,
  SourceSearchInput,
} from "../types.ts";
import {
  decodeXmlEntities,
  extractReadableHtml,
  filterCandidatesByDomains,
  filterCandidatesByTimeRange,
  parseFeedXml,
  timeRangeToDays,
  timeRangeToMs,
} from "./source-parsers.ts";

const empty = z.object({});
const apiKey = z.object({ apiKey: z.string().min(1) });
const optionalApiKey = z.object({ apiKey: z.string().min(1).optional() });
const bearer = z.object({ bearerToken: z.string().min(1) });
const twitterSettingsSchema = z.object({
  provider: z.enum(["twitterapi-io", "official"]).default("twitterapi-io"),
});
const searxngSettingsSchema = z.object({
  baseUrl: z.string().url(),
  categories: z.string().default("general"),
  language: z.string().default("zh-CN"),
});

type Empty = z.infer<typeof empty>;
type ApiKey = z.infer<typeof apiKey>;
type OptionalApiKey = z.infer<typeof optionalApiKey>;
type Bearer = z.infer<typeof bearer>;
type TwitterSettings = z.infer<typeof twitterSettingsSchema>;
type SearxngSettings = z.infer<typeof searxngSettingsSchema>;

type ProviderId =
  | "auto"
  | "firecrawl"
  | "jina"
  | "jina-search"
  | "brave-search"
  | "keenable-search"
  | "tavily-search"
  | "exa-search"
  | "serper-search"
  | "bocha-search"
  | "duckduckgo"
  | "newsapi"
  | "twitter"
  | "rss"
  | "gdelt"
  | "hackernews"
  | "arxiv";

interface ProviderDefinition {
  id: ProviderId;
  name: string;
  description: string;
  credential: "none" | "apiKey" | "optionalApiKey" | "bearerToken";
}

const urlProviders = new Set<ProviderId>(["auto", "firecrawl", "jina", "rss"]);

const providers: ProviderDefinition[] = [
  {
    id: "auto",
    name: "自动网页",
    description: "直接读取公开网页并自动清洗正文、标题与元数据（免 Key）。",
    credential: "none",
  },
  { id: "firecrawl", name: "Firecrawl", description: "网页正文提取与清洗。", credential: "apiKey" },
  {
    id: "jina",
    name: "Jina Reader",
    description: "将网页转换为可读正文；API Key 仅用于提高限额。",
    credential: "optionalApiKey",
  },
  { id: "jina-search", name: "Jina Search", description: "Jina 搜索结果。", credential: "apiKey" },
  {
    id: "brave-search",
    name: "Brave Search",
    description: "Brave 网页搜索（支持时间范围过滤）。",
    credential: "apiKey",
  },
  {
    id: "keenable-search",
    name: "Keenable",
    description:
      "面向研究任务的网页搜索（支持时间窗口与域名过滤）。Keenable 默认会记录带密钥和无密钥的请求，仅企业版零数据保留（ZDR）例外。",
    credential: "apiKey",
  },
  {
    id: "tavily-search",
    name: "Tavily",
    description: "面向研究任务的网页搜索（支持时间窗口与域名过滤）。",
    credential: "apiKey",
  },
  {
    id: "exa-search",
    name: "Exa",
    description: "语义搜索与正文摘要（支持时间窗口与域名过滤）。",
    credential: "apiKey",
  },
  {
    id: "serper-search",
    name: "Serper",
    description: "Google 搜索结果接口（支持时间范围过滤）。",
    credential: "apiKey",
  },
  {
    id: "bocha-search",
    name: "博查搜索（Bocha）",
    description: "面向中文与 AI 写作优化的网页搜索（支持时间窗口与高质中文摘要）。",
    credential: "apiKey",
  },
  {
    id: "duckduckgo",
    name: "DuckDuckGo（免 Key）",
    description: "免 API Key 零门槛网页搜索，开箱即可跑通联网查证。",
    credential: "none",
  },
  { id: "newsapi", name: "NewsAPI", description: "新闻搜索与时间排序。", credential: "apiKey" },
  {
    id: "twitter",
    name: "X / Twitter",
    description: "社交趋势搜索（默认使用 twitterapi.io，可按需切换官方 X API）。",
    credential: "bearerToken",
  },
  {
    id: "rss",
    name: "RSS / Atom 订阅",
    description: "完整解析 RSS 2.0 与 Atom 1.0 订阅条目（支持 Feed 候选展开与正文抓取）。",
    credential: "none",
  },
  { id: "gdelt", name: "GDELT", description: "全球新闻事件搜索。", credential: "none" },
  { id: "hackernews", name: "Hacker News", description: "技术社区趋势搜索。", credential: "none" },
  { id: "arxiv", name: "arXiv", description: "论文与研究动态。", credential: "none" },
];

const openCommunityProviders = new Set<ProviderId>(["gdelt", "hackernews", "arxiv"]);

const baseSourceConnectors = providers.map((provider) => {
  const capabilities =
    provider.id === "rss"
      ? ["source-fetch", "source-feed"]
      : urlProviders.has(provider.id)
        ? ["source-fetch"]
        : ["source-search"];

  return defineConnector({
    id: provider.id,
    version: 1,
    displayName: provider.name,
    description: provider.description,
    category: ConnectorCategory.Source,
    builtIn: provider.credential === "none",
    group: urlProviders.has(provider.id)
      ? "网页与订阅抓取"
      : openCommunityProviders.has(provider.id)
        ? "开放社区与论文源"
        : "联网搜索引擎",
    capabilities,
    settingsSchema: provider.id === "twitter" ? twitterSettingsSchema : empty,
    credentialsSchema:
      provider.credential === "apiKey"
        ? apiKey
        : provider.credential === "optionalApiKey"
          ? optionalApiKey
          : provider.credential === "bearerToken"
            ? bearer
            : empty,
    fields:
      provider.id === "twitter"
        ? [
            {
              key: "provider",
              location: "settings" as const,
              label: "接口服务商",
              input: "select" as const,
              required: true,
              defaultValue: "twitterapi-io",
              options: [
                { value: "twitterapi-io", label: "twitterapi.io（Prism Data API，推荐）" },
                { value: "official", label: "官方 X API（api.x.com）" },
              ],
              description:
                "选择 twitterapi.io 将通过 X-API-Key 请求头调用；选择官方 X API 将通过 Authorization: Bearer 直连 api.x.com。",
              order: 10,
            },
            {
              key: "bearerToken",
              location: "credentials" as const,
              label: "API Key / Bearer Token",
              input: "password" as const,
              required: true,
              description:
                "选择 twitterapi.io 时填写 X-API-Key；选择官方 X API 时填写 X Developer Bearer Token。",
              order: 20,
            },
          ]
        : provider.credential === "none"
          ? []
          : [
              {
                key: provider.credential === "bearerToken" ? "bearerToken" : "apiKey",
                location: "credentials" as const,
                label: provider.credential === "bearerToken" ? "Bearer Token" : "API Key",
                input: "password" as const,
                required: provider.credential !== "optionalApiKey",
                description:
                  provider.credential === "optionalApiKey"
                    ? "可选；填写后可获得更高请求限额。"
                    : undefined,
              },
            ],
    requestOverrides: false,
    create(context) {
      const client = new BuiltInSourceClient(provider.id, context as SourceContext);
      if (provider.id === "rss") {
        return { "source-fetch": client, "source-feed": client };
      }
      return urlProviders.has(provider.id)
        ? { "source-fetch": client }
        : { "source-search": client };
    },
    async check(context, signal) {
      const client = new BuiltInSourceClient(provider.id, context as SourceContext);
      if (provider.id === "rss") {
        const items = await client.list(
          { feedType: SourceFeedType.Rss, target: "https://hnrss.org/frontpage", limit: 1 },
          { signal },
        );
        return `测试成功，解析到 ${items.length} 条订阅条目`;
      }
      const result = urlProviders.has(provider.id)
        ? await client.fetch("https://example.com", { signal })
        : await client.search({ query: "OpenAI", limit: 1 }, { signal });
      return `测试成功，返回 ${result.length} 条结果`;
    },
  });
});

export const searxngConnector = defineConnector({
  id: "searxng",
  version: 1,
  displayName: "SearXNG（自托管元搜索）",
  description: "连接自建 SearXNG 实例，免商业搜索 Key 免费聚合 Google / Bing / DuckDuckGo 等引擎。",
  category: ConnectorCategory.Source,
  group: "联网搜索引擎",
  capabilities: ["source-search"],
  settingsSchema: searxngSettingsSchema,
  credentialsSchema: optionalApiKey,
  fields: [
    {
      key: "baseUrl",
      location: "settings",
      label: "SearXNG 实例地址",
      input: "url",
      required: true,
      placeholder: "https://search.example.com",
      description: "需在 SearXNG settings.yml 的 search.formats 中启用 json。",
      order: 10,
    },
    {
      key: "language",
      location: "settings",
      label: "默认搜索语言",
      input: "text",
      required: false,
      defaultValue: "zh-CN",
      order: 20,
    },
    {
      key: "categories",
      location: "settings",
      label: "默认搜索分类",
      input: "text",
      required: false,
      defaultValue: "general",
      placeholder: "general,news,it",
      order: 30,
    },
    {
      key: "apiKey",
      location: "credentials",
      label: "访问密钥（可选）",
      input: "password",
      required: false,
      description: "若实例前有 Bearer Token 网关鉴权可填写。",
      order: 40,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "source-search": new SearxngSearchClient(context) };
  },
  async check(context, signal) {
    const client = new SearxngSearchClient(context);
    const items = await client.search({ query: "AI", limit: 2 }, { signal });
    return `已连接 SearXNG，返回 ${items.length} 条结果`;
  },
});

class SearxngSearchClient implements SourceSearchClient {
  constructor(private readonly context: ConnectorCreateContext<SearxngSettings, OptionalApiKey>) {}

  async search(input: SourceSearchInput, call: CallContext = {}): Promise<SourceCandidate[]> {
    const base = this.context.settings.baseUrl.replace(/\/+$/, "");
    assertPublicHttpUrl(base);
    const params = new URLSearchParams({
      q: input.query.trim(),
      format: "json",
      categories: this.context.settings.categories || "general",
      language: input.language || this.context.settings.language || "zh-CN",
    });
    const searxRange = toSearxTimeRange(input.timeRange);
    if (searxRange) params.set("time_range", searxRange);
    const response = await this.context.execute(
      searchOperation,
      {
        url: `${base}/search?${params.toString()}`,
        method: "GET",
        headers: { Accept: "application/json" },
      },
      call,
      bearerHeader(this.context.credentials.apiKey),
    );
    const json = response.json<{
      results?: Array<{
        title?: string;
        url?: string;
        content?: string;
        publishedDate?: string;
        score?: number;
      }>;
    }>();
    const candidates: SourceCandidate[] = (json.results ?? [])
      .filter((item): item is typeof item & { url: string } => Boolean(item.url))
      .map((item, index) => ({
        id: `searxng-${index}-${crypto.randomUUID()}`,
        title: item.title?.trim() || item.url,
        url: item.url.trim(),
        ...(item.content?.trim() ? { snippet: item.content.trim() } : {}),
        ...(item.publishedDate ? { publishedAt: item.publishedDate } : {}),
        ...(typeof item.score === "number" ? { score: item.score } : {}),
        sourceName: "searxng",
      }));
    return filterCandidatesByDomains(
      filterCandidatesByTimeRange(candidates, input.timeRange),
      input.includeDomains,
    ).slice(0, input.limit ?? 10);
  }
}

export const sourceConnectors = [...baseSourceConnectors, searxngConnector];

type SourceContext = ConnectorCreateContext<
  Empty | TwitterSettings,
  Empty | ApiKey | OptionalApiKey | Bearer
>;

const searchOperation = { name: "source.search", capability: "source-search" } as const;
const fetchOperation = { name: "source.fetch", capability: "source-fetch" } as const;
const feedOperation = { name: "source.feed", capability: "source-feed" } as const;

class BuiltInSourceClient implements SourceSearchClient, SourceFetchClient, SourceFeedClient {
  constructor(
    private readonly provider: ProviderId,
    private readonly context: SourceContext,
  ) {}

  async search(input: SourceSearchInput, call: CallContext = {}): Promise<SourceCandidate[]> {
    if (urlProviders.has(this.provider)) throw new Error(`来源连接 ${this.provider} 不支持搜索`);
    const raw = await this.request(input, searchOperation, call.signal);
    const normalized = normalizeCandidates(this.provider, input.query, raw);
    const filtered = filterCandidatesByDomains(
      filterCandidatesByTimeRange(normalized, input.timeRange),
      input.includeDomains,
    );
    return filtered.slice(0, input.limit ?? 10);
  }

  async list(input: SourceFeedInput, call: CallContext = {}): Promise<SourceCandidate[]> {
    if (this.provider !== "rss") {
      throw new Error(`来源连接 ${this.provider} 不支持 RSS Feed 展开`);
    }
    const targetUrl = input.target.trim();
    assertPublicHttpUrl(targetUrl);
    const xml = await executeText(this.context, feedOperation, { url: targetUrl }, call.signal);
    const entries = parseFeedXml(xml, targetUrl);
    const candidates: SourceCandidate[] = entries.map((entry, index) => ({
      id: `rss-${index}-${crypto.randomUUID()}`,
      title: entry.title,
      url: entry.url,
      ...(entry.summary ? { snippet: entry.summary } : {}),
      ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
      ...(entry.author ? { author: entry.author } : {}),
      sourceName: "rss",
    }));
    return filterCandidatesByTimeRange(candidates, input.timeRange).slice(0, input.limit ?? 20);
  }

  async fetch(url: string, call: CallContext = {}): Promise<SourceDocument[]> {
    if (!urlProviders.has(this.provider)) {
      throw new Error(`来源连接 ${this.provider} 不支持网页抓取`);
    }
    const raw = await this.request({ query: url }, fetchOperation, call.signal);
    return normalizeFetchedDocuments(this.provider, url, raw);
  }

  private async request(
    input: SourceSearchInput,
    operation: ConnectorOperation,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const credentials = this.context.credentials as Record<string, string>;
    const value = input.query.trim();
    const limit = input.limit ?? 10;

    // URL 型来源（auto/rss 直连，jina/firecrawl 代抓）的目标地址必须先过 SSRF 边界。
    if (urlProviders.has(this.provider)) assertPublicHttpUrl(value);
    if (this.provider === "auto" || this.provider === "rss") {
      return await executeText(
        this.context,
        operation,
        {
          url: value,
          headers: {
            "User-Agent": "TrendPublish/4.0 (+https://github.com/liyown/ai-trend-publish)",
            Accept:
              this.provider === "rss"
                ? "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8"
                : "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
          },
        },
        signal,
      );
    }
    if (this.provider === "jina") {
      return await executeText(
        this.context,
        operation,
        { url: `https://r.jina.ai/${value}`, headers: bearerHeader(credentials.apiKey) },
        signal,
      );
    }
    if (this.provider === "jina-search") {
      return await executeText(
        this.context,
        operation,
        {
          url: `https://s.jina.ai/?q=${encodeURIComponent(value)}`,
          headers: bearerHeader(credentials.apiKey),
        },
        signal,
      );
    }
    if (this.provider === "firecrawl") {
      return await executeJson(
        this.context,
        operation,
        {
          url: "https://api.firecrawl.dev/v1/scrape",
          method: "POST",
          headers: {
            Authorization: `Bearer ${credentials.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ url: value, formats: ["markdown", "rawHtml"] }),
        },
        signal,
      );
    }
    if (this.provider === "brave-search") {
      const freshness = toBraveFreshness(input.timeRange);
      const params = new URLSearchParams({
        q: value,
        count: String(limit),
        ...(freshness ? { freshness } : {}),
      });
      return await executeJson(
        this.context,
        operation,
        {
          url: `https://api.search.brave.com/res/v1/web/search?${params.toString()}`,
          headers: { "X-Subscription-Token": credentials.apiKey, Accept: "application/json" },
        },
        signal,
      );
    }
    if (this.provider === "keenable-search") {
      const maxResults = Math.min(Math.max(Math.floor(limit), 1), 50);
      const raw = await executeJson(
        this.context,
        operation,
        {
          url: "https://api.keenable.ai/v1/search",
          method: "POST",
          headers: { "X-API-Key": credentials.apiKey ?? "", "Content-Type": "application/json" },
          body: JSON.stringify({
            query: value,
            max_results: maxResults,
            mode: "realtime",
            snippet_max_length: Math.min(10000, Math.max(180, Math.floor(12000 / maxResults))),
            disable_cards: true,
          }),
        },
        signal,
      );
      if (
        typeof raw !== "object" ||
        raw === null ||
        !("results" in raw) ||
        !Array.isArray(raw.results)
      ) {
        throw new Error("Keenable 搜索响应缺少 results 数组");
      }
      return {
        results: raw.results
          .filter(
            (item: unknown): item is Record<string, unknown> =>
              typeof item === "object" && item !== null && !Array.isArray(item),
          )
          .map((item: Record<string, unknown>) => ({
            title: typeof item.title === "string" && item.title ? item.title : value,
            url: typeof item.url === "string" ? item.url : "",
            snippet: typeof item.snippet === "string" ? item.snippet : "",
            publishedAt: typeof item.published_at === "string" ? item.published_at : undefined,
          })),
      };
    }
    if (this.provider === "tavily-search") {
      const days = timeRangeToDays(input.timeRange);
      return await executeJson(
        this.context,
        operation,
        {
          url: "https://api.tavily.com/search",
          method: "POST",
          headers: {
            Authorization: `Bearer ${credentials.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: value,
            max_results: limit,
            ...(days ? { topic: "news", days } : {}),
            ...(input.includeDomains?.length ? { include_domains: input.includeDomains } : {}),
          }),
        },
        signal,
      );
    }
    if (this.provider === "exa-search") {
      const windowMs = timeRangeToMs(input.timeRange);
      const startPublishedDate = windowMs
        ? new Date(Date.now() - windowMs).toISOString()
        : undefined;
      return await executeJson(
        this.context,
        operation,
        {
          url: "https://api.exa.ai/search",
          method: "POST",
          headers: { "x-api-key": credentials.apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            query: value,
            numResults: limit,
            ...(startPublishedDate ? { startPublishedDate } : {}),
            ...(input.includeDomains?.length ? { includeDomains: input.includeDomains } : {}),
          }),
        },
        signal,
      );
    }
    if (this.provider === "serper-search") {
      const tbs = toGoogleTbs(input.timeRange);
      return await executeJson(
        this.context,
        operation,
        {
          url: "https://google.serper.dev/search",
          method: "POST",
          headers: { "X-API-KEY": credentials.apiKey, "Content-Type": "application/json" },
          body: JSON.stringify({
            q: value,
            num: limit,
            ...(tbs ? { tbs } : {}),
            ...(input.language ? { hl: input.language } : {}),
          }),
        },
        signal,
      );
    }
    if (this.provider === "bocha-search") {
      return await executeJson(
        this.context,
        operation,
        {
          url: "https://api.bochaai.com/v1/web-search",
          method: "POST",
          headers: {
            Authorization: `Bearer ${credentials.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: value,
            count: Math.min(limit, 50),
            summary: true,
            freshness: toBochaFreshness(input.timeRange),
          }),
        },
        signal,
      );
    }
    if (this.provider === "duckduckgo") {
      const df = toDdgDateFilter(input.timeRange);
      const params = new URLSearchParams({
        q: value,
        ...(df ? { df } : {}),
      });
      return await executeText(
        this.context,
        operation,
        {
          url: `https://html.duckduckgo.com/html/?${params.toString()}`,
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; TrendPublish/4.0)",
            Accept: "text/html",
          },
        },
        signal,
      );
    }
    if (this.provider === "newsapi") {
      const windowMs = timeRangeToMs(input.timeRange);
      const from = windowMs ? new Date(Date.now() - windowMs).toISOString() : undefined;
      const params = new URLSearchParams({
        q: value,
        pageSize: String(limit),
        sortBy: "publishedAt",
        ...(from ? { from } : {}),
        ...(input.language ? { language: input.language.slice(0, 2) } : {}),
      });
      return await executeJson(
        this.context,
        operation,
        {
          url: `https://newsapi.org/v2/everything?${params.toString()}`,
          headers: { "X-Api-Key": credentials.apiKey },
        },
        signal,
      );
    }
    if (this.provider === "twitter") {
      const token = credentials.bearerToken?.trim() ?? credentials.bearerToken;
      const apiProvider =
        (this.context.settings as Partial<TwitterSettings>).provider ?? "twitterapi-io";
      if (apiProvider === "official") {
        return await executeJson(
          this.context,
          operation,
          {
            url: `https://api.x.com/2/tweets/search/recent?query=${encodeURIComponent(value)}&max_results=${Math.max(10, limit)}`,
            headers: { Authorization: `Bearer ${token}` },
          },
          signal,
        );
      }
      const payload = await executeJson(
        this.context,
        operation,
        {
          url: `https://api.twitterapi.io/twitter/tweet/advanced_search?query=${encodeURIComponent(value)}&queryType=Top`,
          headers: { "X-API-Key": token },
        },
        signal,
      );
      if (!isValidTwitterApiResponse(payload)) {
        const message =
          payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          typeof (payload as Record<string, unknown>).message === "string" &&
          (payload as Record<string, unknown>).message
            ? String((payload as Record<string, unknown>).message)
            : "twitterapi.io 返回了无效响应";
        throw new ConnectorError({
          kind: "provider",
          message: `twitterapi.io 请求失败：${message}`,
        });
      }
      return payload;
    }
    if (this.provider === "gdelt") {
      const timespan = toGdeltTimespan(input.timeRange);
      const params = new URLSearchParams({
        query: value,
        mode: "artlist",
        format: "json",
        sort: "datedesc",
        maxrecords: String(limit),
        ...(timespan ? { timespan } : {}),
      });
      return await executeJson(
        this.context,
        operation,
        { url: `https://api.gdeltproject.org/api/v2/doc/doc?${params.toString()}` },
        signal,
      );
    }
    if (this.provider === "hackernews") {
      const windowMs = timeRangeToMs(input.timeRange);
      const numericFilters = windowMs
        ? `created_at_i>${Math.floor((Date.now() - windowMs) / 1000)}`
        : undefined;
      const params = new URLSearchParams({
        query: value,
        tags: "story",
        hitsPerPage: String(limit),
        ...(numericFilters ? { numericFilters } : {}),
      });
      return await executeJson(
        this.context,
        operation,
        { url: `https://hn.algolia.com/api/v1/search_by_date?${params.toString()}` },
        signal,
      );
    }
    return await executeText(
      this.context,
      operation,
      {
        url: `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(value)}&max_results=${limit}&sortBy=submittedDate&sortOrder=descending`,
      },
      signal,
    );
  }
}

function normalizeFetchedDocuments(
  provider: ProviderId,
  url: string,
  raw: unknown,
): SourceDocument[] {
  if (typeof raw === "string") {
    if (provider === "rss" || looksLikeFeedXml(raw)) {
      const entries = parseFeedXml(raw, url);
      if (entries.length > 0) {
        return entries.slice(0, 20).map((entry, index) => ({
          id: `${provider}-${index}-${crypto.randomUUID()}`,
          title: entry.title,
          url: entry.url,
          content: entry.content,
          ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
          ...(entry.author ? { author: entry.author } : {}),
          sourceName: provider,
        }));
      }
    }
    if (provider === "auto" && looksLikeHtml(raw)) {
      const readable = extractReadableHtml(raw, url);
      return [
        {
          id: `${provider}-${crypto.randomUUID()}`,
          title: readable.title,
          url,
          content: readable.content,
          rawHtml: raw,
          ...(readable.author ? { author: readable.author } : {}),
          ...(readable.publishedAt ? { publishedAt: readable.publishedAt } : {}),
          sourceName: provider,
        },
      ];
    }
    return [
      {
        id: `${provider}-${crypto.randomUUID()}`,
        title: url,
        url,
        content: raw,
        ...(looksLikeHtml(raw) ? { rawHtml: raw } : {}),
        sourceName: provider,
      },
    ];
  }
  const data = raw as Record<string, any>;
  const firecrawl = data.data?.markdown
    ? [
        {
          title: data.data.metadata?.title,
          url,
          content: data.data.markdown,
          rawHtml: data.data.rawHtml ?? data.data.html,
        },
      ]
    : [];
  return firecrawl.map((item: Record<string, any>, index: number) => ({
    id: `${provider}-${index}-${crypto.randomUUID()}`,
    title: String(item.title ?? url),
    url: item.url ?? url,
    content: String(item.content ?? ""),
    ...(typeof item.rawHtml === "string" && item.rawHtml.trim() ? { rawHtml: item.rawHtml } : {}),
    sourceName: provider,
  }));
}

function looksLikeHtml(value: string): boolean {
  return /<(?:!doctype|html|head|body|article|main|section|div|p|h[1-6])(?:\s|>)/i.test(value);
}

function looksLikeFeedXml(value: string): boolean {
  return /<(?:rss|feed|rdf:rdf)[\s>]/i.test(value.slice(0, 600));
}

function normalizeCandidates(provider: ProviderId, query: string, raw: unknown): SourceCandidate[] {
  if (typeof raw === "string") {
    if (provider === "arxiv") return atomCandidates(raw, provider);
    if (provider === "duckduckgo") return duckDuckGoHtmlCandidates(raw);
    return markdownCandidates(raw, provider);
  }
  const data = raw as Record<string, any>;
  const rows =
    data.data?.webPages?.value ??
    data.tweets ??
    data.results ??
    data.web?.results ??
    data.organic ??
    data.articles ??
    data.hits ??
    data.data ??
    [];
  return (Array.isArray(rows) ? rows : [])
    .map((item: Record<string, any>, index: number): SourceCandidate | undefined => {
      const tweetAuthorHandle =
        provider === "twitter" && typeof item.author === "object" && item.author
          ? (item.author.userName ?? item.author.username)
          : undefined;
      const url =
        item.url ??
        item.twitterUrl ??
        item.link ??
        item.story_url ??
        (provider === "twitter" && item.id
          ? tweetAuthorHandle
            ? `https://x.com/${tweetAuthorHandle}/status/${item.id}`
            : `https://x.com/i/status/${item.id}`
          : undefined);
      if (typeof url !== "string" || !url.trim()) return undefined;
      const baseSnippet = String(
        item.summary ?? item.content ?? item.description ?? item.snippet ?? item.text ?? "",
      ).trim();
      const quotedText =
        provider === "twitter" && typeof item.quoted_tweet?.text === "string"
          ? item.quoted_tweet.text.trim()
          : "";
      const snippet = quotedText
        ? `${baseSnippet}\n\n【QuotedContent:${quotedText}】`.trim()
        : baseSnippet;
      const tweetTitle =
        provider === "twitter" && typeof item.text === "string"
          ? item.text.split("\n")[0]?.trim() || item.text
          : undefined;
      const author =
        typeof item.author === "string"
          ? item.author.trim()
          : typeof item.author === "object" && item.author
            ? String(item.author.userName ?? item.author.name ?? "").trim()
            : "";
      const score =
        typeof item.points === "number"
          ? item.points
          : typeof item.score === "number"
            ? item.score
            : provider === "twitter" && typeof item.likeCount === "number"
              ? item.likeCount
              : undefined;
      return {
        id: `${provider}-${index}-${crypto.randomUUID()}`,
        title: String(
          item.name ?? item.title ?? item.story_title ?? tweetTitle ?? item.text ?? query,
        ),
        url: url.trim(),
        ...(snippet ? { snippet } : {}),
        ...(author ? { author } : {}),
        ...(score !== undefined ? { score } : {}),
        publishedAt:
          item.datePublished ??
          item.dateLastCrawled ??
          item.publishedAt ??
          item.published_date ??
          item.createdAt ??
          item.created_at ??
          item.seendate,
        sourceName: provider,
      };
    })
    .filter((item): item is SourceCandidate => Boolean(item));
}

function isValidTwitterApiResponse(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  if (record.status === "error") return false;
  return Array.isArray(record.tweets);
}

function duckDuckGoHtmlCandidates(html: string): SourceCandidate[] {
  const candidates: SourceCandidate[] = [];
  const seen = new Set<string>();
  const linkRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = linkRegex.exec(html)) !== null) {
    let href = decodeXmlEntities(match[1] ?? "").trim();
    if (href.startsWith("//")) href = `https:${href}`;
    try {
      const parsed = new URL(href);
      const uddg = parsed.searchParams.get("uddg");
      if (uddg) href = uddg;
    } catch {
      // Keep raw href.
    }
    if (!href.startsWith("http") || seen.has(href)) continue;
    seen.add(href);
    const title = decodeXmlEntities((match[2] ?? "").replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim();
    candidates.push({
      id: `duckduckgo-${index++}-${crypto.randomUUID()}`,
      title: title || href,
      url: href,
      sourceName: "duckduckgo",
    });
  }
  return candidates;
}

async function executeJson(
  context: SourceContext,
  operation: ConnectorOperation,
  request: HttpRequest,
  signal?: AbortSignal,
): Promise<unknown> {
  return (await context.execute(operation, request, { signal })).json();
}

async function executeText(
  context: SourceContext,
  operation: ConnectorOperation,
  request: HttpRequest,
  signal?: AbortSignal,
): Promise<string> {
  return (await context.execute(operation, request, { signal })).text();
}

function bearerHeader(value?: string): Record<string, string> | undefined {
  return value ? { Authorization: `Bearer ${value}` } : undefined;
}

function atomCandidates(xml: string, provider: string): SourceCandidate[] {
  return parseFeedXml(xml).map((entry, index) => ({
    id: `${provider}-${index}-${crypto.randomUUID()}`,
    title: entry.title,
    url: entry.url,
    ...(entry.summary ? { snippet: entry.summary } : {}),
    ...(entry.publishedAt ? { publishedAt: entry.publishedAt } : {}),
    ...(entry.author ? { author: entry.author } : {}),
    sourceName: provider,
  }));
}

function markdownCandidates(markdown: string, provider: string): SourceCandidate[] {
  const seen = new Set<string>();
  const candidates: SourceCandidate[] = [];
  for (const [index, match] of [
    ...markdown.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g),
  ].entries()) {
    const url = match[2]?.trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    candidates.push({
      id: `${provider}-${index}-${crypto.randomUUID()}`,
      title: match[1]?.trim() || url,
      url,
      sourceName: provider,
    });
  }
  return candidates;
}

function toBraveFreshness(timeRange?: SourceTimeRange): string | undefined {
  switch (timeRange) {
    case "24h":
      return "pd";
    case "72h":
    case "7d":
      return "pw";
    case "30d":
      return "pm";
    default:
      return undefined;
  }
}

function toGoogleTbs(timeRange?: SourceTimeRange): string | undefined {
  switch (timeRange) {
    case "24h":
      return "qdr:d";
    case "72h":
    case "7d":
      return "qdr:w";
    case "30d":
      return "qdr:m";
    default:
      return undefined;
  }
}

function toBochaFreshness(timeRange?: SourceTimeRange): string {
  switch (timeRange) {
    case "24h":
      return "oneDay";
    case "72h":
    case "7d":
      return "oneWeek";
    case "30d":
      return "oneMonth";
    default:
      return "noLimit";
  }
}

function toDdgDateFilter(timeRange?: SourceTimeRange): string | undefined {
  switch (timeRange) {
    case "24h":
      return "d";
    case "72h":
    case "7d":
      return "w";
    case "30d":
      return "m";
    default:
      return undefined;
  }
}

function toGdeltTimespan(timeRange?: SourceTimeRange): string | undefined {
  switch (timeRange) {
    case "24h":
      return "24h";
    case "72h":
      return "72h";
    case "7d":
      return "7d";
    case "30d":
      return "30d";
    default:
      return undefined;
  }
}

function toSearxTimeRange(timeRange?: SourceTimeRange): string | undefined {
  switch (timeRange) {
    case "24h":
      return "day";
    case "72h":
    case "7d":
      return "week";
    case "30d":
      return "month";
    default:
      return undefined;
  }
}
