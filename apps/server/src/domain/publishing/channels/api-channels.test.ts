import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "vitest";
import {
  computeContentAssetChecksum,
  computeContentPackageChecksum,
  type ContentPackage,
} from "#article";
import {
  blueskyPublishConnector,
  ConnectorCategory,
  ConnectorExecutor,
  createBuiltInConnectorRegistry,
  createConnectorContext,
  createGhostAdminJwt,
  devtoPublishConnector,
  discordPublishConnector,
  ghostPublishConnector,
  githubMarkdownConnector,
  hashnodePublishConnector,
  mastodonPublishConnector,
  notionPublishConnector,
  postizGatewayConnector,
  postizPublishConnector,
  signHmacSha256Hex,
  telegramChannelConnector,
  webhookPublishConnector,
  wordpressPublishConnector,
  yuquePublishConnector,
  type BlueskyPublishClient,
  type DevtoPublishClient,
  type DiscordPublishClient,
  type GhostPublishClient,
  type GitHubMarkdownClient,
  type HashnodePublishClient,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type MastodonPublishClient,
  type NotionPublishClient,
  type PostizGatewayClient,
  type PostizPublishClient,
  type TelegramPublishClient,
  type WebhookPublishClient,
  type WordPressPublishClient,
  type YuquePublishClient,
} from "#connectors";
import {
  ArticleDocumentSchemaVersion,
  ArticleSchemaVersion,
  ArticleSourceFormat,
  ChannelId,
  ContentAssetMediaType,
  PublicationTargetStatus,
} from "@trendpublish/contracts";
import { MemoryTaskStore, TaskRunner } from "#runtime";
import {
  ChannelRegistry,
  createCoreChannelRegistrations,
  createExtendedChannelRegistrations,
  createGlobalChannelRegistrations,
  PublicationRunner,
  type PublicationAssetLoader,
} from "#publishing";

const PNG_BYTES = await sharp({
  create: { width: 16, height: 16, channels: 3, background: "orange" },
})
  .png()
  .toBuffer();

async function createSamplePackage(): Promise<ContentPackage> {
  const coverChecksum = await computeContentAssetChecksum(PNG_BYTES);
  const bodyChecksum = await computeContentAssetChecksum(PNG_BYTES);
  const bodyMarkdown = [
    "# AI Agent Publishing Trends",
    "",
    "Structured content should **prepare once** and fan out cleanly.",
    "",
    "- Official APIs first",
    "- Idempotent receipts",
    "",
    "```ts",
    'console.log("hello");',
    "```",
  ].join("\n");
  const base: Omit<ContentPackage, "checksum"> = {
    schemaVersion: ArticleSchemaVersion.ContentPackage,
    id: "content_sample_1",
    source: {
      format: ArticleSourceFormat.Markdown,
      title: "AI Agent Publishing Trends",
      digest: "Multi-channel publishing with deterministic adapters and verifiable receipts.",
      bodyMarkdown,
    },
    document: {
      schemaVersion: ArticleDocumentSchemaVersion.Current,
      title: "AI Agent Publishing Trends",
      digest: "Multi-channel publishing with deterministic adapters and verifiable receipts.",
      root: {
        id: "root",
        type: "root",
        children: [
          {
            id: "b1",
            type: "heading",
            depth: 1,
            children: [{ id: "i1", type: "text", text: "AI Agent Publishing Trends" }],
          },
          {
            id: "b2",
            type: "paragraph",
            children: [
              { id: "i2", type: "text", text: "Structured content should " },
              {
                id: "i3",
                type: "strong",
                children: [{ id: "i4", type: "text", text: "prepare once" }],
              },
              { id: "i5", type: "text", text: " and fan out cleanly." },
            ],
          },
          {
            id: "b3",
            type: "list",
            ordered: false,
            items: [
              {
                id: "li1",
                children: [
                  {
                    id: "lip1",
                    type: "paragraph",
                    children: [{ id: "lit1", type: "text", text: "Official APIs first" }],
                  },
                ],
              },
              {
                id: "li2",
                children: [
                  {
                    id: "lip2",
                    type: "paragraph",
                    children: [{ id: "lit2", type: "text", text: "Idempotent receipts" }],
                  },
                ],
              },
            ],
          },
          {
            id: "b4",
            type: "code",
            language: "ts",
            text: 'console.log("hello");',
          },
          {
            id: "b5",
            type: "paragraph",
            children: [{ id: "img1", type: "asset", assetId: "body-img-1", alt: "Diagram" }],
          },
        ],
      },
    },
    evidence: [],
    materials: [],
    assets: [
      {
        id: "cover-1",
        mediaType: ContentAssetMediaType.Image,
        source: { uri: "https://cdn.example.com/cover.png" },
        mimeType: "image/png",
        checksum: coverChecksum,
        alt: "Cover",
        metadata: { role: "cover" },
      },
      {
        id: "body-img-1",
        mediaType: ContentAssetMediaType.Image,
        source: { uri: "https://cdn.example.com/diagram.png" },
        mimeType: "image/png",
        checksum: bodyChecksum,
        alt: "Architecture Diagram",
      },
    ],
    identity: {
      id: "identity-1",
      name: "Tech Editorial",
      positioning: "AI engineering trends",
      audience: "Developers",
      tone: "Clear and objective",
      revision: 1,
    },
    build: {
      sourceHash: "source-hash-1",
      compilerVersion: "1",
    },
    quality: {
      reportId: "quality-1",
      policyVersion: "1",
      warnings: [],
    },
    origin: {
      planId: "plan-1",
      planRevision: 1,
      jobId: "job-article-1",
    },
    createdAt: "2026-12-04T08:00:00.000Z",
  };
  return {
    ...base,
    checksum: await computeContentPackageChecksum(base),
  };
}

