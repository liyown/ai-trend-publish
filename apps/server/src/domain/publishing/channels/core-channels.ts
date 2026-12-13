import type { ContentPackage } from "#article";
import type {
  GhostPublishClient,
  GitHubMarkdownClient,
  WebhookPublishClient,
  WordPressPublishClient,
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
  buildYamlFrontmatter,
  callExternalEffect,
  createSimpleProfile,
  extensionForMimeType,
  loadVerifiedAsset,
  pickCoverAsset,
  renderPackageHtml,
  renderPackageMarkdown,
  replaceHtmlAssetUris,
  slugifyTitle,
} from "./standard-channel.ts";

// ── 1. Webhook Channel ───────────────────────────────────────────────────────

export const WEBHOOK_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Webhook,
  name: "通用 Webhook",
  description: "向自建站点、n8n、Make 或自定义 HTTP 端点推送标准化内容包。",
  group: ChannelGroup.Gateway,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Webhook],
  defaultPublicationType: "article",
};

export const WEBHOOK_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Webhook,
    type: "article",
    version: "1",
    name: "Webhook 图文推送",
    description: "将标题、摘要、Markdown、HTML 与资产清单以标准 JSON 推送至目标 Webhook。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["markdown"],
    optionalArtifacts: ["html", "assets"],
  },
  "生成标准化的 Webhook 推送载荷。",
);

export class WebhookChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Webhook;
  readonly version = "1";
  readonly channel = ChannelId.Webhook;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<WebhookPublishClient>;
    },
  ) {}

  async prepare(
    contentPackage: ContentPackage,
    _destination: PublicationDestination,
    _account: ChannelAccount,
  ): Promise<PreparedPublicationInput> {
    const markdown = renderPackageMarkdown(contentPackage);
    const rendered = renderPackageHtml(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "markdown", content: markdown },
      assets: structuredClone(contentPackage.assets),
      metadata: {
        html: rendered.html,
        contentAssetIds: rendered.contentAssetIds,
      },
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const html = typeof prepared.metadata?.html === "string" ? prepared.metadata.html : undefined;
    const payload: JsonObject = {
      packageId: prepared.packageId,
      destinationId: prepared.destinationId,
      title: prepared.title,
      digest: prepared.digest,
      markdown: prepared.body.content,
      ...(html ? { html } : {}),
      assets: prepared.assets.map((asset) => ({
        id: asset.id,
        mediaType: asset.mediaType,
        ...(asset.mimeType ? { mimeType: asset.mimeType } : {}),
        source: asset.source.uri,
        checksum: asset.checksum,
        ...(asset.alt ? { alt: asset.alt } : {}),
      })),
    };
    const result = await context.task.run(
      {
        id: "webhook-publish",
        version: this.version,
        input: { preparedChecksum: prepared.checksum, idempotencyKey: context.idempotencyKey },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.publish(
            { payload },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: result.externalId ?? context.idempotencyKey.slice(0, 24),
      ...(result.url ? { url: result.url } : {}),
      publishedAt: context.now().toISOString(),
      message: "已推送至目标 Webhook",
    };
  }
}

// ── 2. GitHub Markdown Channel ───────────────────────────────────────────────

export const GITHUB_MARKDOWN_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.GitHubMarkdown,
  name: "GitHub Markdown",
  description:
    "向 GitHub 仓库提交带 Frontmatter 的 Markdown 与静态图片（适配 Astro / Hugo / VitePress）。",
  group: ChannelGroup.Blog,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.GitHubMarkdown],
  defaultPublicationType: "article",
};

export const GITHUB_MARKDOWN_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.GitHubMarkdown,
    type: "article",
    version: "1",
    name: "GitHub Markdown 文章",
    description: "生成带 YAML Frontmatter 的 Markdown 文件并提交至仓库或开启 Pull Request。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["markdown"],
    optionalArtifacts: ["assets"],
  },
  "生成适用于静态博客仓库的 Markdown 与 Frontmatter。",
);

