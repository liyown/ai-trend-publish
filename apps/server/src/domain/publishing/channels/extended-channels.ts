import type { ContentPackage } from "#article";
import type {
  DiscordPublishClient,
  NotionPublishClient,
  PostizGatewayClient,
  PostizPublishClient,
  TelegramPublishClient,
  YuquePublishClient,
} from "#connectors";
import {
  ChannelGroup,
  ChannelId,
  ChannelSupportTier,
  ChannelTransport,
  PublicationTargetStatus,
  type ChannelDefinition,
  type JsonObject,
} from "@trendpublish/contracts";
import { TaskEffect } from "#runtime";
import type { ChannelAdapter } from "../adapter.ts";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublishReceipt,
  PublicationDestination,
} from "../domain.ts";
import type { ChannelRegistration } from "../profile.ts";
import type { PublicationAssetLoader } from "./weixin.ts";
import {
  callExternalEffect,
  createSimpleProfile,
  loadVerifiedAsset,
  pickCoverAsset,
  renderNotionBlocks,
  renderPackageMarkdown,
  renderPackagePlainText,
  renderTelegramHtml,
  slugifyTitle,
  splitTextChunks,
} from "./standard-channel.ts";

// ── 1. Telegram Channel ──────────────────────────────────────────────────────

export const TELEGRAM_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.TelegramChannel,
  name: "Telegram 频道",
  description: "通过 Telegram Bot API 向频道推送图文与自动分段 HTML 长文。",
  group: ChannelGroup.Broadcast,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.TelegramChannel],
  defaultPublicationType: "post",
};

export const TELEGRAM_POST_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.TelegramChannel,
    type: "post",
    version: "1",
    name: "Telegram 频道帖子",
    description: "将内容渲染为 Telegram 安全 HTML，自动适配 1024/4096 字符分段与封面图发送。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["html"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Telegram 频道的 HTML 帖子。",
);

export class TelegramChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.TelegramChannel;
  readonly version = "1";
  readonly channel = ChannelId.TelegramChannel;
  readonly publicationType = "post";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<TelegramPublishClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const html = renderTelegramHtml(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "html", content: html },
      assets: structuredClone(contentPackage.assets),
      ...(cover ? { metadata: { coverAssetId: cover.id } } : {}),
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const coverAssetId =
      typeof prepared.metadata?.coverAssetId === "string"
        ? prepared.metadata.coverAssetId
        : undefined;
    const cover = coverAssetId
      ? prepared.assets.find((asset) => asset.id === coverAssetId)
      : undefined;

    let firstResult: { messageId: number; url?: string } | undefined;
    let remainingHtml = prepared.body.content;

    if (cover) {
      const fitsInCaption = remainingHtml.length <= 1024;
      const captionHtml = fitsInCaption
        ? remainingHtml
        : `<b>${escapeSimpleHtml(prepared.title)}</b>${prepared.digest ? `\n\n<i>${escapeSimpleHtml(prepared.digest)}</i>` : ""}`.slice(
            0,
            1024,
          );
      firstResult = await context.task.run(
        {
          id: `telegram-photo:${cover.checksum}`,
          version: this.version,
          input: { preparedChecksum: prepared.checksum, coverChecksum: cover.checksum },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(async () =>
            client.sendPhoto(
              {
                photo: await loadVerifiedAsset(this.options.assetLoader, cover, signal),
                captionHtml,
              },
              { signal, traceId: context.task.jobId },
            ),
          ),
      );
      remainingHtml = fitsInCaption ? "" : remainingHtml;
    }

    const chunks = splitTextChunks(remainingHtml, 4000);
    for (const [index, chunk] of chunks.entries()) {
      const sent = await context.task.run(
        {
          id: `telegram-message:${index}`,
          version: this.version,
          input: { preparedChecksum: prepared.checksum, index, length: chunk.length },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(() =>
            client.sendMessage(
              { html: chunk, replyToMessageId: index === 0 ? firstResult?.messageId : undefined },
              { signal, traceId: context.task.jobId },
            ),
          ),
      );
      if (!firstResult) firstResult = sent;
    }

    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: String(firstResult?.messageId ?? context.idempotencyKey.slice(0, 16)),
      ...(firstResult?.url ? { url: firstResult.url } : {}),
      publishedAt: context.now().toISOString(),
      message: `已推送到 Telegram（共 ${(cover ? 1 : 0) + chunks.length} 条消息）`,
    };
  }
}

