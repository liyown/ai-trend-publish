import type { ContentPackage, ReviewRequest } from "./article.ts";
import type { PublicConnection, PublicConnectorDefinition } from "./connectors.ts";
import type { JobRecord, RunRecord } from "./execution.ts";
import type { JsonValue } from "./json.ts";
import type {
  ChannelGroup,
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
  SourceCollection: "source-collection",
  ContentPlan: "content-plan",
  ChannelAccount: "channel-account",
  ContentPackage: "content-package",
  ReviewRequest: "review-request",
  Publication: "publication",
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

export interface SourceItemBase {
  id: string;
  title?: string;
  enabled: boolean;
}

export type SourceItem =
  | (SourceItemBase & { kind: "url"; url: string; preferredFetcher?: string })
  | (SourceItemBase & {
      kind: "query";
      query: string;
      timeRange?: SourceTimeRange;
      language?: string;
      includeDomains?: string[];
    })
  | (SourceItemBase & {
      kind: "feed";
      feedType: SourceFeedType;
      target: string;
      limit?: number;
      timeRange?: SourceTimeRange;
    });

export interface SourceCollection extends WorkspaceEntity {
  name: string;
  enabled: boolean;
  sources: SourceItem[];
}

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
  sourceCollectionIds: string[];
  connections: Record<string, string>;
  researchConnections?: { search: string[]; fetch: string[]; feed?: string[] };
  agent?: {
    modelConnectionId: string;
    strategyId: ContentStrategyId;
    toolConnectionIds: string[];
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

/** Persisted workspace documents before HTTP-only runtime catalogs are attached. */
export interface WorkspaceDataSnapshot {
  automations: Automation[];
  identities: ContentIdentity[];
  knowledgeBases: KnowledgeBase[];
  sourceCollections: SourceCollection[];
  contentPlans: ContentPlan[];
  channelAccounts: ChannelAccount[];
  contentPackages: StoredContentPackage[];
  reviewRequests: StoredReviewRequest[];
  publications: StoredPublication[];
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

export type SaveSourceCollectionPayload = Omit<
  SourceCollection,
  keyof WorkspaceEntity | "sources"
> & {
  revision?: number;
  sources: Array<
    | (Omit<Extract<SourceItem, { kind: "url" }>, "id"> & { id?: string })
    | (Omit<Extract<SourceItem, { kind: "query" }>, "id"> & { id?: string })
    | (Omit<Extract<SourceItem, { kind: "feed" }>, "id"> & { id?: string })
  >;
};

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
