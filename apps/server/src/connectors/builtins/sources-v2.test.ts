import { describe, expect, test } from "vitest";
import { HttpResponse, type HttpRequest, type HttpTransport } from "../http.ts";
import { createStandaloneConnectorClients } from "../runtime.ts";
import {
  audioTranscribeConnector,
  bilibiliSubtitleConnector,
  cnHotlistConnector,
  extractBilibiliBvid,
  extractReadableHtml,
  extractYoutubeVideoId,
  filterCandidatesByDomains,
  filterCandidatesByTimeRange,
  githubTrendingConnector,
  hfPapersConnector,
  hnTopConnector,
  parseFeedXml,
  parseGithubTrendingHtml,
  parseYoutubeCaptionXml,
  pdfDocumentConnector,
  redditConnector,
  rsshubConnector,
  searxngConnector,
  sourceConnectors,
  youtubeTranscriptConnector,
} from "./index.ts";

class MockRouterTransport implements HttpTransport {
  readonly requests: HttpRequest[] = [];
  constructor(private readonly handler: (req: HttpRequest) => HttpResponse) {}
  async send(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request);
    return this.handler(request);
  }
}

function textResponse(body: string, contentType = "text/html; charset=utf-8", status = 200) {
  return new HttpResponse(
    status,
    new Headers({ "content-type": contentType }),
    new TextEncoder().encode(body),
  );
}

function jsonResponse(body: unknown, status = 200) {
  const raw = JSON.stringify(body);
  return new HttpResponse(
    status,
    new Headers({ "content-type": "application/json" }),
    new TextEncoder().encode(raw),
  );
}

describe("Data Sources v2 parsers & filters", () => {
  test("extractReadableHtml strips boilerplate and extracts title, author, date, and article Markdown", () => {
    const html = `<!doctype html>
      <html>
        <head>
          <title>AI Agent Engineering - Blog</title>
          <meta property="og:title" content="AI Agent Engineering" />
          <meta name="author" content="Ada Lovelace" />
          <meta property="article:published_time" content="2026-12-01T08:00:00Z" />
          <style>.ads { display: block; }</style>
        </head>
        <body>
          <nav><a href="/home">Home</a><a href="/pricing">Pricing</a></nav>
          <article>
            <h1>AI Agent Engineering</h1>
            <p>First paragraph with <strong>important</strong> context and a <a href="https://example.com/spec">spec link</a>.</p>
            <h2>Key Findings</h2>
            <ul><li>Deterministic tool loops</li><li>Clean evidence provenance</li></ul>
            <pre><code>const ok = true;</code></pre>
          </article>
          <footer>Copyright 2026</footer>
          <script>console.log("ignore me")</script>
        </body>
      </html>`;

    const result = extractReadableHtml(html, "https://blog.example.com/ai-agent");
    expect(result.title).toBe("AI Agent Engineering");
    expect(result.author).toBe("Ada Lovelace");
    expect(result.publishedAt).toBe("2026-12-01T08:00:00Z");
    expect(result.content).toContain("## Key Findings");
    expect(result.content).toContain("- Deterministic tool loops");
    expect(result.content).toContain("[spec link](https://example.com/spec)");
    expect(result.content).toContain("const ok = true;");
    expect(result.content).not.toContain("ignore me");
    expect(result.content).not.toContain("Pricing");
  });

  test("parseFeedXml parses RSS 2.0 with CDATA and podcast enclosures", () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <title>AI Weekly Podcast</title>
          <item>
            <title><![CDATA[Episode 42: Local-First Agents]]></title>
            <link>https://podcast.example.com/ep42</link>
            <description><![CDATA[<p>Deep dive into <b>ReAct</b> loops.</p>]]></description>
            <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
            <enclosure url="https://cdn.example.com/ep42.mp3" type="audio/mpeg" length="12345" />
          </item>
        </channel>
      </rss>`;

    const items = parseFeedXml(rss, "https://podcast.example.com/feed.xml");
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("Episode 42: Local-First Agents");
    expect(items[0]?.url).toBe("https://podcast.example.com/ep42");
    expect(items[0]?.summary).toContain("Deep dive into ReAct loops.");
    expect(items[0]?.enclosureUrl).toBe("https://cdn.example.com/ep42.mp3");
    expect(items[0]?.enclosureType).toBe("audio/mpeg");
  });

  test("parseFeedXml parses Atom 1.0 entries", () => {
    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Engineering Notes</title>
        <entry>
          <title>Zero-Dependency Parsers</title>
          <link rel="alternate" href="https://notes.example.com/zero-dep" />
          <updated>2026-12-02T12:00:00Z</updated>
          <summary>Why parse5 beats regex.</summary>
          <author><name>Grace Hopper</name></author>
        </entry>
      </feed>`;

    const items = parseFeedXml(atom, "https://notes.example.com/atom.xml");
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("Zero-Dependency Parsers");
    expect(items[0]?.url).toBe("https://notes.example.com/zero-dep");
    expect(items[0]?.author).toBe("Grace Hopper");
  });

  test("timeRange and includeDomains candidate filters work as expected", () => {
    const now = new Date("2026-12-04T12:00:00Z");
    const candidates = [
      {
        title: "Fresh OpenAI Post",
        url: "https://openai.com/blog/new",
        publishedAt: "2026-12-04T06:00:00Z",
        provider: "test",
      },
      {
        title: "Old Anthropic Post",
        url: "https://www.anthropic.com/news/old",
        publishedAt: "2026-10-01T00:00:00Z",
        provider: "test",
      },
      {
        title: "Fresh Random Blog",
        url: "https://random.dev/post",
        publishedAt: "2026-12-03T18:00:00Z",
        provider: "test",
      },
    ];

    const recent = filterCandidatesByTimeRange(candidates, "24h", now);
    expect(recent.map((c) => c.title)).toEqual(["Fresh OpenAI Post", "Fresh Random Blog"]);

    const domainFiltered = filterCandidatesByDomains(candidates, ["openai.com", "anthropic.com"]);
    expect(domainFiltered.map((c) => c.title)).toEqual(["Fresh OpenAI Post", "Old Anthropic Post"]);
  });
});

