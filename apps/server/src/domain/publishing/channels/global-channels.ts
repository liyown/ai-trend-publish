import type { ContentPackage } from "#article";
import type {
  BlueskyPublishClient,
  DevtoPublishClient,
  HashnodePublishClient,
  MastodonPublishClient,
} from "#connectors";
import {
  ChannelGroup,
  ChannelId,
  ChannelSupportTier,
  ChannelTransport,
  PublicationTargetStatus,
  type ChannelDefinition,
} from "@trendpublish/contracts";
import { TaskEffect } from "#runtime";
import type { ChannelAdapter } from "../adapter.ts";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublishReceipt,
} from "../domain.ts";
import type { ChannelRegistration } from "../profile.ts";
import type { ImageDeliverySpec } from "../image-delivery.ts";
import type { PublicationAssetLoader } from "./weixin.ts";
import {
  callExternalEffect,
  createSimpleProfile,
  loadVerifiedAsset,
  pickCoverAsset,
  renderPackageMarkdown,
  renderPackagePlainText,
  splitTextChunks,
} from "./standard-channel.ts";

const BLUESKY_IMAGE_SPEC: ImageDeliverySpec = {
  maxBytes: 950 * 1024,
  allowedFormats: ["jpeg", "png", "webp"],
  allowTransparency: true,
  maxDimension: 2048,
  minDimension: 320,
};

// ── 1. Bluesky ───────────────────────────────────────────────────────────────

export const BLUESKY_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Bluesky,
  name: "Bluesky",
  description: "通过 AT Protocol 官方协议发布动态、封面图并自动拆分为连推 Thread。",
  group: ChannelGroup.Broadcast,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Bluesky],
  defaultPublicationType: "post",
};

export const BLUESKY_POST_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Bluesky,
    type: "post",
    version: "1",
    name: "Bluesky 动态 / Thread",
    description: "按 280 字上限自动拆分连推 Thread 并上传封面图片。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["text"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Bluesky Thread 的短动态文本。",
);

export class BlueskyChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Bluesky;
  readonly version = "1";
  readonly channel = ChannelId.Bluesky;
  readonly publicationType = "post";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<BlueskyPublishClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const plain = renderPackagePlainText(contentPackage);
    const text = [contentPackage.document.title, contentPackage.document.digest, plain]
      .filter((item, idx, arr) => item.trim() && arr.indexOf(item) === idx)
      .join("\n\n");
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "text", content: text },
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
    const session = await client.createSession({ traceId: context.task.jobId });
    const coverAssetId =
      typeof prepared.metadata?.coverAssetId === "string"
        ? prepared.metadata.coverAssetId
        : undefined;
    const cover = coverAssetId
      ? prepared.assets.find((asset) => asset.id === coverAssetId)
      : undefined;

    const uploadedCover = cover
      ? await context.task.run(
          {
            id: `bluesky-blob:${cover.checksum}`,
            version: this.version,
            input: { checksum: cover.checksum },
            effect: TaskEffect.Unsafe,
          },
          async (signal) =>
            callExternalEffect(async () =>
              client.uploadBlob(
                session.accessJwt,
                await loadVerifiedAsset(
                  this.options.assetLoader,
                  cover,
                  signal,
                  BLUESKY_IMAGE_SPEC,
                ),
                { signal, traceId: context.task.jobId },
              ),
            ),
        )
      : undefined;

    const chunks = splitTextChunks(prepared.body.content, 280).slice(0, 8);
    let root: { uri: string; cid: string; url: string } | undefined;
    let parent: { uri: string; cid: string } | undefined;

    for (const [index, chunk] of chunks.entries()) {
      const posted = await context.task.run(
        {
          id: `bluesky-post:${index}`,
          version: this.version,
          input: { preparedChecksum: prepared.checksum, index },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(() =>
            client.createPost(
              {
                accessJwt: session.accessJwt,
                did: session.did,
                handle: session.handle,
                text: chunk,
                ...(root && parent
                  ? { reply: { root: { uri: root.uri, cid: root.cid }, parent } }
                  : {}),
                ...(index === 0 && uploadedCover
                  ? { image: { blob: uploadedCover, alt: cover?.alt ?? prepared.title } }
                  : {}),
              },
              { signal, traceId: context.task.jobId },
            ),
          ),
      );
      if (!root) root = posted;
      parent = { uri: posted.uri, cid: posted.cid };
    }

    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: root?.uri ?? context.idempotencyKey.slice(0, 20),
      ...(root?.url ? { url: root.url } : {}),
      publishedAt: context.now().toISOString(),
      message: `已发布到 Bluesky（共 ${chunks.length} 条 Thread）`,
    };
  }
}

