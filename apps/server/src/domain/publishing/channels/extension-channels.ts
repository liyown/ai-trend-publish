import type { ContentPackage } from "#article";
import type { ExtensionChannelClient } from "#connectors";
import {
  ChannelGroup,
  ChannelId,
  ChannelSupportTier,
  ChannelTransport,
  PublicationTargetStatus,
  type ChannelDefinition,
  type ExtensionDeliveryAsset,
  type ExtensionDeliveryPayload,
} from "@trendpublish/contracts";
import type { ChannelAdapter } from "../adapter.ts";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublishReceipt,
  PublicationDestination,
} from "../domain.ts";
import type { ChannelRegistration } from "../profile.ts";
import {
  createSimpleProfile,
  extensionForMimeType,
  pickCoverAsset,
  renderPackageHtml,
  renderPackageMarkdown,
  renderPackagePlainText,
} from "./standard-channel.ts";

export interface ExtensionDeliveryDispatcher {
  resolveExecutorConnectionId(account: ChannelAccount): Promise<string>;
  enqueue(input: {
    jobId: string;
    packageId: string;
    destinationId: string;
    accountId: string;
    accountName: string;
    executorConnectionId: string;
    channel: string;
    publicationType: string;
    idempotencyKey: string;
    payload: ExtensionDeliveryPayload;
    prepared: PreparedPublication;
    now: Date;
  }): Promise<{ id: string }>;
}

const BROWSER_EXTENSION_TOOL = {
  id: "browser-extension",
  name: "浏览器扩展节点（可选）",
  description:
    "指定配对的浏览器扩展节点（支持多 Chrome Profile 物理隔离）；不选时默认路由到已启用的首个扩展节点。",
  capability: "browser-extension",
  required: false,
};

interface ExtensionChannelSpec {
  id: ChannelId;
  name: string;
  description: string;
  tier: ChannelSupportTier;
  publicationType: "article" | "post";
  profileName: string;
  profileDescription: string;
  bodyMode: "html" | "markdown" | "short-note";
  maxTitleChars?: number;
  maxBodyChars?: number;
}

