import type { ContentPackage, ReviewRequest } from "./article.ts";
import type { PublicConnection, PublicConnectorDefinition } from "./connectors.ts";
import type { JobRecord, RunRecord } from "./execution.ts";
import type { JsonValue } from "./json.ts";
import type {
  ChannelGroup,
  ChannelSupportTier,
  ChannelTransport,
  PublicationBatchResult,
  PublicationLayoutSelection,
  PublicationTypeProfileDefinition,
  WritingStyleSelection,
} from "./publishing.ts";

type ValueOf<T> = T[keyof T];

export const WorkspaceKind = {
  Automation: "automation",
  Identity: "identity",
  KnowledgeBase: "knowledge-base",
  Source: "source",
  ContentPlan: "content-plan",
  ChannelAccount: "channel-account",
  ContentPackage: "content-package",
  ReviewRequest: "review-request",
  Publication: "publication",
  PublicationSchedule: "publication-schedule",
  ChannelTemplate: "channel-template",
  ChannelTemplateBuild: "channel-template-build",
  WritingStyle: "writing-style",
} as const;
export type WorkspaceKind = ValueOf<typeof WorkspaceKind>;

export type WorkspaceJson = JsonValue;

export interface WorkspaceEntity {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ContentIdentity extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  positioning: string;
  audience: string;
  tone: string;
  forbiddenTopics: string[];
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  content: string;
  fileName?: string;
  mediaType?: string;
}

export interface KnowledgeBase extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  documents: KnowledgeDocument[];
}

export const SourceTimeRange = {
  Day: "24h",
  ThreeDays: "72h",
  Week: "7d",
  Month: "30d",
  All: "all",
} as const;
export type SourceTimeRange = ValueOf<typeof SourceTimeRange>;

export const SourceKind = {
  Rss: "rss",
  SiteMonitor: "site-monitor",
  Feed: "feed",
  Search: "search",
  MediaChannel: "media-channel",
  Url: "url",
  CustomApi: "custom-api",
  Webhook: "webhook",
} as const;
export type SourceKind = ValueOf<typeof SourceKind>;

export const SourceFeedType = {
  Rss: "rss",
  Rsshub: "rsshub",
  GithubTrending: "github-trending",
  HfPapers: "hf-papers",
  HnTop: "hn-top",
  Reddit: "reddit",
  ProductHunt: "producthunt",
  CnHotlist: "cn-hotlist",
} as const;
export type SourceFeedType = ValueOf<typeof SourceFeedType>;

export type SourceFeedProvider = Exclude<SourceFeedType, "rss">;
export type GithubTrendingSince = "daily" | "weekly" | "monthly";
export type HnFeedCategory = "front_page" | "show_hn" | "ask_hn";
export type RedditFeedSort = "hot" | "top" | "new" | "rising";
export type CnHotlistPlatform = "v2ex" | "36kr" | "sspai" | "ithome" | "ifanr" | "huxiu";
export type MediaChannelPlatform = "youtube-channel" | "bilibili-up" | "podcast-rss";

export interface RssSourceConfig {
  url: string;
}

export interface SiteMonitorSourceConfig {
  url: string;
  /** Optional substring or regex pattern to keep only matching article URLs. */
  linkPattern?: string;
  /** Prefer paired browser extension capture when the target site requires login. */
  useExtension?: boolean;
}

export interface FeedSourceConfig {
  provider: SourceFeedProvider;
  githubLanguage?: string;
  githubSince?: GithubTrendingSince;
  hfDate?: string;
  hnCategory?: HnFeedCategory;
  redditSubreddit?: string;
  redditSort?: RedditFeedSort;
  cnPlatform?: CnHotlistPlatform;
  rsshubRoute?: string;
  rsshubConnectionId?: string;
}

export interface SearchSourceConfig {
  query: string;
  language?: string;
  includeDomains?: string[];
  excludeDomains?: string[];
  preferredConnectionId?: string;
}

export interface MediaChannelSourceConfig {
  platform: MediaChannelPlatform;
  /** YouTube channel ID / @handle / URL, Bilibili space mid / URL, or Podcast RSS URL. */
  target: string;
}

export interface UrlSourceConfig {
  url: string;
  useExtension?: boolean;
}

export interface CustomApiSourceConfig {
  url: string;
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: WorkspaceJson;
  /** Dot-separated path to the items array (e.g. "data.items"); omit if root is an array. */
  itemsPath?: string;
  titleField: string;
  urlField: string;
  summaryField?: string;
  publishedAtField?: string;
  scoreField?: string;
  authorField?: string;
}

export interface WebhookSourceConfig {
  /** Ingest token used to authenticate POST /api/sources/:id/ingest requests. */
  ingestToken?: string;
  description?: string;
}

