import { expect, test } from "vitest";
import {
  ArticleResultKind,
  EmptySignalPolicy,
  JobStatus,
  SourceKind,
  SourceTimeRange,
  WorkspaceKind,
  type ContentPlan,
  type Source,
} from "@trendpublish/contracts";
import {
  ConnectorClientResolver,
  ConnectorManager,
  MemoryConnectionStore,
  MemoryCredentialStore,
  createBuiltInConnectorRegistry,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
} from "#connectors";
import { createSqliteDatabase } from "#db";
import {
  MemoryJobStore,
  MemoryRunStore,
  MemoryTaskStore,
  RunKind,
  RunManager,
  RunStatus,
  RunTriggerKind,
} from "#runtime";
import { createWorkspaceEntity, MemoryWorkspaceRepository } from "#workspace";
import {
  ArticleApplication,
  ResearchRouter,
  SourceGatherer,
  WorkspaceContentPlanResolver,
  applySourceFilters,
  discoverFeedsFromHtml,
  extractCustomApiCandidates,
  extractFocusTerms,
  extractSiteMonitorLinks,
  parseOpmlFeeds,
  shouldFireSourceFailureAlert,
  signalMatchesFocus,
  titleSimilarity,
} from "./index.ts";
import { AutomationApplication } from "../../automation/automation-application.ts";