// ── 2. Discord Channel ───────────────────────────────────────────────────────

export const DISCORD_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Discord,
  name: "Discord",
  description: "通过 Discord Webhook 向文字频道或论坛（Forum）发送趋势内容。",
  group: ChannelGroup.Broadcast,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Discord],
  defaultPublicationType: "post",
};

export const DISCORD_POST_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Discord,
    type: "post",
    version: "1",
    name: "Discord 频道 / 论坛帖",
    description: "以 Embed 摘要与分段 Markdown 发送至 Discord 频道或自动创建 Forum 帖子。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["markdown"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Discord 频道或 Forum 的 Markdown 帖子。",
);

export class DiscordChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Discord;
  readonly version = "1";
  readonly channel = ChannelId.Discord;
  readonly publicationType = "post";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<DiscordPublishClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const markdown = renderPackageMarkdown(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "markdown", content: markdown },
      assets: structuredClone(contentPackage.assets),
      ...(cover ? { metadata: { coverAssetId: cover.id } } : {}),
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const coverAssetId =
      typeof prepared.metadata?.coverAssetId === "string"
        ? prepared.metadata.coverAssetId
        : undefined;
    const cover = coverAssetId
      ? prepared.assets.find((asset) => asset.id === coverAssetId)
      : undefined;
    const isForum = client.settings.threadMode === "forum";
    const bodyText = prepared.body.content.trim();
    const firstPart =
      bodyText.length <= 3800 ? bodyText : prepared.digest || bodyText.slice(0, 3800);
    const overflowChunks = bodyText.length <= 3800 ? [] : splitTextChunks(bodyText, 1900);

    const primary = await context.task.run(
      {
        id: "discord-post-primary",
        version: this.version,
        input: { preparedChecksum: prepared.checksum, isForum },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(async () =>
          client.post(
            {
              embedTitle: prepared.title,
              embedDescription: firstPart,
              ...(isForum ? { threadName: prepared.title } : {}),
              ...(cover
                ? {
                    attachment: await loadVerifiedAsset(
                      this.options.assetLoader,
                      cover,
                      signal,
                      8 * 1024 * 1024,
                    ),
                  }
                : {}),
            },
            { signal, traceId: context.task.jobId },
          ),
        ),
    );

    const threadId = isForum ? primary.channelId : undefined;
    for (const [index, chunk] of overflowChunks.entries()) {
      await context.task.run(
        {
          id: `discord-post-chunk:${index}`,
          version: this.version,
          input: { preparedChecksum: prepared.checksum, index, threadId },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(() =>
            client.post(
              { content: chunk, ...(threadId ? { threadId } : {}) },
              { signal, traceId: context.task.jobId },
            ),
          ),
      );
    }

    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: primary.messageId,
      publishedAt: context.now().toISOString(),
      message: isForum ? "已创建 Discord 论坛帖子" : "已推送到 Discord 频道",
      ...(primary.channelId ? { metadata: { channelId: primary.channelId } } : {}),
    };
  }
}

// ── 3. Yuque Channel ─────────────────────────────────────────────────────────

export const YUQUE_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Yuque,
  name: "语雀",
  description: "通过语雀 Open API 将 Markdown 文档写入指定知识库。",
  group: ChannelGroup.Knowledge,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Yuque],
  defaultPublicationType: "article",
};

export const YUQUE_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Yuque,
    type: "article",
    version: "1",
    name: "语雀知识库文档",
    description: "将 Markdown 正文与摘要写入语雀知识库，适合团队审校与知识归档。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["markdown"],
    optionalArtifacts: ["assets"],
  },
  "生成适用于语雀知识库的 Markdown 文档。",
);