const EXTENSION_CHANNEL_SPECS: readonly ExtensionChannelSpec[] = [
  {
    id: ChannelId.Zhihu,
    name: "知乎",
    description: "通过官方浏览器扩展复用本机知乎登录态，自动同步至知乎专栏草稿箱。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "知乎专栏文章",
    profileDescription: "生成知乎适配 HTML 与配图清单，由本机浏览器扩展写入知乎专栏草稿箱。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Juejin,
    name: "稀土掘金",
    description: "通过官方浏览器扩展复用本机掘金登录态，原生同步 Markdown 至掘金草稿箱。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "掘金技术文章",
    profileDescription: "生成干净 Markdown 与配图清单，由本机浏览器扩展写入掘金草稿箱。",
    bodyMode: "markdown",
  },
  {
    id: ChannelId.Xiaohongshu,
    name: "小红书",
    description: "通过官方浏览器扩展自动适配短标题、图文笔记与标签，同步至创作服务平台草稿。",
    tier: ChannelSupportTier.Stable,
    publicationType: "post",
    profileName: "小红书图文笔记",
    profileDescription: "自动裁剪 20 字短标题、1000 字分段文案与话题标签，配合配图序列推入草稿。",
    bodyMode: "short-note",
    maxTitleChars: 20,
    maxBodyChars: 960,
  },
  {
    id: ChannelId.Toutiao,
    name: "今日头条",
    description: "通过官方浏览器扩展复用头条号登录态，同步图文至头条号草稿箱。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "头条号图文",
    profileDescription: "生成富文本 HTML 与配图清单，由本机浏览器扩展填充并保存为头条号草稿。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Csdn,
    name: "CSDN",
    description: "通过官方浏览器扩展复用 CSDN 登录态，同步 Markdown 至 CSDN 编辑器草稿。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "CSDN 技术博客",
    profileDescription: "生成标准 Markdown 与标签清单，由本机浏览器扩展写入 CSDN 草稿箱。",
    bodyMode: "markdown",
  },
  {
    id: ChannelId.Bilibili,
    name: "B站专栏",
    description: "通过官方浏览器扩展直连 B 站创作中心专栏接口，写入专栏草稿箱。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "B站专栏图文",
    profileDescription: "生成 B 站专栏适配 HTML 与配图清单，通过浏览器扩展直写草稿箱。",
    bodyMode: "html",
  },
  {
    id: ChannelId.WeixinWeb,
    name: "公众号网页版",
    description:
      "免开发者 AppSecret 与白名单：复用公众号后台网页登录态同步图文草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "公众号网页草稿",
    profileDescription: "生成通用富文本 HTML，经由本机浏览器扩展写入 mp.weixin.qq.com 草稿箱。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Weibo,
    name: "微博",
    description:
      "通过官方浏览器扩展复用微博登录态，同步长文或图文动态草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "post",
    profileName: "微博长文 / 动态",
    profileDescription: "适配微博长文与图文动态文案，由浏览器扩展自动填充并保存草稿。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Douyin,
    name: "抖音图文",
    description:
      "通过官方浏览器扩展向抖音创作者服务平台同步图文卡片与短文案草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "post",
    profileName: "抖音图文作品",
    profileDescription: "裁剪 30 字短标题、1000 字配文与多图序列，推入抖音创作者平台草稿。",
    bodyMode: "short-note",
    maxTitleChars: 30,
    maxBodyChars: 960,
  },
  {
    id: ChannelId.Baijiahao,
    name: "百家号",
    description:
      "通过官方浏览器扩展复用百家号登录态，自动填充图文至草稿箱（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "百家号图文",
    profileDescription: "生成富文本 HTML 与封面资产，由浏览器扩展自动写入百家号草稿箱。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Sohu,
    name: "搜狐号",
    description:
      "通过官方浏览器扩展复用搜狐号登录态，同步图文至搜狐号草稿箱（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "搜狐号图文",
    profileDescription: "生成富文本 HTML 与配图资产，由浏览器扩展自动填充并保存草稿。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Jianshu,
    name: "简书",
    description: "通过官方浏览器扩展复用简书登录态，原生写入 Markdown 草稿。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "简书 Markdown 文章",
    profileDescription: "生成干净 Markdown 文档，通过浏览器扩展直写简书文集草稿。",
    bodyMode: "markdown",
  },
  {
    id: ChannelId.Cnblogs,
    name: "博客园",
    description: "通过官方浏览器扩展复用博客园登录态，原生写入 Markdown 草稿。",
    tier: ChannelSupportTier.Stable,
    publicationType: "article",
    profileName: "博客园随笔草稿",
    profileDescription: "生成标准 Markdown 技术文章，通过浏览器扩展直写博客园后台草稿。",
    bodyMode: "markdown",
  },
  {
    id: ChannelId.Segmentfault,
    name: "思否",
    description:
      "通过官方浏览器扩展复用 SegmentFault 登录态，同步 Markdown 技术文章草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "思否技术文章",
    profileDescription: "生成标准 Markdown 文档，由浏览器扩展自动写入思否编辑器草稿。",
    bodyMode: "markdown",
  },
  {
    id: ChannelId.Oschina,
    name: "开源中国",
    description:
      "通过官方浏览器扩展复用 OSChina 登录态，同步 Markdown 技术博客草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "开源中国博客",
    profileDescription: "生成标准 Markdown 文档，由浏览器扩展自动填充至开源中国编辑器草稿。",
    bodyMode: "markdown",
  },
  {
    id: ChannelId.Douban,
    name: "豆瓣",
    description:
      "通过官方浏览器扩展复用豆瓣登录态，将长文同步至豆瓣日记草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "豆瓣日记",
    profileDescription: "生成清晰长文内容，由浏览器扩展自动填充至豆瓣日记编辑器并保存草稿。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Xueqiu,
    name: "雪球",
    description:
      "通过官方浏览器扩展复用雪球登录态，将深度研报同步至雪球专栏草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "雪球专栏文章",
    profileDescription: "生成富文本长文，由浏览器扩展自动填充至雪球专栏编辑器并保存草稿。",
    bodyMode: "html",
  },
  {
    id: ChannelId.WeixinChannels,
    name: "视频号图文",
    description:
      "通过官方浏览器扩展向视频号助手图文页同步短文案与多图草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "post",
    profileName: "微信视频号图文",
    profileDescription: "自动裁剪短标题与 1000 字图文配文，通过浏览器扩展上传配图并存草稿。",
    bodyMode: "short-note",
    maxTitleChars: 24,
    maxBodyChars: 960,
  },
  {
    id: ChannelId.Medium,
    name: "Medium",
    description:
      "通过官方浏览器扩展复用 Medium 登录态，将英文/双语长文同步至 Story 草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "Medium Story",
    profileDescription: "生成语义 HTML 长文，由浏览器扩展自动注入 Medium 编辑器并自动存草稿。",
    bodyMode: "html",
  },
  {
    id: ChannelId.Substack,
    name: "Substack",
    description:
      "通过官方浏览器扩展复用 Substack 登录态，将 Newsletter 写入 Substack 草稿（实验性通用编辑器注入）。",
    tier: ChannelSupportTier.Experimental,
    publicationType: "article",
    profileName: "Substack Newsletter",
    profileDescription: "生成语义 HTML Newsletter，由浏览器扩展自动注入 Substack 编辑器草稿。",
    bodyMode: "html",
  },
];