export type SourceConfigByKind = {
  rss: RssSourceConfig;
  "site-monitor": SiteMonitorSourceConfig;
  feed: FeedSourceConfig;
  search: SearchSourceConfig;
  "media-channel": MediaChannelSourceConfig;
  url: UrlSourceConfig;
  "custom-api": CustomApiSourceConfig;
  webhook: WebhookSourceConfig;
};

export interface SourceFilters {
  includeKeywords?: string[];
  excludeKeywords?: string[];
  minScore?: number;
  timeRange?: SourceTimeRange;
  limit?: number;
}

export type SourceHealthStatus = "idle" | "ok" | "empty" | "error";

export interface SourceHealth {
  status: SourceHealthStatus;
  lastCheckedAt?: string;
  lastError?: string;
  lastItemCount?: number;
  consecutiveFailures: number;
  avgLatencyMs?: number;
}

export interface SourceBase extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  tags: string[];
  priorityWeight: number;
  filters?: SourceFilters;
  health?: SourceHealth;
}

export type Source =
  | (SourceBase & { kind: "rss"; config: RssSourceConfig })
  | (SourceBase & { kind: "site-monitor"; config: SiteMonitorSourceConfig })
  | (SourceBase & { kind: "feed"; config: FeedSourceConfig })
  | (SourceBase & { kind: "search"; config: SearchSourceConfig })
  | (SourceBase & { kind: "media-channel"; config: MediaChannelSourceConfig })
  | (SourceBase & { kind: "url"; config: UrlSourceConfig })
  | (SourceBase & { kind: "custom-api"; config: CustomApiSourceConfig })
  | (SourceBase & { kind: "webhook"; config: WebhookSourceConfig });

export type SourceSignalOrigin = "pull" | "webhook" | "clip" | "site-monitor";

export interface SourceSignal {
  id: string;
  sourceId: string;
  sourceName: string;
  url: string;
  canonicalUrl: string;
  urlHash: string;
  title: string;
  snippet?: string;
  content?: string;
  author?: string;
  publishedAt?: string;
  score?: number;
  mediaType?: "webpage" | "document" | "video" | "audio";
  origin: SourceSignalOrigin;
  fetchedAt: string;
  consumedAt?: string;
}

export interface SourceProbeResult {
  detectedKind: SourceKind;
  suggestedName: string;
  suggestedTags: string[];
  config: SourceConfigByKind[SourceKind];
  discoveredFeeds?: Array<{ title?: string; url: string }>;
  note?: string;
}

export interface SourcePreviewItem {
  title: string;
  url: string;
  snippet?: string;
  publishedAt?: string;
  author?: string;
  score?: number;
  sourceName?: string;
  filteredOutReason?: string;
  alreadyCovered?: boolean;
}

export interface SourcePreviewResult {
  ok: boolean;
  latencyMs: number;
  rawCount: number;
  keptCount: number;
  items: SourcePreviewItem[];
  error?: string;
}

export interface SourcePackDefinition {
  id: string;
  name: string;
  description: string;
  tags: string[];
  sources: SaveSourcePayload[];
}

export interface ConsumedSourceItem {
  id: string;
  scopeKind: "identity" | "plan";
  scopeId: string;
  canonicalUrl: string;
  title?: string;
  jobId: string;
  packageId: string;
  consumedAt: string;
}

export const EmptySignalPolicy = {
  Skip: "skip",
  Force: "force",
} as const;
export type EmptySignalPolicy = ValueOf<typeof EmptySignalPolicy>;

export const ContentStrategyId = {
  DailyBrief: "daily-brief",
  DeepAnalysis: "deep-analysis",
  PracticalGuide: "practical-guide",
} as const;
export type ContentStrategyId = ValueOf<typeof ContentStrategyId>;

export const DefaultContentStrategyId = ContentStrategyId.DailyBrief;

export interface ContentPlan extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  identityId: string;
  knowledgeBaseIds: string[];
  sourceIds: string[];
  sourceTags: string[];
  emptySignalPolicy?: EmptySignalPolicy;
  connections: Record<string, string>;
  agent?: {
    modelConnectionId: string;
    strategyId: ContentStrategyId;
    toolConnectionIds: string[];
    allowAdHocSearch?: boolean;
    budget?: { maxTurns?: number };
  };
  publishing: { destinations: PublicationDestinationSelection[] };
}

export type WritingStyleRegister = "formal" | "editorial" | "conversational" | "sharp";
export type WritingStyleRhythm = "short" | "balanced" | "long";
export type WritingStyleStructure =
  | "narrative"
  | "scannable-sections"
  | "bullet-cards"
  | "step-by-step";
export type WritingStyleEmojiDensity = "none" | "light" | "moderate";
export type WritingStyleLengthTarget = "short" | "medium" | "long";