export class GitHubMarkdownChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.GitHubMarkdown;
  readonly version = "1";
  readonly channel = ChannelId.GitHubMarkdown;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<GitHubMarkdownClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(
    contentPackage: ContentPackage,
    _destination: PublicationDestination,
    _account: ChannelAccount,
    context: Parameters<ChannelAdapter["prepare"]>[3],
  ): Promise<PreparedPublicationInput> {
    const slug = slugifyTitle(contentPackage.document.title, contentPackage.checksum);
    const markdown = renderPackageMarkdown(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "markdown", content: markdown },
      assets: structuredClone(contentPackage.assets),
      metadata: {
        slug,
        preparedDate: context.now().toISOString(),
        ...(cover ? { coverAssetId: cover.id } : {}),
      },
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const settings = client.settings;
    const slug =
      typeof prepared.metadata?.slug === "string"
        ? prepared.metadata.slug
        : slugifyTitle(prepared.title, prepared.checksum);
    const preparedDate =
      typeof prepared.metadata?.preparedDate === "string"
        ? prepared.metadata.preparedDate
        : context.now().toISOString();
    const datePrefix = preparedDate.slice(0, 10);
    const targetBranch =
      settings.commitMode === "pull-request"
        ? `trendpublish/${datePrefix}-${slug.slice(0, 32)}`
        : settings.branch;

    if (settings.commitMode === "pull-request") {
      await context.task.run(
        {
          id: `github-branch:${targetBranch}`,
          version: this.version,
          input: { targetBranch, base: settings.branch },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(() =>
            client.ensureBranch(targetBranch, settings.branch, {
              signal,
              traceId: context.task.jobId,
            }),
          ),
      );
    }

    const assetPublicUrls = new Map<string, string>();
    const imageAssets = prepared.assets.filter((asset) => asset.mediaType === "image");
    const assetDir = trimSlashes(settings.assetDir);
    const publicPrefix = settings.assetPublicPrefix.replace(/\/+$/, "");

    if (assetDir) {
      const uploadedByChecksum = new Map<string, string>();
      for (const asset of imageAssets) {
        const cached = uploadedByChecksum.get(asset.checksum);
        if (cached) {
          assetPublicUrls.set(asset.id, cached);
          continue;
        }
        const uploadedPublicPath = await context.task.run(
          {
            id: `github-asset:${asset.checksum}`,
            version: this.version,
            input: { checksum: asset.checksum, targetBranch },
            effect: TaskEffect.Unsafe,
          },
          async (signal) =>
            callExternalEffect(async () => {
              const loaded = await loadVerifiedAsset(
                this.options.assetLoader,
                asset,
                signal,
                10 * 1024 * 1024,
              );
              const ext = extensionForMimeType(loaded.mimeType);
              const filename = `${slug}-${asset.checksum.slice(0, 8)}.${ext}`;
              const repoPath = `${assetDir}/${filename}`;
              await client.upsertFile(
                {
                  path: repoPath,
                  contentBase64: Buffer.from(loaded.bytes).toString("base64"),
                  message: `docs(assets): add ${filename}`,
                  branch: targetBranch,
                },
                { signal, traceId: context.task.jobId },
              );
              return publicPrefix ? `${publicPrefix}/${filename}` : filename;
            }),
        );
        uploadedByChecksum.set(asset.checksum, uploadedPublicPath);
        assetPublicUrls.set(asset.id, uploadedPublicPath);
      }
    }

    let markdownBody = prepared.body.content;
    for (const [assetId, publicUrl] of assetPublicUrls) {
      markdownBody = markdownBody.split(`asset://${encodeURIComponent(assetId)}`).join(publicUrl);
    }
    const coverAssetId =
      typeof prepared.metadata?.coverAssetId === "string"
        ? prepared.metadata.coverAssetId
        : undefined;
    const coverUrl = coverAssetId ? assetPublicUrls.get(coverAssetId) : undefined;
    const frontmatter = buildYamlFrontmatter(settings.frontmatterPreset, {
      title: prepared.title,
      digest: prepared.digest,
      publishedAt: preparedDate,
      coverUrl,
      slug,
    });
    const fullMarkdown = `${frontmatter}\n\n${markdownBody.trim()}\n`;
    const filePath = `${trimSlashes(settings.contentDir)}/${datePrefix}-${slug}.md`;

    const commit = await context.task.run(
      {
        id: "github-commit-markdown",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          filePath,
          targetBranch,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.upsertFile(
            {
              path: filePath,
              contentBase64: Buffer.from(fullMarkdown, "utf8").toString("base64"),
              message: `content: publish ${prepared.title}`,
              branch: targetBranch,
            },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );

    if (settings.commitMode === "pull-request") {
      const pr = await context.task.run(
        {
          id: "github-create-pr",
          version: this.version,
          input: { targetBranch, base: settings.branch, preparedChecksum: prepared.checksum },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(() =>
            client.createPullRequest(
              {
                title: `content: ${prepared.title}`,
                head: targetBranch,
                base: settings.branch,
                body: `由 TrendPublish 自动生成。\n\n- 文件：\`${filePath}\`\n- 摘要：${prepared.digest}`,
              },
              { signal, traceId: context.task.jobId },
            ),
          ),
      );
      return {
        status: PublicationTargetStatus.Succeeded,
        externalId: `pr-${pr.number}`,
        url: pr.htmlUrl,
        publishedAt: context.now().toISOString(),
        message: `已创建 Pull Request #${pr.number}`,
        metadata: { stage: "pull-request", path: filePath, branch: targetBranch },
      };
    }

    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: commit.commitSha ?? filePath,
      ...(commit.htmlUrl ? { url: commit.htmlUrl } : {}),
      publishedAt: context.now().toISOString(),
      message: `已提交 Markdown 到 ${settings.owner}/${settings.repo}@${targetBranch}`,
      metadata: { stage: "committed", path: filePath, branch: targetBranch },
    };
  }
}

// ── 3. Ghost Channel ─────────────────────────────────────────────────────────

export const GHOST_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.Ghost,
  name: "Ghost",
  description: "通过 Ghost Admin API 创建独立博客文章与 Newsletter。",
  group: ChannelGroup.Blog,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.Ghost],
  defaultPublicationType: "article",
};