export class ExtensionChannelAdapter implements ChannelAdapter {
  readonly id: string;
  readonly version = "1";
  readonly channel: string;
  readonly publicationType: string;

  constructor(
    private readonly spec: ExtensionChannelSpec,
    private readonly options: {
      resolveClient(connectionId: string): Promise<ExtensionChannelClient>;
      dispatcher: ExtensionDeliveryDispatcher;
    },
  ) {
    this.id = spec.id;
    this.channel = spec.id;
    this.publicationType = spec.publicationType;
  }

  async prepare(
    contentPackage: ContentPackage,
    _destination: PublicationDestination,
    _account: ChannelAccount,
  ): Promise<PreparedPublicationInput> {
    const cover = pickCoverAsset(contentPackage);
    const markdown = renderPackageMarkdown(contentPackage);
    const renderedHtml = renderPackageHtml(contentPackage);

    if (this.spec.bodyMode === "short-note") {
      const shortTitle = truncateTitle(
        contentPackage.document.title,
        this.spec.maxTitleChars ?? 20,
      );
      const plain = renderPackagePlainText(contentPackage);
      const noteBody = formatShortNoteBody(
        contentPackage.document.digest,
        plain,
        this.spec.maxBodyChars ?? 960,
      );
      return {
        title: shortTitle,
        digest: contentPackage.document.digest,
        body: { format: "text", content: noteBody },
        assets: structuredClone(contentPackage.assets),
        metadata: {
          originalTitle: contentPackage.document.title,
          markdown,
          html: renderedHtml.html,
          ...(cover ? { coverAssetId: cover.id } : {}),
        },
      };
    }

    if (this.spec.bodyMode === "markdown") {
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "markdown", content: markdown },
        assets: structuredClone(contentPackage.assets),
        metadata: {
          html: renderedHtml.html,
          contentAssetIds: renderedHtml.contentAssetIds,
          ...(cover ? { coverAssetId: cover.id } : {}),
        },
      };
    }

    return {
      title: contentPackage.document.title,
      digest: contentPackage.document.digest,
      body: { format: "html", content: renderedHtml.html },
      assets: structuredClone(contentPackage.assets),
      metadata: {
        markdown,
        contentAssetIds: renderedHtml.contentAssetIds,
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
    const executorConnectionId = await this.options.dispatcher.resolveExecutorConnectionId(account);
    const coverAssetId =
      typeof prepared.metadata?.coverAssetId === "string"
        ? prepared.metadata.coverAssetId
        : undefined;
    const assets: ExtensionDeliveryAsset[] = prepared.assets
      .filter((asset) => asset.mediaType === "image")
      .map((asset) => {
        const mimeType = asset.mimeType ?? "image/png";
        const ext = extensionForMimeType(mimeType);
        return {
          id: asset.id,
          role: asset.id === coverAssetId ? "cover" : "content",
          mimeType,
          filename: `${asset.id}.${ext}`,
          checksum: asset.checksum,
          ...(asset.alt ? { alt: asset.alt } : {}),
          ...(asset.source.uri.startsWith("http") ? { sourceUrl: asset.source.uri } : {}),
        };
      });

    const tags = client.settings.defaultTags
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);

    const slotId = client.settings.targetAccountSlotId.trim();
    const platformUserId = client.settings.targetPlatformUserId.trim();
    const username = client.settings.targetUsername.trim();
    const targetAccount =
      slotId || platformUserId || username
        ? {
            ...(slotId ? { slotId } : {}),
            ...(platformUserId ? { platformUserId } : {}),
            ...(username ? { username } : {}),
          }
        : undefined;

    const payload: ExtensionDeliveryPayload = {
      title: prepared.title,
      digest: prepared.digest,
      format:
        prepared.body.format === "html"
          ? "html"
          : prepared.body.format === "markdown"
            ? "markdown"
            : "text",
      content: prepared.body.content,
      ...(typeof prepared.metadata?.html === "string"
        ? { html: prepared.metadata.html }
        : prepared.body.format === "html"
          ? { html: prepared.body.content }
          : {}),
      ...(typeof prepared.metadata?.markdown === "string"
        ? { markdown: prepared.metadata.markdown }
        : prepared.body.format === "markdown"
          ? { markdown: prepared.body.content }
          : {}),
      ...(tags.length ? { tags } : {}),
      ...(targetAccount ? { targetAccount } : {}),
      draftOnly: client.settings.draftOnly !== false,
      assets,
    };

    const delivery = await this.options.dispatcher.enqueue({
      jobId: context.task.jobId,
      packageId: prepared.packageId,
      destinationId: prepared.destinationId,
      accountId: account.id,
      accountName: account.name,
      executorConnectionId,
      channel: this.channel,
      publicationType: this.publicationType,
      idempotencyKey: context.idempotencyKey,
      payload,
      prepared,
      now: context.now(),
    });

    return {
      status: PublicationTargetStatus.PendingExecutor,
      externalId: delivery.id,
      publishedAt: context.now().toISOString(),
      message: targetAccount?.username
        ? `已派发至扩展队列（${this.spec.name} · 账号 ${targetAccount.username}），等待同步到草稿箱`
        : `已派发至本机浏览器扩展队列（${this.spec.name}），等待扩展同步到草稿箱`,
      metadata: {
        stage: "queued",
        deliveryId: delivery.id,
        executorConnectionId,
        ...(slotId ? { targetAccountSlotId: slotId } : {}),
        ...(platformUserId ? { targetPlatformUserId: platformUserId } : {}),
      },
    };
  }
}