// ── 2. Mastodon ──────────────────────────────────────────────────────────────

export const MASTODON_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Mastodon,
  name: "Mastodon",
  description: "通过 Mastodon 官方 REST API 发布嘟文、图片与分段连帖。",
  group: ChannelGroup.Broadcast,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Mastodon],
  defaultPublicationType: "post",
};

export const MASTODON_POST_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Mastodon,
    type: "post",
    version: "1",
    name: "Mastodon 嘟文 / 连帖",
    description: "按 480 字上限自动拆分连帖并上传封面媒体。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["text"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Mastodon 的短文本动态。",
);

export class MastodonChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Mastodon;
  readonly version = "1";
  readonly channel = ChannelId.Mastodon;
  readonly publicationType = "post";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<MastodonPublishClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const plain = renderPackagePlainText(contentPackage);
    const text = [contentPackage.document.title, contentPackage.document.digest, plain]
      .filter((item, idx, arr) => item.trim() && arr.indexOf(item) === idx)
      .join("\n\n");
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "text", content: text },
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

    const mediaId = cover
      ? await context.task.run(
          {
            id: `mastodon-media:${cover.checksum}`,
            version: this.version,
            input: { checksum: cover.checksum },
            effect: TaskEffect.Unsafe,
          },
          async (signal) =>
            callExternalEffect(async () =>
              client.uploadMedia(
                await loadVerifiedAsset(this.options.assetLoader, cover, signal),
                cover.alt ?? prepared.title,
                { signal, traceId: context.task.jobId },
              ),
            ),
        )
      : undefined;

    const chunks = splitTextChunks(prepared.body.content, 480).slice(0, 8);
    let first: { id: string; url?: string } | undefined;
    let lastId: string | undefined;

    for (const [index, chunk] of chunks.entries()) {
      const created = await context.task.run(
        {
          id: `mastodon-status:${index}`,
          version: this.version,
          input: { preparedChecksum: prepared.checksum, index },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(() =>
            client.createStatus(
              {
                status: chunk,
                ...(index === 0 && mediaId ? { mediaIds: [mediaId] } : {}),
                ...(lastId ? { inReplyToId: lastId } : {}),
              },
              {
                signal,
                traceId: context.task.jobId,
                idempotencyKey: `${context.idempotencyKey}:${index}`,
              },
            ),
          ),
      );
      if (!first) first = created;
      lastId = created.id;
    }

    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: first?.id ?? context.idempotencyKey.slice(0, 20),
      ...(first?.url ? { url: first.url } : {}),
      publishedAt: context.now().toISOString(),
      message: `已发布到 Mastodon（共 ${chunks.length} 条嘟文）`,
    };
  }
}

// ── 3. Dev.to ────────────────────────────────────────────────────────────────

export const DEVTO_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Devto,
  name: "Dev.to",
  description: "通过 Dev.to 官方 REST API 原生提交 Markdown 技术文章。",
  group: ChannelGroup.Blog,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Devto],
  defaultPublicationType: "article",
};

export const DEVTO_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Devto,
    type: "article",
    version: "1",
    name: "Dev.to 技术文章",
    description: "生成 Markdown 技术文章并提交到 Dev.to 草稿箱或直接发布。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["markdown"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Dev.to 的 Markdown 技术文章。",
);

