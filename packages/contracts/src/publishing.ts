import type { ContentAsset } from "./article.ts";
import type { JsonValue } from "./json.ts";

type ValueOf<T> = T[keyof T];

export const ChannelId = {
  WeixinOfficialAccount: "weixin-official-account",
  Webhook: "webhook",
  GitHubMarkdown: "github-markdown",
  Ghost: "ghost",
  WordPress: "wordpress",
  TelegramChannel: "telegram-channel",
  Discord: "discord",
  Yuque: "yuque",
  Notion: "notion",
  Postiz: "postiz",
  Bluesky: "bluesky",
  Mastodon: "mastodon",
  Devto: "devto",
  Hashnode: "hashnode",
  Zhihu: "zhihu",
  Juejin: "juejin",
  Xiaohongshu: "xiaohongshu",
  Toutiao: "toutiao",
  Csdn: "csdn",
  Bilibili: "bilibili",
  WeixinWeb: "weixin-web",
  Weibo: "weibo",
  Douyin: "douyin",
  Baijiahao: "baijiahao",
  Sohu: "sohu",
  Jianshu: "jianshu",
  Cnblogs: "cnblogs",
  Segmentfault: "segmentfault",
  Oschina: "oschina",
  Douban: "douban",
  Xueqiu: "xueqiu",
  WeixinChannels: "weixin-channels",
  Medium: "medium",
  Substack: "substack",
} as const;
export type ChannelId = ValueOf<typeof ChannelId>;

export const ChannelGroup = {
  Blog: "blog",
  Community: "community",
  Broadcast: "broadcast",
  Knowledge: "knowledge",
  Gateway: "gateway",
} as const;
export type ChannelGroup = ValueOf<typeof ChannelGroup>;

export const ChannelTransport = {
  Api: "api",
  Extension: "extension",
} as const;
export type ChannelTransport = ValueOf<typeof ChannelTransport>;

export const ChannelSupportTier = {
  Stable: "stable",
  Experimental: "experimental",
} as const;
export type ChannelSupportTier = ValueOf<typeof ChannelSupportTier>;

export const PublicationTargetStatus = {
  Succeeded: "succeeded",
  Failed: "failed",
  Unknown: "unknown",
  PendingExecutor: "pending_executor",
  Executing: "executing",
} as const;
export type PublicationTargetStatus = ValueOf<typeof PublicationTargetStatus>;

export const PublicationBatchStatus = {
  Succeeded: "succeeded",
  Partial: "partial",
  Failed: "failed",
  NeedsAttention: "needs_attention",
  Pending: "pending",
} as const;
export type PublicationBatchStatus = ValueOf<typeof PublicationBatchStatus>;

export const ChannelVariantSchemaVersion = "channel-variant.v1" as const;

export type ContentModality = "article" | "image" | "video" | "audio";

export const PublicationLayoutMode = {
  Inherit: "inherit",
  Adaptive: "adaptive",
  Template: "template",
} as const;
export type PublicationLayoutMode = ValueOf<typeof PublicationLayoutMode>;

/** User-visible layout selection. Omit templateVersionId to track the template's activeVersionId. */
export interface PublicationLayoutSelection {
  mode: PublicationLayoutMode;
  prompt?: string;
  templateId?: string;
  templateVersionId?: string;
}

export const WritingStyleMode = {
  Inherit: "inherit",
  None: "none",
  Style: "style",
} as const;
export type WritingStyleMode = ValueOf<typeof WritingStyleMode>;

/** User-visible writing style selection for platform-specific text adaptation. */
export interface WritingStyleSelection {
  mode: WritingStyleMode;
  styleId?: string;
}

/** Snapshot of style-adapted copy frozen alongside a prepared publication. */
export interface AdaptedPublicationContent {
  styleId: string;
  styleName: string;
  title: string;
  digest: string;
  bodyMarkdown: string;
}

export interface PublicationLayoutCapability {
  templateKind: string;
  modes: PublicationLayoutMode[];
  compilerVersion: string;
  authoringCapabilities: Array<"prompt" | "history-url" | "history-html" | "external-agent">;
  chatbotProfileId?: string;
}

/** A safe capability slot that a channel publication session may use. */
export interface PublisherToolRequirement {
  id: string;
  name: string;
  description: string;
  capability: string;
  required?: boolean;
}

export interface PublicationTypeProfileDefinition {
  channel: string;
  type: string;
  version: string;
  name: string;
  description: string;
  supportedModalities: ContentModality[];
  requiredArtifacts: string[];
  optionalArtifacts: string[];
  /** Connector capabilities that can be referenced by an account's publisher configuration. */
  publisherTools?: PublisherToolRequirement[];
  /** Safe catalog only. Internal prompts and complete schemas are never serialized here. */
  layout?: PublicationLayoutCapability;
}

/** Validated output of one target-specific channel adaptation ReAct session. */
export interface ChannelVariant {
  schemaVersion: typeof ChannelVariantSchemaVersion;
  id: string;
  checksum: string;
  packageId: string;
  packageChecksum: string;
  destinationId: string;
  channel: string;
  publicationType: string;
  profileVersion: string;
  payload: JsonValue;
  assetIds: string[];
  createdAt: string;
}

export type PublicationMetadataValue = JsonValue;

export interface PreparedPublicationBody {
  format: string;
  content: string;
}

export interface PreparedPublicationInput {
  title: string;
  digest: string;
  body: PreparedPublicationBody;
  assets: ContentAsset[];
  metadata?: Record<string, PublicationMetadataValue>;
  variant?: ChannelVariant;
  adaptation?: AdaptedPublicationContent;
}

export interface PreparedPublication extends PreparedPublicationInput {
  id: string;
  checksum: string;
  /** Semantic fingerprint of preparation inputs (package, style, template, destination, account, adapter). */
  preparationKey?: string;
  packageId: string;
  packageChecksum: string;
  destinationId: string;
  accountId: string;
  accountRevision: number;
  adapterId: string;
  adapterVersion: string;
  createdAt: string;
}

export interface PublishReceipt {
  status: PublicationTargetStatus;
  externalId?: string;
  url?: string;
  message?: string;
  publishedAt: string;
  metadata?: Record<string, PublicationMetadataValue>;
}

export interface DestinationPublicationResult {
  destinationId: string;
  accountId: string;
  status: PublishReceipt["status"];
  prepared?: PreparedPublication;
  receipt?: PublishReceipt;
  error?: string;
}

export interface PublicationBatchResult {
  requestId: string;
  packageId: string;
  status: PublicationBatchStatus;
  destinations: DestinationPublicationResult[];
}

/** Safe, on-demand view of a prepared channel payload for the Dashboard. */
export interface ChannelPublicationPreview {
  destinationId: string;
  channel: string;
  publicationType: string;
  title: string;
  digest: string;
  body: PreparedPublicationBody;
  adaptation?: AdaptedPublicationContent;
  cover?: {
    assetId: string;
    source: string;
    mimeType?: string;
    alt?: string;
    width?: number;
    height?: number;
  };
}