function fakeResponse(body: string, contentType = "text/html", status = 200): HttpResponse {
  const bytes = new TextEncoder().encode(body);
  return {
    status,
    headers: new Headers({ "content-type": contentType }),
    text: () => body,
    json: <T>() => JSON.parse(body) as T,
    arrayBuffer: () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

class RoutingTestTransport implements HttpTransport {
  readonly requests: string[] = [];

  constructor(private readonly handler: (req: HttpRequest) => HttpResponse) {}

  async send(request: HttpRequest): Promise<HttpResponse> {
    this.requests.push(request.url);
    return this.handler(request);
  }

  async stream(): Promise<never> {
    throw new Error("streaming not used in source tests");
  }
}

test("parseOpmlFeeds preserves nested folder tags and deduplicates URLs", () => {
  const opml = `<?xml version="1.0" encoding="UTF-8"?>
  <opml version="2.0">
    <body>
      <outline text="AI 工程">
        <outline text="OpenAI Blog" xmlUrl="https://openai.com/blog/rss.xml" />
        <outline text="OpenAI Duplicate" xmlUrl="https://openai.com/blog/rss.xml" />
        <outline text="论文">
          <outline text="HF Papers" xmlUrl="https://huggingface.co/papers/rss" />
        </outline>
      </outline>
    </body>
  </opml>`;

  const feeds = parseOpmlFeeds(opml, ["批量导入"]);
  expect(feeds).toHaveLength(2);
  expect(feeds[0]).toMatchObject({
    name: "OpenAI Blog",
    kind: SourceKind.Rss,
    tags: ["批量导入", "AI 工程"],
    config: { url: "https://openai.com/blog/rss.xml" },
  });
  expect(feeds[1]?.tags).toEqual(["批量导入", "AI 工程", "论文"]);
});

test("discoverFeedsFromHtml and extractSiteMonitorLinks ignore nav chrome and apply linkPattern", () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Anthropic News</title>
      <link rel="alternate" type="application/rss+xml" title="Official RSS" href="/rss.xml" />
    </head>
    <body>
      <nav><a href="/news/pricing">Pricing Overview Link</a></nav>
      <main>
        <article>
          <a href="/news/claude-4-release">Introducing Claude 4 for Production Engineering</a>
          <a href="/news/agent-evals">Building Reliable Evaluation Suites for Agents</a>
          <a href="/careers/engineer">Join Our Research Team</a>
        </article>
      </main>
      <footer><a href="/news/privacy">Privacy Policy Notice</a></footer>
    </body>
  </html>`;

  const discovered = discoverFeedsFromHtml(html, "https://www.anthropic.com/news");
  expect(discovered).toEqual([{ title: "Official RSS", url: "https://www.anthropic.com/rss.xml" }]);

  const links = extractSiteMonitorLinks(html, "https://www.anthropic.com/news", "/news/");
  expect(links.map((l) => l.url)).toEqual([
    "https://www.anthropic.com/news/claude-4-release",
    "https://www.anthropic.com/news/agent-evals",
  ]);
});

test("extractCustomApiCandidates maps nested JSON arrays and applySourceFilters reports rejection reasons", () => {
  const json = {
    data: {
      entries: [
        {
          headline: "Rust 2.0 Agent Runtime Released",
          link: "https://example.com/rust-agent",
          desc: "Fast deterministic runtime",
          points: 240,
          published: "2026-12-04T08:00:00Z",
        },
        {
          headline: "Hiring: Senior Engineer Needed",
          link: "https://example.com/hiring",
          points: 300,
          published: "2026-12-04T08:00:00Z",
        },
        {
          headline: "Low Score AI Note",
          link: "https://example.com/low",
          points: 5,
          published: "2026-12-04T08:00:00Z",
        },
      ],
    },
  };

  const raw = extractCustomApiCandidates(
    json,
    {
      url: "https://api.example.com/feed",
      itemsPath: "data.entries",
      titleField: "headline",
      urlField: "link",
      summaryField: "desc",
      scoreField: "points",
      publishedAtField: "published",
    },
    "Custom API",
  );
  expect(raw).toHaveLength(3);

  const filtered = applySourceFilters(
    raw,
    {
      excludeKeywords: ["hiring"],
      minScore: 50,
      timeRange: SourceTimeRange.Day,
      limit: 10,
    },
    new Date("2026-12-04T12:00:00Z"),
  );
  expect(filtered.kept.map((item) => item.title)).toEqual(["Rust 2.0 Agent Runtime Released"]);
  expect(filtered.rejected).toHaveLength(2);
  expect(filtered.rejected[0]?.reason).toContain("排除词");
  expect(filtered.rejected[1]?.reason).toContain("低于阈值");
});

test("SourceGatherer runs zero-config built-ins, clusters multi-source resonance, and skips when empty", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();

  const rssXml = `<?xml version="1.0"?>
  <rss version="2.0"><channel><title>Tech Feed</title>
    <item>
      <title>OpenAI Launches Realtime Coding Agent Platform</title>
      <link>https://blog-a.example.com/openai-coding-agent</link>
      <description>New realtime platform for engineering teams.</description>
      <pubDate>Fri, 04 Dec 2026 09:00:00 GMT</pubDate>
    </item>
  </channel></rss>`;

  const apiJson = JSON.stringify({
    items: [
      {
        title: "OpenAI Launches Realtime Coding Agent Platform",
        url: "https://blog-b.example.com/openai-coding-agent-coverage",
        summary: "Second source covering the exact same launch.",
        score: 180,
      },
    ],
  });

  const transport = new RoutingTestTransport((req) => {
    if (req.url.includes("blog-a.example.com/rss.xml")) {
      return fakeResponse(rssXml, "application/rss+xml");
    }
    if (req.url.includes("api.example.com/trends")) {
      return fakeResponse(apiJson, "application/json");
    }
    throw new Error(`unexpected URL ${req.url}`);
  });

  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({
    registry,
    connections,
    credentials,
    transport,
  });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);

  // Notice: ZERO source connections are created in DB! Built-in RSS + Custom API work out of the box.
  const router = new ResearchRouter({ connectors, connectionManager });
  const gatherer = new SourceGatherer({
    workspace: db.workspace,
    connectors,
    router,
    consumedSources: db.consumedSources,
    sourceSignals: db.sourceSignals,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });

  const srcRss = createWorkspaceEntity({
    id: "src-rss",
    name: "Blog A RSS",
    enabled: true,
    kind: SourceKind.Rss,
    tags: ["AI"],
    priorityWeight: 1.5,
    config: { url: "https://blog-a.example.com/rss.xml" },
  }) as Source;
  const srcApi = createWorkspaceEntity({
    id: "src-api",
    name: "Trends API",
    enabled: true,
    kind: SourceKind.CustomApi,
    tags: ["AI"],
    priorityWeight: 1.2,
    config: {
      url: "https://api.example.com/trends",
      method: "GET",
      itemsPath: "items",
      titleField: "title",
      urlField: "url",
      summaryField: "summary",
      scoreField: "score",
    },
  }) as Source;
  await db.workspace.save(WorkspaceKind.Source, srcRss);
  await db.workspace.save(WorkspaceKind.Source, srcApi);

  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-ai-daily",
    name: "AI 日报",
    enabled: true,
    identityId: "id-ai",
    knowledgeBaseIds: [],
    sourceIds: [],
    sourceTags: ["AI"],
    emptySignalPolicy: EmptySignalPolicy.Skip,
    connections: { chat: "chat-1" },
    publishing: { destinations: [] },
  });
  await db.workspace.save(WorkspaceKind.ContentPlan, plan);

  // 1. Pre-gather merges both sources covering the same launch into 1 resonance signal (resonanceCount = 2)
  const outcome = await gatherer.gatherForPlan(plan, {
    task: { jobId: "job-1", taskId: "pre-gather" } as never,
    signal: new AbortController().signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });
  expect(outcome.briefing.totalSourcesChecked).toBe(2);
  expect(outcome.briefing.failedSourceCount).toBe(0);
  expect(outcome.briefing.freshSignals).toHaveLength(1);
  expect(outcome.briefing.freshSignals[0]?.resonanceCount).toBe(2);
  expect(outcome.briefing.freshSignals[0]?.sourceNames.sort()).toEqual([
    "Blog A RSS",
    "Trends API",
  ]);

  // Health metrics persisted automatically
  const updatedRss = await db.workspace.get(WorkspaceKind.Source, "src-rss");
  expect(updatedRss?.health?.status).toBe("ok");
  expect(updatedRss?.health?.lastItemCount).toBe(1);

  // 2. After marking that story consumed, ArticleApplication + AutomationApplication short-circuit cleanly with 0 LLM calls!
  await db.consumedSources.record({
    scopes: [
      { kind: "identity", id: "id-ai" },
      { kind: "plan", id: "plan-ai-daily" },
    ],
    urls: [
      {
        url: "https://blog-a.example.com/openai-coding-agent",
        title: "OpenAI Launches Realtime Coding Agent Platform",
      },
    ],
    jobId: "job-prev",
    packageId: "pkg-prev",
    consumedAt: "2026-12-04T09:30:00Z",
  });

  await db.workspace.save(
    WorkspaceKind.Identity,
    createWorkspaceEntity({
      id: "id-ai",
      name: "AI 观察",
      enabled: true,
      positioning: "技术观察",
      audience: "工程师",
      tone: "克制",
      forbiddenTopics: [],
    }),
  );

  let llmInvocations = 0;
  await connectionManager.save({
    id: "chat-1",
    connectorId: "openai-compatible",
    name: "Test Chat",
    enabled: true,
    settings: { baseUrl: "https://llm.example.com/v1", model: "test" },
    credentials: { apiKey: "sk-test" },
  });
  const resolver = new WorkspaceContentPlanResolver({
    workspace: db.workspace,
    connectors: {
      hasBuiltIn: (id: string) => connectors.hasBuiltIn(id),
      getBuiltIn: (id: string, cap: never) => connectors.getBuiltIn(id, cap),
      executeHttp: (op: string, req: HttpRequest, call?: never) =>
        connectors.executeHttp(op, req, call),
      get: async (id: string, cap: { key: string }) => {
        if (id === "chat-1" && cap.key === "chat") {
          return {
            complete: async () => {
              llmInvocations += 1;
              return { content: "{}" };
            },
          };
        }
        return await connectors.get(id, cap as never);
      },
    } as unknown as ConnectorClientResolver,
    connectionManager,
    consumedSources: db.consumedSources,
    sourceSignals: db.sourceSignals,
  });

  const jobs = new MemoryJobStore();
  const tasks = new MemoryTaskStore();
  const articles = new ArticleApplication({
    workspace: db.workspace,
    jobs,
    tasks,
    planResolver: resolver,
    consumedSources: db.consumedSources,
    sourceGatherer: gatherer,
    now: () => new Date("2026-12-04T10:05:00Z"),
  });
  const automations = new AutomationApplication({
    workspace: db.workspace,
    jobs,
    articles,
    publishing: {} as never,
    now: () => new Date("2026-12-04T10:05:00Z"),
  });

  const runJob = await automations.run({ contentPlanId: "plan-ai-daily" });
  expect(runJob.status).toBe(JobStatus.Succeeded);
  expect(runJob.output?.articleResultKind).toBe(ArticleResultKind.NoContent);
  expect(runJob.output?.skippedReason).toContain("无新增");
  expect(llmInvocations).toBe(0);

  db.close();
});

test("titleSimilarity detects bilingual and near-duplicate headlines", () => {
  expect(
    titleSimilarity(
      "OpenAI 发布新一代代码智能体平台",
      "OpenAI 发布新一代代码智能体平台，支持实时协作",
    ),
  ).toBeGreaterThanOrEqual(0.62);
  expect(titleSimilarity("完全无关的数据库内核文章", "新能源汽车销量创新高")).toBeLessThan(0.2);
});

test("SourceGatherer supports optional EmbeddingCapability semantic dedup when configured", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const transport = new RoutingTestTransport((req) => {
    if (req.url.includes("api.example.com/embed-test")) {
      return fakeResponse(
        JSON.stringify([
          {
            title: "Completely different phrasing about GPT release",
            url: "https://other-site.example.com/post-1",
          },
          {
            title: "Brand new Kubernetes storage engine announcement",
            url: "https://other-site.example.com/post-2",
          },
        ]),
        "application/json",
      );
    }
    if (req.url.includes("/embeddings")) {
      const rawBody = typeof req.body === "string" ? req.body : "{}";
      const body = JSON.parse(rawBody) as { input: string[] };
      return fakeResponse(
        JSON.stringify({
          data: body.input.map((text) => ({
            embedding: text.includes("GPT") ? [1, 0, 0] : [0, 1, 0],
          })),
        }),
        "application/json",
      );
    }
    throw new Error(`unexpected ${req.url}`);
  });
  const connectors = new ConnectorClientResolver({
    registry,
    connections,
    credentials,
    transport,
  });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  await connectionManager.save({
    id: "embed-1",
    connectorId: "openai-compatible",
    name: "Embedding",
    enabled: true,
    settings: { baseUrl: "https://embed.example.com/v1", model: "text-embedding-3-small" },
    credentials: { apiKey: "sk-embed" },
  });

  const router = new ResearchRouter({ connectors, connectionManager });
  const gatherer = new SourceGatherer({
    workspace,
    connectors,
    router,
    consumedSources: {
      record: async () => {},
      findCoveredUrlHashes: async () => new Set(),
      listRecent: async () => [
        {
          id: "cs-1",
          scopeKind: "plan",
          scopeId: "plan-embed",
          urlHash: "old-hash",
          canonicalUrl: "https://first-site.example.com/old",
          title: "中文版大模型重大更新",
          embedding: [0.99, 0.05, 0],
          jobId: "job-0",
          packageId: "pkg-0",
          consumedAt: "2026-12-03T10:00:00Z",
        },
      ],
    },
    now: () => new Date("2026-12-04T10:00:00Z"),
  });

  await workspace.save(
    WorkspaceKind.Source,
    createWorkspaceEntity({
      id: "src-embed",
      name: "Custom JSON",
      enabled: true,
      kind: SourceKind.CustomApi,
      tags: ["tech"],
      priorityWeight: 1,
      config: {
        url: "https://api.example.com/embed-test",
        method: "GET",
        titleField: "title",
        urlField: "url",
      },
    }) as Source,
  );

  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-embed",
    name: "Embed Plan",
    enabled: true,
    identityId: "id-1",
    knowledgeBaseIds: [],
    sourceIds: ["src-embed"],
    sourceTags: [],
    connections: { chat: "chat-1" },
    publishing: { destinations: [] },
  });

  const outcome = await gatherer.gatherForPlan(plan, {
    task: { jobId: "job-embed", taskId: "pre-gather" } as never,
    signal: new AbortController().signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });

  // First post has totally different wording/language from "中文版大模型重大更新", yet cosine similarity >= 0.86 dedups it!
  expect(outcome.briefing.freshSignals.map((s) => s.title)).toEqual([
    "Brand new Kubernetes storage engine announcement",
  ]);
});

test("SourceGatherer fires alert callback on 3rd consecutive failure and detects multi-source hotspots", async () => {
  expect(shouldFireSourceFailureAlert(1)).toBe(false);
  expect(shouldFireSourceFailureAlert(2)).toBe(false);
  expect(shouldFireSourceFailureAlert(3)).toBe(true);
  expect(shouldFireSourceFailureAlert(4)).toBe(false);
  expect(shouldFireSourceFailureAlert(9)).toBe(true);

  const workspace = new MemoryWorkspaceRepository();
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const transport = new RoutingTestTransport(() => {
    throw new Error("upstream 503 unavailable");
  });
  const connectors = new ConnectorClientResolver({
    registry,
    connections,
    credentials,
    transport,
  });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const router = new ResearchRouter({ connectors, connectionManager });
  const alerts: Array<{ sourceName: string; consecutiveFailures: number }> = [];
  const gatherer = new SourceGatherer({
    workspace,
    connectors,
    router,
    onSourceAlert: async (alert) => {
      alerts.push({
        sourceName: alert.sourceName,
        consecutiveFailures: alert.consecutiveFailures,
      });
    },
    now: () => new Date("2026-12-04T10:00:00Z"),
  });

  const broken = createWorkspaceEntity({
    id: "src-broken",
    name: "故障 RSS",
    enabled: true,
    kind: SourceKind.Rss,
    tags: ["test"],
    priorityWeight: 1,
    config: { url: "https://broken.example.com/feed.xml" },
  }) as Source;
  await workspace.save(WorkspaceKind.Source, broken);

  const ctx = {
    task: { jobId: "j1", taskId: "t1" } as never,
    signal: new AbortController().signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  };

  for (let i = 0; i < 3; i += 1) {
    const current = (await workspace.get(WorkspaceKind.Source, "src-broken"))!;
    await gatherer.pullSource(current, ctx, { bypassCache: true, updateHealth: true });
  }
  expect(alerts).toEqual([{ sourceName: "故障 RSS", consecutiveFailures: 3 }]);
});

test("hardening: health updates preserve source revision, site-monitor preserves fresh unconsumed links across hotspot handoff, and custom-api strips forbidden headers & non-http URLs", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();

  const capturedHeaders: Array<Record<string, string>> = [];
  const monitorHtml = `<!doctype html>
  <html><body><main>
    <a href="/news/launch-v2">Introducing Launch V2 for Engineering Teams</a>
  </main></body></html>`;

  const transport = new RoutingTestTransport((req) => {
    if (req.url.includes("news.example.com/list")) {
      return fakeResponse(monitorHtml, "text/html");
    }
    if (req.url.includes("api.example.com/custom")) {
      capturedHeaders.push(req.headers ?? {});
      return fakeResponse(
        JSON.stringify({
          items: [
            { title: "Valid Item", url: "https://api.example.com/post-1" },
            { title: "Malicious XSS", url: "javascript:alert(1)" },
            { title: "Local File", url: "file:///etc/passwd" },
          ],
        }),
        "application/json",
      );
    }
    throw new Error(`unexpected ${req.url}`);
  });

  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({
    registry,
    connections,
    credentials,
    transport,
  });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const router = new ResearchRouter({ connectors, connectionManager });

  let currentNow = new Date("2026-12-04T10:00:00Z");
  const gatherer = new SourceGatherer({
    workspace: db.workspace,
    connectors,
    router,
    consumedSources: db.consumedSources,
    sourceSignals: db.sourceSignals,
    now: () => currentNow,
  });

  const monitorSource = createWorkspaceEntity({
    id: "src-monitor",
    name: "News Monitor",
    enabled: true,
    kind: SourceKind.SiteMonitor,
    tags: ["monitor"],
    priorityWeight: 1,
    config: { url: "https://news.example.com/list", linkPattern: "/news/" },
  }) as Source;
  const customApiSource = createWorkspaceEntity({
    id: "src-custom",
    name: "Custom API",
    enabled: true,
    kind: SourceKind.CustomApi,
    tags: ["custom"],
    priorityWeight: 1,
    config: {
      url: "https://api.example.com/custom",
      method: "GET",
      headers: {
        Host: "evil.internal",
        "Content-Length": "999",
        "X-Api-Key": "secret-token",
      },
      itemsPath: "items",
      titleField: "title",
      urlField: "url",
    },
  }) as Source;
  await db.workspace.save(WorkspaceKind.Source, monitorSource);
  await db.workspace.save(WorkspaceKind.Source, customApiSource);

  const initialMonitor = (await db.workspace.get(WorkspaceKind.Source, "src-monitor"))!;
  const initialRevision = initialMonitor.revision;
  const initialUpdatedAt = initialMonitor.updatedAt;

  // 1. Custom API strips forbidden Host/Content-Length headers and filters out non-http URLs.
  const apiPull = await gatherer.pullSource(
    customApiSource,
    {
      task: { jobId: "j-api", taskId: "t-api" } as never,
      signal: new AbortController().signal,
      now: () => currentNow,
    },
    { updateHealth: true },
  );
  expect(apiPull.kept.map((item) => item.url)).toEqual(["https://api.example.com/post-1"]);
  expect(capturedHeaders[0]).toMatchObject({ "X-Api-Key": "secret-token" });
  expect(capturedHeaders[0]?.Host).toBeUndefined();
  expect(capturedHeaders[0]?.["Content-Length"]).toBeUndefined();

  // 2. Site monitor pull #1 (e.g., hotspot probe) discovers link and updates health WITHOUT bumping revision.
  const pull1 = await gatherer.pullSource(
    monitorSource,
    {
      task: { jobId: "j-1", taskId: "t-1" } as never,
      signal: new AbortController().signal,
      now: () => currentNow,
    },
    { updateHealth: true, persistSignals: true },
  );
  expect(pull1.kept).toHaveLength(1);
  const afterHealth = (await db.workspace.get(WorkspaceKind.Source, "src-monitor"))!;
  expect(afterHealth.health?.status).toBe("ok");
  expect(afterHealth.revision).toBe(initialRevision);
  expect(afterHealth.updatedAt).toBe(initialUpdatedAt);

  // 3. Site monitor pull #2 (1 minute later, e.g., ArticleApplication run) still sees the unconsumed fresh link!
  currentNow = new Date("2026-12-04T10:01:00Z");
  const pull2 = await gatherer.pullSource(
    monitorSource,
    {
      task: { jobId: "j-2", taskId: "t-2" } as never,
      signal: new AbortController().signal,
      now: () => currentNow,
    },
    { updateHealth: true, persistSignals: true },
  );
  expect(pull2.kept.map((item) => item.url)).toEqual(["https://news.example.com/news/launch-v2"]);

  // 4. Once 4 days pass without consumption (>72h freshness window), the old link is dropped as stale.
  currentNow = new Date("2026-12-08T10:01:00Z");
  const pull3 = await gatherer.pullSource(
    monitorSource,
    {
      task: { jobId: "j-3", taskId: "t-3" } as never,
      signal: new AbortController().signal,
      now: () => currentNow,
    },
    { updateHealth: true, persistSignals: true },
  );
  expect(pull3.kept).toHaveLength(0);

  // 5. ReDoS-like pattern in extractSiteMonitorLinks does not hang or throw.
  const redosLinks = extractSiteMonitorLinks(
    monitorHtml,
    "https://news.example.com/list",
    "/(a+)+$/",
  );
  expect(Array.isArray(redosLinks)).toBe(true);

  db.close();
});

test("hardening: RunManager.completeWithoutPublication settles queued publication sessions on NoContent skip", async () => {
  const jobs = new MemoryJobStore();
  const runs = new RunManager(
    new MemoryRunStore(),
    jobs,
    { publish: () => {} },
    () => new Date("2026-12-04T12:00:00Z"),
  );
  const run = await runs.createRun({
    kind: RunKind.Content,
    trigger: { kind: RunTriggerKind.Automation, automationId: "auto-1" },
    planId: "plan-1",
    planName: "AI 日报",
  });
  await runs.createMainSession(run.id);
  await runs.ensurePublicationSession(run.id, {
    destinationId: "dest-1",
    accountId: "acc-1",
    accountName: "公众号",
    channel: "weixin-official-account",
    publicationType: "article",
  });

  await runs.completeWithoutPublication(run.id, "今日无新增信号，已静默跳过");
  const detail = await runs.getDetail(run.id);
  expect(detail?.run.status).toBe(RunStatus.Succeeded);
  expect(detail?.run.publicationSummary.queued).toBe(0);
  expect(detail?.run.publicationSummary.succeeded).toBe(1);
  expect(detail?.run.finishedAt).toBeTruthy();
});

test("gatherForPlan filters pre-gathered signals and materials by requested topic focus", async () => {
  const rssXml = `<?xml version="1.0"?>
  <rss version="2.0"><channel><title>Tech Feed</title>
    <item>
      <title>OpenAI Launches Realtime Coding Agent Platform</title>
      <link>https://blog-a.example.com/openai-coding-agent</link>
      <description>New realtime platform for engineering teams.</description>
      <pubDate>Fri, 04 Dec 2026 09:00:00 GMT</pubDate>
    </item>
    <item>
      <title>Rust 2.0 Runtime Released With Deterministic Scheduling</title>
      <link>https://blog-a.example.com/rust-runtime</link>
      <description>Rust runtime ships deterministic scheduling.</description>
      <pubDate>Fri, 04 Dec 2026 09:30:00 GMT</pubDate>
    </item>
  </channel></rss>`;
  const transport = new RoutingTestTransport((req) => {
    if (req.url.includes("blog-a.example.com/rss.xml")) {
      return fakeResponse(rssXml, "application/rss+xml");
    }
    if (req.url.includes("example.com/unrelated")) {
      return fakeResponse(
        "<html><head><title>Market Weekly</title></head><body><article><h1>Stock Market Weekly</h1><p>Equities and bonds review for the week.</p></article></body></html>",
        "text/html",
      );
    }
    throw new Error(`unexpected URL ${req.url}`);
  });
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({ registry, connections, credentials, transport });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const router = new ResearchRouter({ connectors, connectionManager });
  const workspace = new MemoryWorkspaceRepository();
  const gatherer = new SourceGatherer({
    workspace,
    connectors,
    router,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });
  await workspace.save(
    WorkspaceKind.Source,
    createWorkspaceEntity({
      id: "src-rss",
      name: "Blog A RSS",
      enabled: true,
      kind: SourceKind.Rss,
      tags: ["AI"],
      priorityWeight: 1.5,
      config: { url: "https://blog-a.example.com/rss.xml" },
    }) as Source,
  );
  await workspace.save(
    WorkspaceKind.Source,
    createWorkspaceEntity({
      id: "src-url",
      name: "Unrelated Page",
      enabled: true,
      kind: SourceKind.Url,
      tags: ["AI"],
      priorityWeight: 1.5,
      config: { url: "https://example.com/unrelated" },
    }) as Source,
  );
  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-focused",
    name: "AI 日报",
    enabled: true,
    identityId: "id-ai",
    knowledgeBaseIds: [],
    sourceIds: [],
    sourceTags: ["AI"],
    connections: { chat: "chat-1" },
    publishing: { destinations: [] },
  });
  const context = {
    task: { jobId: "job-1", taskId: "pre-gather" } as never,
    signal: new AbortController().signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  };

  const focused = await gatherer.gatherForPlan(plan, context, {
    focus: { topic: "Rust 2.0 运行时发布" },
  });
  expect(focused.briefing.freshSignals.map((signal) => signal.title)).toEqual([
    "Rust 2.0 Runtime Released With Deterministic Scheduling",
  ]);
  expect(focused.preFetchedMaterials).toHaveLength(0);

  const unfocused = await gatherer.gatherForPlan(plan, context);
  expect(unfocused.briefing.freshSignals).toHaveLength(3);
  expect(unfocused.preFetchedMaterials).toHaveLength(1);
});

function focusSignal(title: string) {
  return {
    title,
    url: "https://example.com/signal",
    sourceNames: ["Test"],
    resonanceCount: 1,
    priorityScore: 1,
  };
}

test("focus matching filters English stop words and generic Chinese bigrams", () => {
  const english = extractFocusTerms({ topic: "How to use the best AI Agent guide" });
  expect(english).toEqual(expect.arrayContaining(["ai", "agent"]));
  for (const stop of ["how", "to", "use", "the", "best", "guide"]) {
    expect(english).not.toContain(stop);
  }
  expect(signalMatchesFocus(focusSignal("How to use Python packaging tools"), english)).toBe(false);
  expect(signalMatchesFocus(focusSignal("How to use the Rust runtime safely"), english)).toBe(
    false,
  );

  const rustTerms = extractFocusTerms({ topic: "How to use Rust" });
  expect(rustTerms).toEqual(["rust"]);
  expect(signalMatchesFocus(focusSignal("How to use the Rust runtime safely"), rustTerms)).toBe(
    true,
  );
  expect(signalMatchesFocus(focusSignal("OpenAI releases new model"), rustTerms)).toBe(false);

  const chinese = extractFocusTerms({ topic: "如何发布 Rust 运行时更新" });
  expect(chinese).toEqual(expect.arrayContaining(["rust", "运行", "行时"]));
  for (const stop of ["如何", "发布", "更新"]) {
    expect(chinese).not.toContain(stop);
  }
  expect(signalMatchesFocus(focusSignal("OpenAI 发布新功能更新"), chinese)).toBe(false);
  expect(signalMatchesFocus(focusSignal("Rust 运行时的调度改进"), chinese)).toBe(true);
});

test("gatherForPlan cancellation propagates without health updates while TimeoutError stays a failure", async () => {
  const workspace = new MemoryWorkspaceRepository();
  const source = createWorkspaceEntity({
    id: "src-cancel-rss",
    name: "Cancel RSS",
    enabled: true,
    kind: SourceKind.Rss,
    tags: ["cancel"],
    priorityWeight: 1,
    config: { url: "https://cancel.example.com/feed.xml" },
  }) as Source;
  await workspace.save(WorkspaceKind.Source, source);
  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-cancel-gather",
    name: "Cancel Plan",
    enabled: true,
    identityId: "id-cancel",
    knowledgeBaseIds: [],
    sourceIds: ["src-cancel-rss"],
    sourceTags: [],
    connections: { chat: "chat-1" },
    publishing: { destinations: [] },
  });

  let requests = 0;
  let markStarted: () => void = () => {};
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const transport: HttpTransport = {
    async send(_request, transportContext) {
      requests += 1;
      markStarted();
      return await new Promise<HttpResponse>((_resolve, reject) => {
        const fail = () => reject(new DOMException("aborted", "AbortError"));
        if (transportContext.signal?.aborted) fail();
        else transportContext.signal?.addEventListener("abort", fail, { once: true });
      });
    },
    async stream(): Promise<never> {
      throw new Error("streaming not used");
    },
  };
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({ registry, connections, credentials, transport });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const router = new ResearchRouter({ connectors, connectionManager });
  const alerts: string[] = [];
  const gatherer = new SourceGatherer({
    workspace,
    connectors,
    router,
    onSourceAlert: async (alert) => {
      alerts.push(alert.sourceName);
    },
    now: () => new Date("2026-12-04T10:00:00Z"),
  });

  // Pre-aborted cancellation never starts a pull or records health.
  const preAborted = new AbortController();
  preAborted.abort(new DOMException("任务已取消", "AbortError"));
  await expect(
    gatherer.gatherForPlan(plan, {
      task: { jobId: "job-pre", taskId: "pre-gather" } as never,
      signal: preAborted.signal,
      now: () => new Date("2026-12-04T10:00:00Z"),
    }),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(requests).toBe(0);
  expect((await workspace.get(WorkspaceKind.Source, source.id))?.health).toBeUndefined();

  // Aborting mid-pull rejects with AbortError, does not record failure health or fire alerts.
  const controller = new AbortController();
  const gathering = gatherer.gatherForPlan(plan, {
    task: { jobId: "job-cancel", taskId: "pre-gather" } as never,
    signal: controller.signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });
  await started;
  controller.abort(new DOMException("任务已取消", "AbortError"));
  await expect(gathering).rejects.toMatchObject({ name: "AbortError" });
  expect(requests).toBe(1);
  expect(alerts).toEqual([]);
  expect((await workspace.get(WorkspaceKind.Source, source.id))?.health).toBeUndefined();

  // A per-source TimeoutError remains a normal failure result with health recorded.
  const timedOut = new AbortController();
  timedOut.abort(new DOMException("数据源拉取超时", "TimeoutError"));
  const outcome = await gatherer.gatherForPlan(plan, {
    task: { jobId: "job-timeout", taskId: "pre-gather" } as never,
    signal: timedOut.signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });
  expect(outcome.briefing.failedSourceCount).toBe(1);
  const health = (await workspace.get(WorkspaceKind.Source, source.id))?.health;
  expect(health?.status).toBe("error");
  expect(health?.lastError).toContain("超时");
  expect(alerts).toEqual([]);
});

test("gatherForPlan drops pre-fetched URL materials once the source URL was consumed", async () => {
  const db = createSqliteDatabase(":memory:");
  await db.ensureSchema();
  const html = `<!doctype html><html><head><title>Launch Notes</title></head><body><article>
    <h1>Launch Notes</h1>
    <p>${"This is a detailed launch note describing new product capabilities for engineering teams. ".repeat(8)}</p>
  </article></body></html>`;
  const transport = new RoutingTestTransport((req) => {
    if (req.url.startsWith("https://example.com/launch-notes")) {
      return fakeResponse(html, "text/html");
    }
    throw new Error(`unexpected URL ${req.url}`);
  });
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({ registry, connections, credentials, transport });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const router = new ResearchRouter({ connectors, connectionManager });
  const gatherer = new SourceGatherer({
    workspace: db.workspace,
    connectors,
    router,
    consumedSources: db.consumedSources,
    sourceSignals: db.sourceSignals,
    now: () => new Date("2026-12-04T10:00:00Z"),
  });
  await db.workspace.save(
    WorkspaceKind.Source,
    createWorkspaceEntity({
      id: "src-url-consumable",
      name: "Launch Page",
      enabled: true,
      kind: SourceKind.Url,
      tags: ["url"],
      priorityWeight: 1,
      config: { url: "https://example.com/launch-notes" },
    }) as Source,
  );
  const plan = createWorkspaceEntity<Omit<ContentPlan, "revision" | "createdAt" | "updatedAt">>({
    id: "plan-url-consumed",
    name: "URL Plan",
    enabled: true,
    identityId: "id-url",
    knowledgeBaseIds: [],
    sourceIds: ["src-url-consumable"],
    sourceTags: [],
    connections: { chat: "chat-1" },
    publishing: { destinations: [] },
  });
  const context = {
    task: { jobId: "job-url", taskId: "pre-gather" } as never,
    signal: new AbortController().signal,
    now: () => new Date("2026-12-04T10:00:00Z"),
  };

  const first = await gatherer.gatherForPlan(plan, context);
  expect(first.briefing.freshSignals).toHaveLength(1);
  expect(first.preFetchedMaterials).toHaveLength(1);
  expect(first.briefing.freshSignals[0]?.url).toBe("https://example.com/launch-notes");

  await db.consumedSources.record({
    scopes: [
      { kind: "identity", id: plan.identityId },
      { kind: "plan", id: plan.id },
    ],
    urls: [
      {
        url: "https://example.com/launch-notes",
        title: first.briefing.freshSignals[0]!.title,
      },
    ],
    jobId: "job-prev",
    packageId: "pkg-prev",
    consumedAt: "2026-12-04T09:30:00Z",
  });

  const second = await gatherer.gatherForPlan(plan, context);
  expect(second.briefing.freshSignals).toEqual([]);
  expect(second.preFetchedMaterials).toEqual([]);
  db.close();
});