export class DevtoChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Devto;
  readonly version = "1";
  readonly channel = ChannelId.Devto;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<DevtoPublishClient>;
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
      ...(cover?.source.uri.startsWith("https://")
        ? { metadata: { mainImage: cover.source.uri } }
        : {}),
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const mainImage =
      typeof prepared.metadata?.mainImage === "string" ? prepared.metadata.mainImage : undefined;
    const article = await context.task.run(
      {
        id: "devto-create-article",
        version: this.version,
        input: { preparedChecksum: prepared.checksum, idempotencyKey: context.idempotencyKey },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.createArticle(
            {
              title: prepared.title,
              description: prepared.digest,
              bodyMarkdown: prepared.body.content,
              mainImage,
            },
            { signal, traceId: context.task.jobId },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: article.id,
      ...(article.url ? { url: article.url } : {}),
      publishedAt: context.now().toISOString(),
      message: article.published ? "已发布到 Dev.to" : "已创建 Dev.to 草稿",
      metadata: { stage: article.published ? "published" : "draft" },
    };
  }
}

// ── 4. Hashnode ──────────────────────────────────────────────────────────────

export const HASHNODE_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Hashnode,
  name: "Hashnode",
  description: "通过 Hashnode 官方 GraphQL API v2 创建开发者博客草稿或正式文章。",
  group: ChannelGroup.Blog,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Hashnode],
  defaultPublicationType: "article",
};

export const HASHNODE_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Hashnode,
    type: "article",
    version: "1",
    name: "Hashnode 博客文章",
    description: "生成 Markdown 博客文章并通过 GraphQL API 写入 Hashnode 草稿箱或正式站点。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["markdown"],
    optionalArtifacts: ["cover"],
  },
  "生成适用于 Hashnode 的 Markdown 技术博客。",
);

export class HashnodeChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Hashnode;
  readonly version = "1";
  readonly channel = ChannelId.Hashnode;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<HashnodePublishClient>;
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
      ...(cover?.source.uri.startsWith("https://")
        ? { metadata: { coverImageUrl: cover.source.uri } }
        : {}),
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const coverImageUrl =
      typeof prepared.metadata?.coverImageUrl === "string"
        ? prepared.metadata.coverImageUrl
        : undefined;
    const result = await context.task.run(
      {
        id: "hashnode-publish",
        version: this.version,
        input: { preparedChecksum: prepared.checksum, idempotencyKey: context.idempotencyKey },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.publishArticle(
            {
              title: prepared.title,
              subtitle: prepared.digest,
              contentMarkdown: prepared.body.content,
              coverImageUrl,
            },
            { signal, traceId: context.task.jobId },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: result.id,
      ...(result.url ? { url: result.url } : {}),
      publishedAt: context.now().toISOString(),
      message: result.stage === "draft" ? "已创建 Hashnode 草稿" : "已发布到 Hashnode",
      metadata: { stage: result.stage },
    };
  }
}

export function createGlobalChannelRegistrations(options: {
  resolveBlueskyClient(connectionId: string): Promise<BlueskyPublishClient>;
  resolveMastodonClient(connectionId: string): Promise<MastodonPublishClient>;
  resolveDevtoClient(connectionId: string): Promise<DevtoPublishClient>;
  resolveHashnodeClient(connectionId: string): Promise<HashnodePublishClient>;
  assetLoader: PublicationAssetLoader;
}): ChannelRegistration[] {
  return [
    {
      definition: DEVTO_CHANNEL_DEFINITION,
      profiles: [DEVTO_ARTICLE_PROFILE],
      adapters: [new DevtoChannelAdapter({ resolveClient: options.resolveDevtoClient })],
    },
    {
      definition: HASHNODE_CHANNEL_DEFINITION,
      profiles: [HASHNODE_ARTICLE_PROFILE],
      adapters: [new HashnodeChannelAdapter({ resolveClient: options.resolveHashnodeClient })],
    },
    {
      definition: BLUESKY_CHANNEL_DEFINITION,
      profiles: [BLUESKY_POST_PROFILE],
      adapters: [
        new BlueskyChannelAdapter({
          resolveClient: options.resolveBlueskyClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
    {
      definition: MASTODON_CHANNEL_DEFINITION,
      profiles: [MASTODON_POST_PROFILE],
      adapters: [
        new MastodonChannelAdapter({
          resolveClient: options.resolveMastodonClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
  ];
}