const mockAssetLoader: PublicationAssetLoader = {
  async load(asset) {
    return {
      bytes: PNG_BYTES,
      mimeType: asset.mimeType ?? "image/png",
      filename: `${asset.id}.png`,
    };
  },
};

function makeTransport(
  handler: (request: HttpRequest) => {
    status?: number;
    body: unknown;
    headers?: Record<string, string>;
  },
): { requests: HttpRequest[]; transport: HttpTransport } {
  const requests: HttpRequest[] = [];
  const transport: HttpTransport = {
    async send(request): Promise<HttpResponse> {
      requests.push(request);
      const reply = handler(request);
      const bodyText = typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body);
      return {
        status: reply.status ?? 200,
        headers: new Headers(reply.headers ?? { "Content-Type": "application/json" }),
        body: new TextEncoder().encode(bodyText),
        text: () => bodyText,
        json: <T = unknown>() => JSON.parse(bodyText) as T,
      };
    },
    async stream() {
      throw new Error("streaming not used in publishing tests");
    },
  };
  return { requests, transport };
}

function instantiateConnector<TClient>(
  definition: Parameters<typeof createConnectorContext>[0],
  capabilityKey: string,
  settings: Record<string, unknown>,
  credentials: Record<string, unknown>,
  transport: HttpTransport,
): TClient {
  const connectionId = `conn-${definition.id}`;
  const executor = new ConnectorExecutor(definition.id, connectionId, transport);
  const context = createConnectorContext(
    definition,
    {
      id: connectionId,
      connectorId: definition.id,
      connectorVersion: definition.version,
      name: definition.displayName,
      enabled: true,
      settings: settings as never,
      credentials: credentials as never,
      metadata: {},
      revision: 1,
      createdAt: "2026-12-04T00:00:00.000Z",
      updatedAt: "2026-12-04T00:00:00.000Z",
    },
    executor,
  );
  const clients = definition.create(context);
  return clients[capabilityKey] as TClient;
}