export interface WritingStyleRules {
  register: WritingStyleRegister;
  sentenceRhythm: WritingStyleRhythm;
  structure: WritingStyleStructure;
  emojiDensity: WritingStyleEmojiDensity;
  lengthTarget: WritingStyleLengthTarget;
  titlePattern: string;
  guidance?: string;
}

/** A reference excerpt used as a few-shot voice anchor during controlled adaptation. */
export interface WritingStyleSample {
  title?: string;
  text: string;
}

export interface WritingStyle extends WorkspaceEntity {
  name: string;
  description?: string;
  enabled: boolean;
  /** Optional channel hint (e.g. weixin-official-account); omit for channel-agnostic styles. */
  channel?: string;
  /** True for system built-in presets; custom user styles omit this or set false. */
  builtIn?: boolean;
  rules: WritingStyleRules;
  /** Reference excerpts (e.g. the author's own past articles) injected as few-shot anchors. */
  samples?: WritingStyleSample[];
}

export interface ChannelAccount extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  channel: string;
  /** Internal managed connection. Dashboard account flows do not ask users to manage it. */
  connectionId: string;
  settings: Record<string, WorkspaceJson>;
  connectorId?: string;
  credentialState?: Record<string, boolean>;
  /** Generic connector references and default presentation policies per publication type. */
  publisher?: {
    toolConnectionIds: string[];
    layouts?: Record<string, PublicationLayoutSelection>;
    writingStyles?: Record<string, WritingStyleSelection>;
  };
}

export interface PublicationDestinationSelection {
  accountId: string;
  publicationType: string;
  layout?: PublicationLayoutSelection;
  writingStyle?: WritingStyleSelection;
  options?: Record<string, WorkspaceJson>;
}

export const ChannelTemplateSourceKind = {
  BuiltIn: "built-in",
  Prompt: "prompt",
  HistoryUrl: "history-url",
  HistoryHtml: "history-html",
  ExternalAgent: "external-agent",
  Chatbot: "chatbot",
} as const;
export type ChannelTemplateSourceKind = ValueOf<typeof ChannelTemplateSourceKind>;

export interface ChannelTemplateVersion {
  id: string;
  version: number;
  schemaVersion: string;
  checksum: string;
  compilerVersion: string;
  /** Complete immutable ChatBot artifact. Runtime never reads a standalone legacy DSL. */
  artifact?: WorkspaceJson;
  artifactSchemaVersion?: string;
  profileId?: string;
  profileVersion?: string;
  artifactChecksum?: string;
  source: {
    kind: ChannelTemplateSourceKind;
    promptVersion?: string;
    references?: Array<{ url?: string; title?: string; contentHash: string }>;
    method?: string;
    tags?: string[];
  };
  createdAt: string;
}

export interface ChannelPublicationTemplate extends WorkspaceEntity {
  name: string;
  description?: string;
  enabled: boolean;
  channel: string;
  publicationType: string;
  templateKind: string;
  activeVersionId?: string;
  versions: ChannelTemplateVersion[];
}

export interface ChannelTemplateBuildRecord extends WorkspaceEntity {
  channel: string;
  publicationType: string;
  templateKind: string;
  status: "draft" | "validated" | "failed" | "saved";
  source: ChannelTemplateSourceKind;
  contentPackageId?: string;
  diagnostics: Array<{ pointer: string; message: string }>;
  templateId?: string;
  templateVersionId?: string;
}

export type AutomationTrigger =
  | { type: "manual" }
  | { type: "schedule"; cron: string; timezone: string }
  | { type: "hotspot"; query: string; intervalMinutes: number }
  | { type: "api"; tokenName?: string };

export interface Automation extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  contentPlanId: string;
  instructions?: string;
  keywords: string[];
  trigger: AutomationTrigger;
}

export interface StoredContentPackage extends WorkspaceEntity {
  jobId: string;
  planId: string;
  contentPackage: ContentPackage;
}

/** HTTP view that resolves a content package back to its generation and publication runs. */
export interface ContentPackageRunContext {
  contentPackage: StoredContentPackage;
  generationRun?: RunRecord;
  publicationRuns: RunRecord[];
}

export interface StoredReviewRequest extends WorkspaceEntity {
  jobId: string;
  planId: string;
  status: "open" | "resolved" | "dismissed";
  request: ReviewRequest;
  resolvedPackageId?: string;
}

export interface StoredPublication extends WorkspaceEntity {
  jobId: string;
  packageId: string;
  batch: PublicationBatchResult;
}

export const PublicationScheduleStatus = {
  PendingApproval: "pending_approval",
  Scheduled: "scheduled",
  Dispatching: "dispatching",
  Dispatched: "dispatched",
  Rejected: "rejected",
  Cancelled: "cancelled",
  Failed: "failed",
} as const;
export type PublicationScheduleStatus = ValueOf<typeof PublicationScheduleStatus>;