export class YuqueChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Yuque;
  readonly version = "1";
  readonly channel = ChannelId.Yuque;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<YuquePublishClient>;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const markdown = renderPackageMarkdown(contentPackage);
    const slug = slugifyTitle(contentPackage.document.title, contentPackage.checksum);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "markdown", content: markdown },
      assets: structuredClone(contentPackage.assets),
      metadata: { slug },
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const slug =
      typeof prepared.metadata?.slug === "string"
        ? prepared.metadata.slug
        : slugifyTitle(prepared.title, prepared.checksum);
    const bodyMarkdown = prepared.digest
      ? `> ${prepared.digest}\n\n${prepared.body.content}`
      : prepared.body.content;
    const doc = await context.task.run(
      {
        id: "yuque-create-doc",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          slug,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.createDoc(
            { title: prepared.title, slug, bodyMarkdown },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: doc.id,
      url: doc.url,
      publishedAt: context.now().toISOString(),
      message: "已写入语雀知识库",
    };
  }
}

// ── 4. Notion Channel ────────────────────────────────────────────────────────

export const NOTION_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Notion,
  name: "Notion",
  description: "通过 Notion Open API 将结构化内容写入指定 Database 页面。",
  group: ChannelGroup.Knowledge,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Notion],
  defaultPublicationType: "article",
};

export const NOTION_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Notion,
    type: "article",
    version: "1",
    name: "Notion 数据库页面",
    description: "将文章 AST 转换为 Notion Blocks 写入指定数据库，支持超过 100 块自动分批追加。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["json"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Notion API 的页面属性与 Block 列表。",
);

export class NotionChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Notion;
  readonly version = "1";
  readonly channel = ChannelId.Notion;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<NotionPublishClient>;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const blocks = renderNotionBlocks(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "json", content: JSON.stringify(blocks, null, 2) },
      assets: structuredClone(contentPackage.assets),
      metadata: {
        blockCount: blocks.length,
        ...(cover?.source.uri.startsWith("https://") ? { coverUrl: cover.source.uri } : {}),
      },
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const blocks = JSON.parse(prepared.body.content) as JsonObject[];
    const coverUrl =
      typeof prepared.metadata?.coverUrl === "string" ? prepared.metadata.coverUrl : undefined;
    const page = await context.task.run(
      {
        id: "notion-create-page",
        version: this.version,
        input: { preparedChecksum: prepared.checksum, idempotencyKey: context.idempotencyKey },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.createPage(
            {
              title: prepared.title,
              summary: prepared.digest,
              coverUrl,
              blocks,
            },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: page.id,
      ...(page.url ? { url: page.url } : {}),
      publishedAt: context.now().toISOString(),
      message: `已创建 Notion 页面（共 ${blocks.length} 个内容块）`,
    };
  }
}

// ── 5. Postiz Channel ────────────────────────────────────────────────────────

export const POSTIZ_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Postiz,
  name: "Postiz",
  description: "通过 Postiz Public API 统一分发至 X / LinkedIn / Bluesky / Threads 等海外社媒。",
  group: ChannelGroup.Gateway,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Postiz],
  defaultPublicationType: "post",
};

export const POSTIZ_POST_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Postiz,
    type: "post",
    version: "1",
    name: "Postiz 社媒动态",
    description: "自动适配图文动态并经由 Postiz 推入草稿或立即发布；支持复用共享 Postiz 网关。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["text"],
    optionalArtifacts: ["cover"],
    publisherTools: [
      {
        id: "postiz-gateway",
        name: "Postiz 社媒网关（可选）",
        description: "若发布账号未填写独立 API Key，可关联连接页中已配置的共享 Postiz 社媒网关。",
        capability: "postiz-gateway",
        required: false,
      },
    ],
  },
  "生成适用于 Postiz 社媒分发的动态文案。",
);