describe("Data Sources v2 search & feed connectors", () => {
  test("bocha-search, duckduckgo, searxng, and rss source-feed return normalized candidates", async () => {
    const bochaConnector = sourceConnectors.find((c) => c.id === "bocha-search")!;
    const ddgConnector = sourceConnectors.find((c) => c.id === "duckduckgo")!;
    const rssConnector = sourceConnectors.find((c) => c.id === "rss")!;

    const bochaTransport = new MockRouterTransport(() =>
      jsonResponse({
        data: {
          webPages: {
            value: [
              {
                name: "博查中文 AI 搜索评测",
                url: "https://example.cn/bocha-review",
                summary: "面向中文资讯的高召回语义搜索",
                datePublished: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
              },
            ],
          },
        },
      }),
    );
    const bochaClients = createStandaloneConnectorClients(bochaConnector, {
      id: "conn-bocha",
      settings: {},
      credentials: { apiKey: "bocha-secret" },
      transport: bochaTransport,
    });
    const bochaItems = await bochaClients["source-search"]!.search({
      query: "AI Agent",
      timeRange: "7d",
      limit: 5,
    });
    expect(bochaItems).toHaveLength(1);
    expect(bochaItems[0]?.title).toBe("博查中文 AI 搜索评测");
    expect(bochaTransport.requests[0]?.body).toContain("oneWeek");

    const ddgTransport = new MockRouterTransport(() =>
      textResponse(
        `<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fddg-item">DDG Result</a><a class="result__snippet">Zero key snippet</a></div>`,
      ),
    );
    const ddgClients = createStandaloneConnectorClients(ddgConnector, {
      id: "conn-ddg",
      settings: {},
      credentials: {},
      transport: ddgTransport,
    });
    const ddgItems = await ddgClients["source-search"]!.search({ query: "local llm" });
    expect(ddgItems).toHaveLength(1);
    expect(ddgItems[0]?.url).toBe("https://example.org/ddg-item");

    const searxTransport = new MockRouterTransport(() =>
      jsonResponse({
        results: [
          {
            title: "SearXNG Hit",
            url: "https://searx-hit.example.com/post",
            content: "Private metasearch result",
          },
        ],
      }),
    );
    const searxClients = createStandaloneConnectorClients(searxngConnector, {
      id: "conn-searx",
      settings: { baseUrl: "https://searx.example.com" },
      credentials: {},
      transport: searxTransport,
    });
    const searxItems = await searxClients["source-search"]!.search({
      query: "rust async",
      timeRange: "24h",
    });
    expect(searxItems).toHaveLength(1);
    expect(searxTransport.requests[0]?.url).toContain("time_range=day");

    const rssTransport = new MockRouterTransport(() =>
      textResponse(
        `<?xml version="1.0"?><rss version="2.0"><channel><title>Tech Feed</title><item><title>Story 1</title><link>https://news.example.com/1</link><description>Summary 1</description></item></channel></rss>`,
        "application/rss+xml",
      ),
    );
    const rssClients = createStandaloneConnectorClients(rssConnector, {
      id: "conn-rss",
      settings: {},
      credentials: {},
      transport: rssTransport,
    });
    const rssList = await rssClients["source-feed"]!.list({
      target: "https://news.example.com/feed.xml",
    });
    expect(rssList).toHaveLength(1);
    expect(rssList[0]?.title).toBe("Story 1");
  });

  test("twitter connector exposes provider select and uses twitterapi.io by default", async () => {
    const twitterConnector = sourceConnectors.find((c) => c.id === "twitter")!;
    const providerField = twitterConnector.fields.find((f) => f.key === "provider");
    expect(providerField).toMatchObject({
      location: "settings",
      input: "select",
      defaultValue: "twitterapi-io",
      options: [
        { value: "twitterapi-io", label: "twitterapi.io（Prism Data API，推荐）" },
        { value: "xanguard", label: "Xanguard（api.xanguard.tech）" },
        { value: "official", label: "官方 X API（api.x.com）" },
      ],
    });

    const transport = new MockRouterTransport(() =>
      jsonResponse({
        tweets: [
          {
            id: "1900000000000000001",
            url: "https://x.com/openai/status/1900000000000000001",
            text: "New release headline\nMore launch details",
            createdAt: "2026-12-05T10:00:00Z",
            likeCount: 512,
            author: { userName: "openai" },
            quoted_tweet: { text: "Original announcement" },
          },
        ],
      }),
    );
    const clients = createStandaloneConnectorClients(twitterConnector, {
      id: "conn-twitter-primary",
      settings: {},
      credentials: { bearerToken: "prism-api-key" },
      transport,
    });

    const items = await clients["source-search"]!.search({ query: "AI Agent", limit: 5 });

    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]?.url).toBe(
      "https://api.twitterapi.io/twitter/tweet/advanced_search?query=AI%20Agent&queryType=Top",
    );
    expect(transport.requests[0]?.headers?.["X-API-Key"]).toBe("prism-api-key");
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("New release headline");
    expect(items[0]?.url).toBe("https://x.com/openai/status/1900000000000000001");
    expect(items[0]?.snippet).toContain("【QuotedContent:Original announcement】");
    expect(items[0]?.author).toBe("openai");
    expect(items[0]?.score).toBe(512);
    expect(items[0]?.publishedAt).toBe("2026-12-05T10:00:00Z");
  });

  test("twitter connector routes directly to official X API when provider is official", async () => {
    const twitterConnector = sourceConnectors.find((c) => c.id === "twitter")!;
    const transport = new MockRouterTransport(() =>
      jsonResponse({
        data: [
          {
            id: "1900000000000000002",
            text: "Official X API tweet",
            created_at: "2026-12-05T11:00:00Z",
          },
        ],
      }),
    );
    const clients = createStandaloneConnectorClients(twitterConnector, {
      id: "conn-twitter-official",
      settings: { provider: "official" },
      credentials: { bearerToken: "x-bearer-token" },
      transport,
    });

    const items = await clients["source-search"]!.search({ query: "TrendPublish", limit: 5 });

    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]?.url).toBe(
      "https://api.x.com/2/tweets/search/recent?query=TrendPublish&max_results=10",
    );
    expect(transport.requests[0]?.headers?.Authorization).toBe("Bearer x-bearer-token");
    expect(items).toHaveLength(1);
    expect(items[0]?.url).toBe("https://x.com/i/status/1900000000000000002");
    expect(items[0]?.title).toBe("Official X API tweet");
  });

  test("twitter connector surfaces twitterapi.io errors directly without calling official X API", async () => {
    const twitterConnector = sourceConnectors.find((c) => c.id === "twitter")!;
    const softErrorTransport = new MockRouterTransport(() =>
      jsonResponse({ status: "error", message: "Invalid API key" }),
    );
    const softErrorClients = createStandaloneConnectorClients(twitterConnector, {
      id: "conn-twitter-soft-error",
      settings: { provider: "twitterapi-io" },
      credentials: { bearerToken: "bad-prism-key" },
      transport: softErrorTransport,
    });

    await expect(
      softErrorClients["source-search"]!.search({ query: "AI", limit: 5 }),
    ).rejects.toThrow("Invalid API key");
    expect(softErrorTransport.requests).toHaveLength(1);
    expect(softErrorTransport.requests[0]?.url).toContain(
      "api.twitterapi.io/twitter/tweet/advanced_search",
    );
  });

  test("twitter connector routes to Xanguard search API when provider is xanguard", async () => {
    const twitterConnector = sourceConnectors.find((c) => c.id === "twitter")!;
    const transport = new MockRouterTransport(() =>
      jsonResponse({
        tweets: [
          {
            id: "1900000000000000003",
            url: "https://x.com/xanguard_tech/status/1900000000000000003",
            text: "Xanguard search result\nAdditional context",
            createdAt: "2027-01-02T08:00:00Z",
            likeCount: 128,
            author: { userName: "xanguard_tech" },
            quoted_tweet: { text: "Quoted launch post" },
          },
        ],
      }),
    );
    const clients = createStandaloneConnectorClients(twitterConnector, {
      id: "conn-twitter-xanguard",
      settings: { provider: "xanguard" },
      credentials: { bearerToken: "dt_test_key" },
      transport,
    });

    const items = await clients["source-search"]!.search({ query: "AI Agent", limit: 5 });

    expect(transport.requests).toHaveLength(1);
    expect(transport.requests[0]?.method).toBe("POST");
    expect(transport.requests[0]?.url).toBe("https://api.xanguard.tech/v1/search");
    expect(transport.requests[0]?.headers?.["X-API-Key"]).toBe("dt_test_key");
    expect(transport.requests[0]?.headers?.["Content-Type"]).toBe("application/json");
    expect(transport.requests[0]?.body).toBe(JSON.stringify({ query: "AI Agent" }));
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("Xanguard search result");
    expect(items[0]?.url).toBe("https://x.com/xanguard_tech/status/1900000000000000003");
    expect(items[0]?.snippet).toContain("【QuotedContent:Quoted launch post】");
    expect(items[0]?.author).toBe("xanguard_tech");
    expect(items[0]?.score).toBe(128);
    expect(items[0]?.publishedAt).toBe("2027-01-02T08:00:00Z");
  });

  test("twitter connector surfaces Xanguard errors directly", async () => {
    const twitterConnector = sourceConnectors.find((c) => c.id === "twitter")!;
    const errTransport = new MockRouterTransport(() =>
      jsonResponse({ status: "error", error: "CA Search add-on not enabled" }),
    );
    const clients = createStandaloneConnectorClients(twitterConnector, {
      id: "conn-twitter-xanguard-error",
      settings: { provider: "xanguard" },
      credentials: { bearerToken: "dt_bad_key" },
      transport: errTransport,
    });

    await expect(
      clients["source-search"]!.search({ query: "AI", limit: 5 }),
    ).rejects.toThrow("CA Search add-on not enabled");
    expect(errTransport.requests).toHaveLength(1);
    expect(errTransport.requests[0]?.url).toBe("https://api.xanguard.tech/v1/search");
  });

  test("parseGithubTrendingHtml and feed connectors parse structured trend lists", async () => {
    const ghHtml = `
      <article class="Box-row">
        <h2 class="h3 lh-condensed"><a href="/openai/codex">openai / codex</a></h2>
        <p class="col-9 color-fg-muted my-1 pr-4">Lightweight coding agent in your terminal.</p>
        <span itemprop="programmingLanguage">TypeScript</span>
        <span class="d-inline-block float-sm-right">1,240 stars today</span>
      </article>
    `;
    const parsedRepos = parseGithubTrendingHtml(ghHtml);
    expect(parsedRepos).toHaveLength(1);
    expect(parsedRepos[0]?.url).toBe("https://github.com/openai/codex");
    expect(parsedRepos[0]?.score).toBe(1240);

    const ghClients = createStandaloneConnectorClients(githubTrendingConnector, {
      id: "conn-gh",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport(() => textResponse(ghHtml)),
    });
    expect(await ghClients["source-feed"]!.list({ target: "typescript:daily" })).toHaveLength(1);

    const hfClients = createStandaloneConnectorClients(hfPapersConnector, {
      id: "conn-hf",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport(() =>
        jsonResponse([
          {
            title: "Test Paper",
            publishedAt: "2026-12-04T00:00:00Z",
            paper: {
              id: "2612.00001",
              title: "Test Paper",
              summary: "Novel architecture.",
              upvotes: 98,
            },
          },
        ]),
      ),
    });
    const hfItems = await hfClients["source-feed"]!.list({ target: "" });
    expect(hfItems[0]?.url).toBe("https://arxiv.org/abs/2612.00001");
    expect(hfItems[0]?.score).toBe(98);

    const hnClients = createStandaloneConnectorClients(hnTopConnector, {
      id: "conn-hn",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport(() =>
        jsonResponse({
          hits: [
            {
              objectID: "101",
              title: "Show HN: TrendPublish",
              url: "https://trendpublish.dev",
              points: 420,
              num_comments: 55,
              author: "yaowen",
              created_at: "2026-12-04T00:00:00Z",
            },
          ],
        }),
      ),
    });
    const hnItems = await hnClients["source-feed"]!.list({ target: "top", limit: 5 });
    expect(hnItems[0]?.score).toBe(420);

    const redditClients = createStandaloneConnectorClients(redditConnector, {
      id: "conn-reddit",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport(() =>
        jsonResponse({
          data: {
            children: [
              {
                data: {
                  title: "Local model benchmark",
                  permalink: "/r/LocalLLaMA/comments/abc/local_model/",
                  url: "https://example.com/bench",
                  score: 310,
                  num_comments: 40,
                  author: "tester",
                  created_utc: 1796342400,
                },
              },
            ],
          },
        }),
      ),
    });
    const redditItems = await redditClients["source-feed"]!.list({ target: "LocalLLaMA:hot" });
    expect(redditItems[0]?.score).toBe(310);

    const cnClients = createStandaloneConnectorClients(cnHotlistConnector, {
      id: "conn-cn",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport(() =>
        jsonResponse([
          {
            title: "V2EX 今日热门讨论",
            url: "https://www.v2ex.com/t/999999",
            content: "讨论正文",
            replies: 88,
            created: 1796342400,
          },
        ]),
      ),
    });
    const v2exItems = await cnClients["source-feed"]!.list({ target: "v2ex" });
    expect(v2exItems[0]?.score).toBe(88);

    const rsshubClients = createStandaloneConnectorClients(rsshubConnector, {
      id: "conn-rsshub",
      settings: { baseUrl: "https://rsshub.example.com" },
      credentials: {},
      transport: new MockRouterTransport(() =>
        textResponse(
          `<?xml version="1.0"?><rss version="2.0"><channel><title>RSSHub</title><item><title>Route Item</title><link>https://target.example.com/a</link></item></channel></rss>`,
          "application/rss+xml",
        ),
      ),
    });
    const rsshubItems = await rsshubClients["source-feed"]!.list({
      target: "/github/trending/daily",
    });
    expect(rsshubItems[0]?.title).toBe("Route Item");
  });
});