export interface PublicationScheduleDecision {
  outcome: "approved" | "rejected";
  decidedAt: string;
  comment?: string;
}

/** A one-off scheduled publication of a frozen content package, optionally gated by approval. */
export interface PublicationSchedule extends WorkspaceEntity {
  name: string;
  packageId: string;
  packageTitle?: string;
  destinations: PublicationDestinationSelection[];
  /** ISO timestamp at which an approved schedule should start publishing. */
  scheduledFor: string;
  status: PublicationScheduleStatus;
  requireApproval: boolean;
  note?: string;
  decision?: PublicationScheduleDecision;
  dispatchedAt?: string;
  runId?: string;
  jobId?: string;
  error?: string;
}

/** Persisted workspace documents before HTTP-only runtime catalogs are attached. */
export interface WorkspaceDataSnapshot {
  automations: Automation[];
  identities: ContentIdentity[];
  knowledgeBases: KnowledgeBase[];
  sources: Source[];
  contentPlans: ContentPlan[];
  channelAccounts: ChannelAccount[];
  contentPackages: StoredContentPackage[];
  reviewRequests: StoredReviewRequest[];
  publications: StoredPublication[];
  publicationSchedules: PublicationSchedule[];
  channelTemplates: ChannelPublicationTemplate[];
  channelTemplateBuilds: ChannelTemplateBuildRecord[];
  writingStyles: WritingStyle[];
}

export interface ContentStrategyDefinition {
  id: ContentStrategyId;
  name: string;
  description: string;
  titleRange: { minLength: number; maxLength: number };
}

export interface ChannelDefinition {
  id: string;
  name: string;
  description: string;
  group?: ChannelGroup;
  transports?: ChannelTransport[];
  tier?: ChannelSupportTier;
  connectorIds: string[];
  defaultPublicationType: string;
}

/** Complete JSON response body nested under `workspace` in GET /api/workspace. */
export interface WorkspaceSnapshot extends WorkspaceDataSnapshot {
  generatedAt: string;
  mode: "local";
  jobs: JobRecord[];
  connections: PublicConnection[];
  connectorDefinitions: PublicConnectorDefinition[];
  contentStrategies: ContentStrategyDefinition[];
  channelDefinitions: ChannelDefinition[];
  publicationTypeProfiles: PublicationTypeProfileDefinition[];
}

export type SaveIdentityPayload = Omit<ContentIdentity, keyof WorkspaceEntity> & {
  revision?: number;
};

export type SaveSourcePayloadBase = {
  revision?: number;
  name: string;
  enabled?: boolean;
  tags?: string[];
  priorityWeight?: number;
  filters?: SourceFilters;
};

export type SaveSourcePayload =
  | (SaveSourcePayloadBase & { kind: "rss"; config: RssSourceConfig })
  | (SaveSourcePayloadBase & { kind: "site-monitor"; config: SiteMonitorSourceConfig })
  | (SaveSourcePayloadBase & { kind: "feed"; config: FeedSourceConfig })
  | (SaveSourcePayloadBase & { kind: "search"; config: SearchSourceConfig })
  | (SaveSourcePayloadBase & { kind: "media-channel"; config: MediaChannelSourceConfig })
  | (SaveSourcePayloadBase & { kind: "url"; config: UrlSourceConfig })
  | (SaveSourcePayloadBase & { kind: "custom-api"; config: CustomApiSourceConfig })
  | (SaveSourcePayloadBase & { kind: "webhook"; config: WebhookSourceConfig });

export type SaveKnowledgeBasePayload = Omit<KnowledgeBase, keyof WorkspaceEntity | "documents"> & {
  revision?: number;
  documents: Array<Omit<KnowledgeDocument, "id"> & { id?: string }>;
};

export type SaveContentPlanPayload = Omit<ContentPlan, keyof WorkspaceEntity> & {
  revision?: number;
};

export type SaveWritingStylePayload = Omit<WritingStyle, keyof WorkspaceEntity | "builtIn"> & {
  revision?: number;
};

export type SaveChannelAccountPayload = Pick<ChannelAccount, "name" | "enabled" | "channel"> & {
  revision?: number;
  connectorId: string;
  settings: Record<string, WorkspaceJson>;
  credentials?: Record<string, WorkspaceJson>;
  clearCredentials?: string[];
  publisher?: {
    toolConnectionIds: string[];
    layouts?: Record<string, PublicationLayoutSelection>;
    writingStyles?: Record<string, WritingStyleSelection>;
  };
};

export type SaveAutomationPayload = Omit<Automation, keyof WorkspaceEntity> & {
  revision?: number;
};