test("built-in connector registry assigns explicit categories to every connector", () => {
  const registry = createBuiltInConnectorRegistry();
  const definitions = registry.list();
  const byId = new Map(definitions.map((item) => [item.id, item]));

  expect(byId.get("openai-compatible")?.category).toBe(ConnectorCategory.Model);
  expect(byId.get("gemini")?.category).toBe(ConnectorCategory.Model);
  expect(byId.get("tavily-search")?.category).toBe(ConnectorCategory.Source);
  expect(byId.get("dingtalk")?.category).toBe(ConnectorCategory.Notification);
  expect(byId.get("postiz-gateway")?.category).toBe(ConnectorCategory.Delivery);
  for (const channelId of Object.values(ChannelId)) {
    expect(byId.get(channelId)?.category).toBe(ConnectorCategory.Channel);
  }
});

test("webhook channel signs payloads with HMAC-SHA256 and idempotency key", async () => {
  const { requests, transport } = makeTransport(() => ({
    body: { id: "wh-101", url: "https://cms.example.com/posts/101" },
  }));
  const client = instantiateConnector<WebhookPublishClient>(
    webhookPublishConnector,
    "webhook-publish",
    { url: "https://hooks.example.com/publish", method: "POST", eventName: "article.ready" },
    { signingSecret: "wh-secret-123", bearerToken: "wh-bearer" },
    transport,
  );

  const registry = new ChannelRegistry(
    createCoreChannelRegistrations({
      resolveWebhookClient: async () => client,
      resolveGitHubClient: async () => {
        throw new Error("unused");
      },
      resolveGhostClient: async () => {
        throw new Error("unused");
      },
      resolveWordPressClient: async () => {
        throw new Error("unused");
      },
      assetLoader: mockAssetLoader,
    }),
  );

  const runner = new PublicationRunner(registry, {
    now: () => new Date("2026-12-04T09:00:00.000Z"),
  });
  const pkg = await createSamplePackage();
  const result = await runner.publish(
    {
      contentPackage: pkg,
      destinations: [
        {
          id: "dest-wh",
          channel: ChannelId.Webhook,
          accountId: "acc-wh",
          publicationType: "article",
        },
      ],
      accounts: [
        {
          id: "acc-wh",
          channel: ChannelId.Webhook,
          name: "CMS Hook",
          connectionId: "c1",
          revision: 1,
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("job-wh"),
  );

  expect(result.status, JSON.stringify(result.destinations)).toBe("succeeded");
  expect(result.destinations[0]?.receipt).toMatchObject({
    status: PublicationTargetStatus.Succeeded,
    externalId: "wh-101",
    url: "https://cms.example.com/posts/101",
  });
  const req = requests[0]!;
  expect(req.headers?.Authorization).toBe("Bearer wh-bearer");
  expect(req.headers?.["X-Idempotency-Key"]).toBeTruthy();
  const timestamp = req.headers?.["X-TrendPublish-Timestamp"] ?? "";
  expect(timestamp).toBeTruthy();
  const expectedSig = await signHmacSha256Hex(
    "wh-secret-123",
    `${timestamp}.${req.body as string}`,
  );
  expect(req.headers?.["X-TrendPublish-Signature"]).toBe(`sha256=${expectedSig}`);
});

test("github-markdown channel commits assets and opens a pull request in pull-request mode", async () => {
  const { requests, transport } = makeTransport((request) => {
    if (request.url.includes("/git/ref/heads/main")) {
      return { body: { object: { sha: "base-sha-1" } } };
    }
    if (request.url.includes("/git/refs") && request.method === "POST") {
      return { status: 201, body: { ref: "refs/heads/trendpublish/branch" } };
    }
    if (request.url.includes("/contents/") && request.method === "GET") {
      return { status: 404, body: { message: "Not Found" } };
    }
    if (request.url.includes("/contents/") && request.method === "PUT") {
      return {
        status: 201,
        body: {
          commit: { sha: "commit-sha-9" },
          content: { html_url: "https://github.com/acme/blog/blob/pr/post.md", path: "post.md" },
        },
      };
    }
    if (request.url.endsWith("/pulls") && request.method === "POST") {
      return {
        status: 201,
        body: { number: 42, html_url: "https://github.com/acme/blog/pull/42" },
      };
    }
    throw new Error(`Unexpected request: ${request.method} ${request.url}`);
  });

  const client = instantiateConnector<GitHubMarkdownClient>(
    githubMarkdownConnector,
    "github-markdown-publish",
    {
      owner: "acme",
      repo: "blog",
      branch: "main",
      commitMode: "pull-request",
      frontmatterPreset: "astro",
    },
    { token: "ghp_test_token" },
    transport,
  );

  const registry = new ChannelRegistry(
    createCoreChannelRegistrations({
      resolveWebhookClient: async () => {
        throw new Error("unused");
      },
      resolveGitHubClient: async () => client,
      resolveGhostClient: async () => {
        throw new Error("unused");
      },
      resolveWordPressClient: async () => {
        throw new Error("unused");
      },
      assetLoader: mockAssetLoader,
    }),
  );

  const runner = new PublicationRunner(registry, {
    now: () => new Date("2026-12-04T09:00:00.000Z"),
  });
  const result = await runner.publish(
    {
      contentPackage: await createSamplePackage(),
      destinations: [
        {
          id: "dest-gh",
          channel: ChannelId.GitHubMarkdown,
          accountId: "acc-gh",
          publicationType: "article",
        },
      ],
      accounts: [
        {
          id: "acc-gh",
          channel: ChannelId.GitHubMarkdown,
          name: "Astro Repo",
          connectionId: "c1",
          revision: 1,
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("job-gh"),
  );

  expect(result.status, JSON.stringify(result.destinations)).toBe("succeeded");
  expect(result.destinations[0]?.receipt).toMatchObject({
    externalId: "pr-42",
    url: "https://github.com/acme/blog/pull/42",
  });
  expect(requests.some((req) => req.url.endsWith("/pulls"))).toBe(true);
});

test("ghost and wordpress channels upload media and create posts with proper auth", async () => {
  const ghostJwt = await createGhostAdminJwt(
    "646464646464646464646464:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    1700000000,
  );
  expect(ghostJwt.split(".")).toHaveLength(3);

  const ghostMock = makeTransport((request) => {
    if (request.url.includes("/images/upload/")) {
      return { body: { images: [{ url: "https://blog.example.com/content/images/up.png" }] } };
    }
    return {
      status: 201,
      body: {
        posts: [{ id: "ghost-1", url: "https://blog.example.com/p/ghost-1/", status: "draft" }],
      },
    };
  });
  const wpMock = makeTransport((request) => {
    if (request.url.includes("/wp-json/wp/v2/media")) {
      return { status: 201, body: { id: 77, source_url: "https://wp.example.com/uploads/77.png" } };
    }
    return {
      status: 201,
      body: { id: 88, link: "https://wp.example.com/?p=88", status: "draft" },
    };
  });

  const ghostClient = instantiateConnector<GhostPublishClient>(
    ghostPublishConnector,
    "ghost-publish",
    { siteUrl: "https://blog.example.com", status: "draft", tags: "AI, Trends" },
    {
      adminApiKey:
        "646464646464646464646464:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    },
    ghostMock.transport,
  );
  const wpClient = instantiateConnector<WordPressPublishClient>(
    wordpressPublishConnector,
    "wordpress-publish",
    { siteUrl: "https://wp.example.com", username: "editor", status: "draft", categoryIds: "2,5" },
    { applicationPassword: "abcd efgh ijkl" },
    wpMock.transport,
  );

  const registry = new ChannelRegistry(
    createCoreChannelRegistrations({
      resolveWebhookClient: async () => {
        throw new Error("unused");
      },
      resolveGitHubClient: async () => {
        throw new Error("unused");
      },
      resolveGhostClient: async () => ghostClient,
      resolveWordPressClient: async () => wpClient,
      assetLoader: mockAssetLoader,
    }),
  );

  const runner = new PublicationRunner(registry, {
    now: () => new Date("2026-12-04T09:00:00.000Z"),
  });
  const result = await runner.publish(
    {
      contentPackage: await createSamplePackage(),
      destinations: [
        {
          id: "dest-ghost",
          channel: ChannelId.Ghost,
          accountId: "acc-ghost",
          publicationType: "article",
        },
        {
          id: "dest-wp",
          channel: ChannelId.WordPress,
          accountId: "acc-wp",
          publicationType: "article",
        },
      ],
      accounts: [
        {
          id: "acc-ghost",
          channel: ChannelId.Ghost,
          name: "Ghost",
          connectionId: "cg",
          revision: 1,
        },
        { id: "acc-wp", channel: ChannelId.WordPress, name: "WP", connectionId: "cw", revision: 1 },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("job-cms"),
  );

  expect(result.status, JSON.stringify(result.destinations)).toBe("succeeded");
  expect(result.destinations[0]?.receipt?.externalId).toBe("ghost-1");
  expect(result.destinations[1]?.receipt?.externalId).toBe("88");
  expect(ghostMock.requests.every((req) => req.headers?.Authorization?.startsWith("Ghost "))).toBe(
    true,
  );
  expect(wpMock.requests.every((req) => req.headers?.Authorization?.startsWith("Basic "))).toBe(
    true,
  );
});

test("extended channels (telegram, discord, yuque, notion, postiz via shared gateway) publish cleanly", async () => {
  const tgMock = makeTransport(() => ({
    body: { ok: true, result: { message_id: 501, chat: { username: "ai_daily" } } },
  }));
  const discordMock = makeTransport(() => ({
    body: { id: "disc-901", channel_id: "thread-901" },
  }));
  const yuqueMock = makeTransport(() => ({
    body: { data: { id: 3001, slug: "ai-trends" } },
  }));
  const notionMock = makeTransport(() => ({
    body: { id: "notion-page-1", url: "https://www.notion.so/notion-page-1" },
  }));
  const postizGatewayMock = makeTransport((request) => {
    if (request.url.includes("/public/v1/upload")) {
      return { body: { id: "media-1", path: "/uploads/cover.png" } };
    }
    return { body: [{ postId: "postiz-777", releaseURL: "https://x.com/i/status/777" }] };
  });

  const tgClient = instantiateConnector<TelegramPublishClient>(
    telegramChannelConnector,
    "telegram-publish",
    { chatId: "@ai_daily" },
    { botToken: "12345:SECRET" },
    tgMock.transport,
  );
  const discordClient = instantiateConnector<DiscordPublishClient>(
    discordPublishConnector,
    "discord-publish",
    { threadMode: "forum", username: "TrendBot" },
    { webhookUrl: "https://discord.com/api/webhooks/1/tok" },
    discordMock.transport,
  );
  const yuqueClient = instantiateConnector<YuquePublishClient>(
    yuquePublishConnector,
    "yuque-publish",
    { groupLogin: "team", bookSlug: "daily", publicLevel: "1" },
    { token: "yuque-secret" },
    yuqueMock.transport,
  );
  const notionClient = instantiateConnector<NotionPublishClient>(
    notionPublishConnector,
    "notion-publish",
    { databaseId: "db-123", titleProperty: "Name", summaryProperty: "Summary" },
    { token: "ntn_secret" },
    notionMock.transport,
  );
  const postizChannelClient = instantiateConnector<PostizPublishClient>(
    postizPublishConnector,
    "postiz-publish",
    { integrationId: "int-x-1", providerType: "x", postType: "draft" },
    {},
    postizGatewayMock.transport,
  );
  const postizGatewayClient = instantiateConnector<PostizGatewayClient>(
    postizGatewayConnector,
    "postiz-gateway",
    { baseUrl: "https://api.postiz.com" },
    { apiKey: "postiz-shared-key" },
    postizGatewayMock.transport,
  );

  const registry = new ChannelRegistry(
    createExtendedChannelRegistrations({
      resolveTelegramClient: async () => tgClient,
      resolveDiscordClient: async () => discordClient,
      resolveYuqueClient: async () => yuqueClient,
      resolveNotionClient: async () => notionClient,
      resolvePostizClient: async () => postizChannelClient,
      resolvePostizGatewayClient: async () => postizGatewayClient,
      assetLoader: mockAssetLoader,
    }),
  );

  const runner = new PublicationRunner(registry, {
    now: () => new Date("2026-12-04T09:00:00.000Z"),
  });
  const result = await runner.publish(
    {
      contentPackage: await createSamplePackage(),
      destinations: [
        {
          id: "d-tg",
          channel: ChannelId.TelegramChannel,
          accountId: "a-tg",
          publicationType: "post",
        },
        { id: "d-dc", channel: ChannelId.Discord, accountId: "a-dc", publicationType: "post" },
        { id: "d-yq", channel: ChannelId.Yuque, accountId: "a-yq", publicationType: "article" },
        { id: "d-nt", channel: ChannelId.Notion, accountId: "a-nt", publicationType: "article" },
        { id: "d-pz", channel: ChannelId.Postiz, accountId: "a-pz", publicationType: "post" },
      ],
      accounts: [
        {
          id: "a-tg",
          channel: ChannelId.TelegramChannel,
          name: "TG",
          connectionId: "c1",
          revision: 1,
        },
        { id: "a-dc", channel: ChannelId.Discord, name: "DC", connectionId: "c2", revision: 1 },
        { id: "a-yq", channel: ChannelId.Yuque, name: "YQ", connectionId: "c3", revision: 1 },
        { id: "a-nt", channel: ChannelId.Notion, name: "NT", connectionId: "c4", revision: 1 },
        {
          id: "a-pz",
          channel: ChannelId.Postiz,
          name: "Postiz X",
          connectionId: "c5",
          revision: 1,
          publisher: { toolConnectionIds: ["shared-postiz-gateway"] },
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("job-ext"),
  );

  expect(result.status, JSON.stringify(result.destinations)).toBe("succeeded");
  expect(result.destinations.map((d) => d.receipt?.externalId)).toEqual([
    "501",
    "disc-901",
    "3001",
    "notion-page-1",
    "postiz-777",
  ]);
  expect(result.destinations[0]?.receipt?.url).toBe("https://t.me/ai_daily/501");
  expect(result.destinations[2]?.receipt?.url).toBe("https://www.yuque.com/team/daily/ai-trends");
  expect(
    postizGatewayMock.requests.every((req) => req.headers?.Authorization === "postiz-shared-key"),
  ).toBe(true);
});

test("Global official API channels (Bluesky, Mastodon, Dev.to, Hashnode) publish end-to-end", async () => {
  const bskyMock = makeTransport((req) => {
    if (req.url.includes("createSession")) {
      return {
        status: 200,
        body: {
          accessJwt: "bsky-jwt",
          did: "did:plc:abc123",
          handle: "trend.bsky.social",
        },
      };
    }
    if (req.url.includes("uploadBlob")) {
      return {
        status: 200,
        body: {
          blob: { $type: "blob", ref: { $link: "bafkrei1" }, mimeType: "image/png", size: 12 },
        },
      };
    }
    if (req.url.includes("createRecord")) {
      return {
        status: 200,
        body: { uri: "at://did:plc:abc123/app.bsky.feed.post/3kxyz", cid: "cid-1" },
      };
    }
    return { status: 404, body: {} };
  });

  const mastodonMock = makeTransport((req) => {
    if (req.url.includes("/api/v2/media")) {
      return { status: 200, body: { id: "media-88" } };
    }
    if (req.url.includes("/api/v1/statuses")) {
      return {
        status: 200,
        body: { id: "toot-99", url: "https://mastodon.social/@trend/toot-99" },
      };
    }
    return { status: 404, body: {} };
  });

  const devtoMock = makeTransport((req) => {
    if (req.url.includes("/api/articles")) {
      return {
        status: 201,
        body: { id: 4201, url: "https://dev.to/trend/ai-agent-publishing" },
      };
    }
    return { status: 404, body: {} };
  });

  const hashnodeMock = makeTransport((req) => {
    if (req.url.includes("gql.hashnode.com")) {
      return {
        status: 200,
        body: {
          data: {
            createDraft: {
              draft: { id: "hn-draft-1", slug: "ai-agent-publishing" },
            },
          },
        },
      };
    }
    return { status: 404, body: {} };
  });

  const bskyClient = instantiateConnector<BlueskyPublishClient>(
    blueskyPublishConnector,
    "bluesky-publish",
    { serviceUrl: "https://bsky.social", identifier: "trend.bsky.social" },
    { appPassword: "app-password" },
    bskyMock.transport,
  );
  const mastodonClient = instantiateConnector<MastodonPublishClient>(
    mastodonPublishConnector,
    "mastodon-publish",
    { instanceUrl: "https://mastodon.social", visibility: "public" },
    { accessToken: "masto-token" },
    mastodonMock.transport,
  );
  const devtoClient = instantiateConnector<DevtoPublishClient>(
    devtoPublishConnector,
    "devto-publish",
    { published: false, tags: "ai, typescript" },
    { apiKey: "devto-secret" },
    devtoMock.transport,
  );
  const hashnodeClient = instantiateConnector<HashnodePublishClient>(
    hashnodePublishConnector,
    "hashnode-publish",
    { publicationId: "pub-123", mode: "draft" },
    { token: "hn-pat" },
    hashnodeMock.transport,
  );

  const registry = new ChannelRegistry(
    createGlobalChannelRegistrations({
      resolveBlueskyClient: async () => bskyClient,
      resolveMastodonClient: async () => mastodonClient,
      resolveDevtoClient: async () => devtoClient,
      resolveHashnodeClient: async () => hashnodeClient,
      assetLoader: mockAssetLoader,
    }),
  );

  const runner = new PublicationRunner(registry, {
    now: () => new Date("2026-12-04T09:00:00.000Z"),
  });
  const result = await runner.publish(
    {
      contentPackage: await createSamplePackage(),
      destinations: [
        { id: "d-bsky", channel: ChannelId.Bluesky, accountId: "a-bsky", publicationType: "post" },
        {
          id: "d-masto",
          channel: ChannelId.Mastodon,
          accountId: "a-masto",
          publicationType: "post",
        },
        {
          id: "d-devto",
          channel: ChannelId.Devto,
          accountId: "a-devto",
          publicationType: "article",
        },
        {
          id: "d-hn",
          channel: ChannelId.Hashnode,
          accountId: "a-hn",
          publicationType: "article",
        },
      ],
      accounts: [
        {
          id: "a-bsky",
          channel: ChannelId.Bluesky,
          name: "Bluesky",
          connectionId: "g1",
          revision: 1,
        },
        {
          id: "a-masto",
          channel: ChannelId.Mastodon,
          name: "Mastodon",
          connectionId: "g2",
          revision: 1,
        },
        {
          id: "a-devto",
          channel: ChannelId.Devto,
          name: "Dev.to",
          connectionId: "g3",
          revision: 1,
        },
        {
          id: "a-hn",
          channel: ChannelId.Hashnode,
          name: "Hashnode",
          connectionId: "g4",
          revision: 1,
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("job-global"),
  );

  expect(result.status, JSON.stringify(result.destinations)).toBe("succeeded");
  expect(result.destinations[0]?.receipt?.url).toBe(
    "https://bsky.app/profile/trend.bsky.social/post/3kxyz",
  );
  expect(result.destinations[1]?.receipt?.externalId).toBe("toot-99");
  expect(result.destinations[2]?.receipt?.externalId).toBe("4201");
  expect(result.destinations[3]?.receipt?.externalId).toBe("hn-draft-1");
});

test("Bluesky channel automatically optimizes an oversized cover image to fit its 950 KiB blob limit", async () => {
  const width = 900;
  const height = 600;
  const oversizedCover = await sharp(randomBytes(width * height * 3), {
    raw: { width, height, channels: 3 },
  })
    .png()
    .toBuffer();
  expect(oversizedCover.byteLength).toBeGreaterThan(950 * 1024);

  let uploadedBlobBytes = 0;
  const bskyMock = makeTransport((req) => {
    if (req.url.includes("createSession")) {
      return {
        status: 200,
        body: {
          did: "did:plc:oversized",
          accessJwt: "jwt-1",
          handle: "trend.bsky.social",
        },
      };
    }
    if (req.url.includes("uploadBlob")) {
      uploadedBlobBytes =
        req.body instanceof Uint8Array
          ? req.body.byteLength
          : typeof req.body === "string"
            ? Buffer.byteLength(req.body)
            : 0;
      return {
        status: 200,
        body: {
          blob: {
            $type: "blob",
            ref: { $link: "bafkrei-compressed" },
            mimeType: "image/jpeg",
            size: uploadedBlobBytes,
          },
        },
      };
    }
    if (req.url.includes("createRecord")) {
      return {
        status: 200,
        body: {
          uri: "at://did:plc:oversized/app.bsky.feed.post/3kbig",
          cid: "cid-big",
        },
      };
    }
    return { status: 404, body: {} };
  });

  const bskyClient = instantiateConnector<BlueskyPublishClient>(
    blueskyPublishConnector,
    "bluesky-publish",
    { serviceUrl: "https://bsky.social", identifier: "trend.bsky.social" },
    { appPassword: "xxxx-xxxx-xxxx-xxxx" },
    bskyMock.transport,
  );
  const sample = await createSamplePackage();
  const coverChecksum = await computeContentAssetChecksum(oversizedCover);
  const { checksum: _old, ...rest } = sample;
  const pkgBase: Omit<ContentPackage, "checksum"> = {
    ...rest,
    assets: sample.assets.map((asset) =>
      asset.id === "cover-1" ? { ...asset, checksum: coverChecksum } : asset,
    ),
  };
  const pkg: ContentPackage = {
    ...pkgBase,
    checksum: await computeContentPackageChecksum(pkgBase),
  };
  const registry = new ChannelRegistry(
    createGlobalChannelRegistrations({
      resolveBlueskyClient: async () => bskyClient,
      resolveMastodonClient: async () => {
        throw new Error("unused");
      },
      resolveDevtoClient: async () => {
        throw new Error("unused");
      },
      resolveHashnodeClient: async () => {
        throw new Error("unused");
      },
      assetLoader: {
        async load() {
          return { bytes: oversizedCover, mimeType: "image/png", filename: "big-cover.png" };
        },
      },
    }),
  );
  const runner = new PublicationRunner(registry, {
    now: () => new Date("2026-12-04T09:00:00.000Z"),
  });
  const result = await runner.publish(
    {
      contentPackage: pkg,
      destinations: [
        {
          id: "d-bsky-big",
          channel: ChannelId.Bluesky,
          accountId: "a-bsky",
          publicationType: "post",
        },
      ],
      accounts: [
        {
          id: "a-bsky",
          channel: ChannelId.Bluesky,
          name: "Bluesky",
          connectionId: "g1",
          revision: 1,
        },
      ],
    },
    new TaskRunner(new MemoryTaskStore()).forJob("job-bsky-oversized"),
  );

  expect(result.status, JSON.stringify(result.destinations)).toBe("succeeded");
  expect(uploadedBlobBytes).toBeGreaterThan(0);
  expect(uploadedBlobBytes).toBeLessThanOrEqual(950 * 1024);
});