describe("Data Sources v2 multimodal connectors", () => {
  test("YouTube & Bilibili ID helpers and caption XML parser work cleanly", () => {
    expect(extractYoutubeVideoId("https://youtu.be/dQw4w9WgXcQ?t=10")).toBe("dQw4w9WgXcQ");
    expect(extractYoutubeVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "dQw4w9WgXcQ",
    );
    expect(extractBilibiliBvid("https://www.bilibili.com/video/BV1xx411c7mD/?p=1")).toBe(
      "BV1xx411c7mD",
    );

    const xml = `<transcript><text start="0" dur="4">Hello &amp; welcome</text><text start="4" dur="3">to TrendPublish</text></transcript>`;
    expect(parseYoutubeCaptionXml(xml)).toContain("Hello & welcome");
    expect(parseYoutubeCaptionXml(xml)).toContain("to TrendPublish");
  });

  test("youtube-transcript, bilibili-subtitle, audio-transcribe, and pdf-document validate inputs & parse responses", async () => {
    const ytClients = createStandaloneConnectorClients(youtubeTranscriptConnector, {
      id: "conn-yt",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport((req) => {
        if (req.url.includes("watch?v=")) {
          return textResponse(
            `<html><title>Demo Talk - YouTube</title><script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Demo Talk","author":"DevChannel","shortDescription":"A short talk"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ","languageCode":"en"}]}}};</script></html>`,
          );
        }
        return textResponse(
          `<transcript><text start="0">First sentence.</text><text start="5">Second sentence.</text></transcript>`,
          "text/xml",
        );
      }),
    });
    const ytDocs = await ytClients["source-fetch"]!.fetch(
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    expect(ytDocs[0]?.title).toBe("Demo Talk");
    expect(ytDocs[0]?.content).toContain("First sentence.");

    const biliClients = createStandaloneConnectorClients(bilibiliSubtitleConnector, {
      id: "conn-bili",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport((req) => {
        if (req.url.includes("/web-interface/view")) {
          return jsonResponse({
            code: 0,
            data: {
              bvid: "BV1xx411c7mD",
              cid: 123456,
              title: "B站架构分享",
              desc: "视频简介内容",
              owner: { name: "UP主测试" },
              pubdate: 1796342400,
              subtitle: {
                list: [{ lan: "zh-CN", subtitle_url: "//aisubtitle.hdslb.com/demo.json" }],
              },
            },
          });
        }
        return jsonResponse({
          body: [
            { from: 0, to: 3, content: "大家好" },
            { from: 3, to: 8, content: "今天讲多源接入" },
          ],
        });
      }),
    });
    const biliDocs = await biliClients["source-fetch"]!.fetch(
      "https://www.bilibili.com/video/BV1xx411c7mD",
    );
    expect(biliDocs[0]?.title).toBe("B站架构分享");
    expect(biliDocs[0]?.content).toContain("今天讲多源接入");

    const asrClients = createStandaloneConnectorClients(audioTranscribeConnector, {
      id: "conn-asr",
      settings: { baseUrl: "https://api.openai.com/v1", model: "whisper-1" },
      credentials: { apiKey: "sk-test" },
      transport: new MockRouterTransport((req) => {
        if (req.url.endsWith("/audio/transcriptions")) {
          return jsonResponse({
            text: "Transcribed podcast segment.",
            language: "en",
            duration: 12.5,
          });
        }
        return new HttpResponse(
          200,
          new Headers({ "content-type": "audio/mpeg" }),
          new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00]),
        );
      }),
    });
    const asrDocs = await asrClients["source-fetch"]!.fetch("https://cdn.example.com/episode.mp3");
    expect(asrDocs[0]?.content).toContain("Transcribed podcast segment.");

    const pdfClients = createStandaloneConnectorClients(pdfDocumentConnector, {
      id: "conn-pdf",
      settings: {},
      credentials: {},
      transport: new MockRouterTransport(() => textResponse("not a real pdf", "text/plain", 200)),
    });
    await expect(pdfClients["source-fetch"]!.fetch("https://example.com/fake.pdf")).rejects.toThrow(
      /PDF/,
    );
  });
});