export class PostizChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Postiz;
  readonly version = "1";
  readonly channel = ChannelId.Postiz;
  readonly publicationType = "post";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<PostizPublishClient>;
      resolveGatewayClient?(account: ChannelAccount): Promise<PostizGatewayClient | undefined>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(
    contentPackage: ContentPackage,
    _destination: PublicationDestination,
    account: ChannelAccount,
  ): Promise<PreparedPublicationInput> {
    const providerType =
      typeof account.config?.providerType === "string" ? account.config.providerType : undefined;
    const isLongformProvider =
      providerType === "devto" || providerType === "hashnode" || providerType === "medium";
    const body = isLongformProvider
      ? renderPackageMarkdown(contentPackage)
      : buildShortSocialPost(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: isLongformProvider ? "markdown" : "text", content: body },
      assets: structuredClone(contentPackage.assets),
      ...(cover ? { metadata: { coverAssetId: cover.id } } : {}),
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const channelClient = await this.options.resolveClient(account.connectionId);
    const gatewayClient = channelClient.hasDirectCredentials
      ? undefined
      : await this.options.resolveGatewayClient?.(account);
    const executor = gatewayClient ?? channelClient;
    const { integrationId, providerType, postType } = channelClient.settings;

    const coverAssetId =
      typeof prepared.metadata?.coverAssetId === "string"
        ? prepared.metadata.coverAssetId
        : undefined;
    const cover = coverAssetId
      ? prepared.assets.find((asset) => asset.id === coverAssetId)
      : undefined;

    const uploadedMedia = cover
      ? [
          await context.task.run(
            {
              id: `postiz-upload:${cover.checksum}`,
              version: this.version,
              input: cover,
              effect: TaskEffect.Unsafe,
            },
            async (signal) =>
              callExternalEffect(async () =>
                executor.uploadMedia(
                  await loadVerifiedAsset(this.options.assetLoader, cover, signal),
                  {
                    signal,
                    traceId: context.task.jobId,
                  },
                ),
              ),
          ),
        ]
      : [];

    const result = await context.task.run(
      {
        id: "postiz-create-post",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          integrationId,
          providerType,
          postType,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          executor.createPost(
            {
              integrationId,
              providerType,
              postType,
              title: prepared.title,
              content: prepared.body.content,
              media: uploadedMedia,
            },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: result.id,
      ...(result.url ? { url: result.url } : {}),
      publishedAt: context.now().toISOString(),
      message:
        postType === "draft"
          ? `已提交 Postiz 草稿（${providerType}）`
          : `已通过 Postiz 发布到 ${providerType}`,
      metadata: { stage: postType, providerType, integrationId },
    };
  }
}

export function createExtendedChannelRegistrations(options: {
  resolveTelegramClient(connectionId: string): Promise<TelegramPublishClient>;
  resolveDiscordClient(connectionId: string): Promise<DiscordPublishClient>;
  resolveYuqueClient(connectionId: string): Promise<YuquePublishClient>;
  resolveNotionClient(connectionId: string): Promise<NotionPublishClient>;
  resolvePostizClient(connectionId: string): Promise<PostizPublishClient>;
  resolvePostizGatewayClient?(account: ChannelAccount): Promise<PostizGatewayClient | undefined>;
  assetLoader: PublicationAssetLoader;
}): ChannelRegistration[] {
  return [
    {
      definition: TELEGRAM_CHANNEL_DEFINITION,
      profiles: [TELEGRAM_POST_PROFILE],
      adapters: [
        new TelegramChannelAdapter({
          resolveClient: options.resolveTelegramClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
    {
      definition: DISCORD_CHANNEL_DEFINITION,
      profiles: [DISCORD_POST_PROFILE],
      adapters: [
        new DiscordChannelAdapter({
          resolveClient: options.resolveDiscordClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
    {
      definition: YUQUE_CHANNEL_DEFINITION,
      profiles: [YUQUE_ARTICLE_PROFILE],
      adapters: [new YuqueChannelAdapter({ resolveClient: options.resolveYuqueClient })],
    },
    {
      definition: NOTION_CHANNEL_DEFINITION,
      profiles: [NOTION_ARTICLE_PROFILE],
      adapters: [new NotionChannelAdapter({ resolveClient: options.resolveNotionClient })],
    },
    {
      definition: POSTIZ_CHANNEL_DEFINITION,
      profiles: [POSTIZ_POST_PROFILE],
      adapters: [
        new PostizChannelAdapter({
          resolveClient: options.resolvePostizClient,
          resolveGatewayClient: options.resolvePostizGatewayClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
  ];
}

function buildShortSocialPost(contentPackage: ContentPackage): string {
  const title = contentPackage.document.title.trim();
  const digest = contentPackage.document.digest.trim();
  const plain = renderPackagePlainText(contentPackage).trim();
  const combined = [title, digest || plain].filter(Boolean).join("\n\n");
  return combined.length <= 2000 ? combined : `${combined.slice(0, 1997)}...`;
}

function escapeSimpleHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
