import type { PublishReceipt } from "./publishing.ts";

export const ExtensionPlatformId = {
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
export type ExtensionPlatformId = (typeof ExtensionPlatformId)[keyof typeof ExtensionPlatformId];

export const EXTENSION_PLATFORM_IDS: readonly ExtensionPlatformId[] = [
  ExtensionPlatformId.Zhihu,
  ExtensionPlatformId.Juejin,
  ExtensionPlatformId.Xiaohongshu,
  ExtensionPlatformId.Toutiao,
  ExtensionPlatformId.Csdn,
  ExtensionPlatformId.Bilibili,
  ExtensionPlatformId.WeixinWeb,
  ExtensionPlatformId.Weibo,
  ExtensionPlatformId.Douyin,
  ExtensionPlatformId.Baijiahao,
  ExtensionPlatformId.Sohu,
  ExtensionPlatformId.Jianshu,
  ExtensionPlatformId.Cnblogs,
  ExtensionPlatformId.Segmentfault,
  ExtensionPlatformId.Oschina,
  ExtensionPlatformId.Douban,
  ExtensionPlatformId.Xueqiu,
  ExtensionPlatformId.WeixinChannels,
  ExtensionPlatformId.Medium,
  ExtensionPlatformId.Substack,
] as const;

export const ExtensionDeliveryStatus = {
  Pending: "pending",
  Claimed: "claimed",
  Succeeded: "succeeded",
  Failed: "failed",
  Cancelled: "cancelled",
} as const;
export type ExtensionDeliveryStatus =
  (typeof ExtensionDeliveryStatus)[keyof typeof ExtensionDeliveryStatus];

export interface ExtensionPlatformSession {
  platform: ExtensionPlatformId;
  loggedIn: boolean;
  /** Stable platform-side user ID used for strict anti-mismatch identity verification. */
  platformUserId?: string;
  username?: string;
  avatarUrl?: string;
  profileUrl?: string;
  checkedAt: string;
  error?: string;
}

/** Public metadata for one isolated account slot stored inside the local encrypted Session Vault. */
export interface ExtensionAccountSlot {
  slotId: string;
  platform: ExtensionPlatformId;
  label?: string;
  platformUserId: string;
  username: string;
  avatarUrl?: string;
  profileUrl?: string;
  status: "active" | "expired" | "unknown";
  lastVerifiedAt: string;
  createdAt: string;
}

export interface ExtensionNodeStatus {
  connectionId: string;
  nodeName: string;
  extensionVersion?: string;
  online: boolean;
  lastSeenAt?: string;
  platforms: ExtensionPlatformSession[];
  accounts?: ExtensionAccountSlot[];
}

export interface ExtensionDeliveryAsset {
  id: string;
  role?: "cover" | "content";
  mimeType: string;
  filename: string;
  checksum: string;
  alt?: string;
  sourceUrl?: string;
}

export interface ExtensionTargetAccount {
  slotId?: string;
  platformUserId?: string;
  username?: string;
}

export interface ExtensionDeliveryPayload {
  title: string;
  digest: string;
  format: "html" | "markdown" | "text";
  content: string;
  html?: string;
  markdown?: string;
  tags?: string[];
  draftOnly: boolean;
  targetAccount?: ExtensionTargetAccount;
  assets: ExtensionDeliveryAsset[];
}

export interface ExtensionDeliveryRecord {
  id: string;
  jobId: string;
  packageId: string;
  destinationId: string;
  accountId: string;
  accountName?: string;
  executorConnectionId: string;
  channel: string;
  publicationType: string;
  idempotencyKey: string;
  status: ExtensionDeliveryStatus;
  leaseUntil?: string;
  payload: ExtensionDeliveryPayload;
  receipt?: PublishReceipt;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExtensionPingResponse {
  ok: true;
  connectionId: string;
  nodeName: string;
  serverVersion: string;
  pendingCount: number;
  draftOnlyDefault: boolean;
  autoDispatchDefault: boolean;
}

export interface ExtensionHeartbeatPayload {
  extensionVersion: string;
  platforms: ExtensionPlatformSession[];
  accounts?: ExtensionAccountSlot[];
}

export interface ExtensionReceiptPayload {
  status: "succeeded" | "failed";
  externalId?: string;
  url?: string;
  message?: string;
  stage?: "draft" | "published";
  errorCode?: string;
}

export const ExtensionCaptureStatus = {
  Pending: "pending",
  Claimed: "claimed",
  Succeeded: "succeeded",
  Failed: "failed",
  Expired: "expired",
} as const;
export type ExtensionCaptureStatus =
  (typeof ExtensionCaptureStatus)[keyof typeof ExtensionCaptureStatus];

export interface ExtensionCaptureResult {
  title: string;
  content: string;
  url: string;
  author?: string;
  publishedAt?: string;
  excerpt?: string;
  siteName?: string;
}

export interface ExtensionCaptureRecord {
  id: string;
  executorConnectionId: string;
  jobId?: string;
  url: string;
  status: ExtensionCaptureStatus;
  result?: ExtensionCaptureResult;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ExtensionCaptureResultPayload {
  status: "succeeded" | "failed";
  result?: ExtensionCaptureResult;
  error?: string;
}

export interface ExtensionClipPayload {
  url: string;
  title: string;
  content: string;
  author?: string;
  publishedAt?: string;
  siteName?: string;
  /** Target destination: clip as signal into a webhook Source or as document into a KnowledgeBase. */
  target?: "knowledge-base" | "source";
  knowledgeBaseId?: string;
  sourceId?: string;
  tags?: string[];
}

export interface ExtensionClipResponse {
  ok: true;
  target: "knowledge-base" | "source";
  knowledgeBaseId?: string;
  knowledgeBaseName?: string;
  documentId?: string;
  sourceId?: string;
  sourceName?: string;
  signalId?: string;
}

export interface ExtensionClipSourceOption {
  id: string;
  name: string;
  tags: string[];
}

export interface ExtensionPairTicketResponse {
  ticket: string;
  expiresAt: string;
  connectionId: string;
  nodeName: string;
  createdConnection: boolean;
}

export interface ExtensionPairExchangeResponse {
  ok: true;
  connectionId: string;
  nodeName: string;
  pairingToken: string;
  serverVersion: string;
}

export interface ExtensionAutoBindSlotInput {
  slotId: string;
  platform: ExtensionPlatformId;
  label?: string;
  platformUserId: string;
  username: string;
}

export interface ExtensionAutoBindResponse {
  ok: true;
  created: Array<{
    id: string;
    name: string;
    channel: ExtensionPlatformId;
    slotId: string;
  }>;
  skipped: number;
}