export function createExtensionChannelRegistrations(options: {
  resolveClient(connectionId: string): Promise<ExtensionChannelClient>;
  dispatcher: ExtensionDeliveryDispatcher;
}): ChannelRegistration[] {
  return EXTENSION_CHANNEL_SPECS.map((spec) => {
    const definition: ChannelDefinition = {
      id: spec.id,
      name: spec.name,
      description: spec.description,
      group: ChannelGroup.Community,
      transports: [ChannelTransport.Extension],
      tier: spec.tier,
      connectorIds: [spec.id],
      defaultPublicationType: spec.publicationType,
    };
    const profile = createSimpleProfile(
      {
        channel: spec.id,
        type: spec.publicationType,
        version: "1",
        name: spec.profileName,
        description: spec.profileDescription,
        supportedModalities: ["article", "image"],
        requiredArtifacts: [
          spec.bodyMode === "html" ? "html" : spec.bodyMode === "markdown" ? "markdown" : "text",
        ],
        optionalArtifacts: ["cover", "content-images"],
        publisherTools: [BROWSER_EXTENSION_TOOL],
      },
      `生成适用于${spec.name}扩展同步的内容载荷。`,
    );
    return {
      definition,
      profiles: [profile],
      adapters: [new ExtensionChannelAdapter(spec, options)],
    };
  });
}

function truncateTitle(title: string, maxChars: number): string {
  const clean = title.trim();
  if (clean.length <= maxChars) return clean;
  return clean.slice(0, maxChars);
}

function formatShortNoteBody(digest: string, plainText: string, maxChars: number): string {
  const paragraphs = plainText
    .split(/\n{2,}/)
    .map((line) => line.trim())
    .filter(Boolean);
  const combined = [digest.trim(), ...paragraphs]
    .filter((item, index, arr) => item && arr.indexOf(item) === index)
    .join("\n\n");
  if (combined.length <= maxChars) return combined;
  return `${combined.slice(0, maxChars - 3)}...`;
}