export const GHOST_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.Ghost,
    type: "article",
    version: "1",
    name: "Ghost 博客文章",
    description: "自动上传封面与正文图片并发布到 Ghost 草稿箱或正式站点。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["html"],
    optionalArtifacts: ["cover", "content-images"],
  },
  "生成适用于 Ghost Admin API 的 HTML 博客文章。",
);

export class GhostChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.Ghost;
  readonly version = "1";
  readonly channel = ChannelId.Ghost;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<GhostPublishClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const rendered = renderPackageHtml(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "html", content: rendered.html },
      assets: structuredClone(contentPackage.assets),
      metadata: {
        contentAssetIds: rendered.contentAssetIds,
        ...(cover ? { coverAssetId: cover.id } : {}),
      },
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
    const contentAssetIds = Array.isArray(prepared.metadata?.contentAssetIds)
      ? prepared.metadata.contentAssetIds.filter((item): item is string => typeof item === "string")
      : [];
    const uploadedUrls = new Map<string, string>();
    const uploadedByChecksum = new Map<string, string>();
    const assetsToUpload = prepared.assets.filter(
      (asset) => asset.id === coverAssetId || contentAssetIds.includes(asset.id),
    );
    for (const asset of assetsToUpload) {
      const cached = uploadedByChecksum.get(asset.checksum);
      if (cached) {
        uploadedUrls.set(asset.id, cached);
        continue;
      }
      const uploadedUrl = await context.task.run(
        {
          id: `ghost-upload:${asset.checksum}`,
          version: this.version,
          input: { checksum: asset.checksum },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(async () =>
            client.uploadImage(await loadVerifiedAsset(this.options.assetLoader, asset, signal), {
              signal,
              traceId: context.task.jobId,
            }),
          ),
      );
      uploadedByChecksum.set(asset.checksum, uploadedUrl);
      uploadedUrls.set(asset.id, uploadedUrl);
    }

    const html = replaceHtmlAssetUris(prepared.body.content, uploadedUrls);
    const featureImageUrl = coverAssetId ? uploadedUrls.get(coverAssetId) : undefined;
    const post = await context.task.run(
      {
        id: "ghost-create-post",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          featureImageUrl,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.createPost(
            {
              title: prepared.title,
              html,
              excerpt: prepared.digest,
              featureImageUrl,
            },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: post.id,
      ...(post.url ? { url: post.url } : {}),
      publishedAt: context.now().toISOString(),
      message:
        post.status === "draft" ? "已创建 Ghost 草稿，请在后台核对发布" : "已发布到 Ghost 站点",
      metadata: { stage: post.status },
    };
  }
}

// ── 4. WordPress Channel ─────────────────────────────────────────────────────

export const WORDPRESS_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.WordPress,
  name: "WordPress",
  description: "通过 WordPress REST API 上传媒体并发布博客文章。",
  group: ChannelGroup.Blog,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.WordPress],
  defaultPublicationType: "article",
};

export const WORDPRESS_ARTICLE_PROFILE = createSimpleProfile(
  {
    channel: ChannelId.WordPress,
    type: "article",
    version: "1",
    name: "WordPress 博客文章",
    description: "自动上传特色图片与正文媒体并创建 WordPress 草稿或正式文章。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["html"],
    optionalArtifacts: ["cover", "content-images"],
  },
  "生成适用于 WordPress REST API 的 HTML 文章。",
);

export class WordPressChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.WordPress;
  readonly version = "1";
  readonly channel = ChannelId.WordPress;
  readonly publicationType = "article";

  constructor(
    private readonly options: {
      resolveClient(connectionId: string): Promise<WordPressPublishClient>;
      assetLoader: PublicationAssetLoader;
    },
  ) {}

  async prepare(contentPackage: ContentPackage): Promise<PreparedPublicationInput> {
    const rendered = renderPackageHtml(contentPackage);
    const cover = pickCoverAsset(contentPackage);
    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "html", content: rendered.html },
      assets: structuredClone(contentPackage.assets),
      metadata: {
        contentAssetIds: rendered.contentAssetIds,
        ...(cover ? { coverAssetId: cover.id } : {}),
      },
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
    const contentAssetIds = Array.isArray(prepared.metadata?.contentAssetIds)
      ? prepared.metadata.contentAssetIds.filter((item): item is string => typeof item === "string")
      : [];
    const uploadedUrls = new Map<string, string>();
    const uploadedByChecksum = new Map<string, { id: number; sourceUrl: string }>();
    let featuredMediaId: number | undefined;
    const assetsToUpload = prepared.assets.filter(
      (asset) => asset.id === coverAssetId || contentAssetIds.includes(asset.id),
    );
    for (const asset of assetsToUpload) {
      const cached = uploadedByChecksum.get(asset.checksum);
      if (cached) {
        uploadedUrls.set(asset.id, cached.sourceUrl);
        if (asset.id === coverAssetId) featuredMediaId = cached.id;
        continue;
      }
      const uploaded = await context.task.run(
        {
          id: `wordpress-upload:${asset.checksum}`,
          version: this.version,
          input: { checksum: asset.checksum },
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(async () =>
            client.uploadMedia(await loadVerifiedAsset(this.options.assetLoader, asset, signal), {
              signal,
              traceId: context.task.jobId,
            }),
          ),
      );
      uploadedByChecksum.set(asset.checksum, uploaded);
      uploadedUrls.set(asset.id, uploaded.sourceUrl);
      if (asset.id === coverAssetId) featuredMediaId = uploaded.id;
    }

    const contentHtml = replaceHtmlAssetUris(prepared.body.content, uploadedUrls);
    const post = await context.task.run(
      {
        id: "wordpress-create-post",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          featuredMediaId,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(() =>
          client.createPost(
            {
              title: prepared.title,
              contentHtml,
              excerpt: prepared.digest,
              featuredMediaId,
            },
            { signal, traceId: context.task.jobId, idempotencyKey: context.idempotencyKey },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: post.id,
      ...(post.url ? { url: post.url } : {}),
      publishedAt: context.now().toISOString(),
      message:
        post.status === "draft"
          ? "已创建 WordPress 草稿，请在后台完成发布"
          : "已发布到 WordPress 站点",
      metadata: { stage: post.status },
    };
  }
}

export function createCoreChannelRegistrations(options: {
  resolveWebhookClient(connectionId: string): Promise<WebhookPublishClient>;
  resolveGitHubClient(connectionId: string): Promise<GitHubMarkdownClient>;
  resolveGhostClient(connectionId: string): Promise<GhostPublishClient>;
  resolveWordPressClient(connectionId: string): Promise<WordPressPublishClient>;
  assetLoader: PublicationAssetLoader;
}): ChannelRegistration[] {
  return [
    {
      definition: GITHUB_MARKDOWN_CHANNEL_DEFINITION,
      profiles: [GITHUB_MARKDOWN_ARTICLE_PROFILE],
      adapters: [
        new GitHubMarkdownChannelAdapter({
          resolveClient: options.resolveGitHubClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
    {
      definition: GHOST_CHANNEL_DEFINITION,
      profiles: [GHOST_ARTICLE_PROFILE],
      adapters: [
        new GhostChannelAdapter({
          resolveClient: options.resolveGhostClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
    {
      definition: WORDPRESS_CHANNEL_DEFINITION,
      profiles: [WORDPRESS_ARTICLE_PROFILE],
      adapters: [
        new WordPressChannelAdapter({
          resolveClient: options.resolveWordPressClient,
          assetLoader: options.assetLoader,
        }),
      ],
    },
    {
      definition: WEBHOOK_CHANNEL_DEFINITION,
      profiles: [WEBHOOK_ARTICLE_PROFILE],
      adapters: [new WebhookChannelAdapter({ resolveClient: options.resolveWebhookClient })],
    },
  ];
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "");
}
