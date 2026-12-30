import type { SourceFeedType, SourceTimeRange } from "@trendpublish/contracts";
import type { TaskContext } from "#runtime";
import type { ArticleInput, MaterialSnapshot } from "./domain.ts";
import type { ContentReactAgentResult } from "./react-content-agent.ts";

export interface ArticleOperationContext {
  task: TaskContext;
  signal: AbortSignal;
  now(): Date;
}

export interface ArticleReactAgent {
  produce(input: ArticleInput, task: TaskContext): Promise<ContentReactAgentResult>;
}

export interface PreGatheredSignal {
  title: string;
  url: string;
  snippet?: string;
  publishedAt?: string;
  author?: string;
  score?: number;
  sourceNames: string[];
  resonanceCount: number;
  priorityScore: number;
  preFetchedMaterialId?: string;
}

export interface RecentArticleMemory {
  title: string;
  synopsis?: string;
  publishedAt: string;
}

export interface PreGatheredSourceReport {
  sourceId: string;
  sourceName: string;
  status: "ok" | "empty" | "error";
  count: number;
  error?: string;
}

export interface PreGatheredBriefing {
  gatheredAt: string;
  totalSourcesChecked: number;
  failedSourceCount: number;
  rawCandidateCount: number;
  freshSignals: PreGatheredSignal[];
  recentArticles: RecentArticleMemory[];
  sourceReports: PreGatheredSourceReport[];
}

export interface PreGatherFocus {
  /** User-requested topic for this run; unrelated pre-gathered signals must not hijack it. */
  topic?: string;
  /** Automation keywords; only used when no explicit topic is provided. */
  keywords?: string[];
}

export interface PreGatherOutcome {
  briefing: PreGatheredBriefing;
  preFetchedMaterials: MaterialSnapshot[];
  resolvedSourceIds: string[];
}

interface ResearchToolBase {
  id: string;
  version: string;
}

export interface ResearchSearchOptions {
  timeRange?: SourceTimeRange;
  language?: string;
  includeDomains?: string[];
  excludeDomains?: string[];
  limit?: number;
  preferredConnectionId?: string;
}

/** Connector-neutral URL discovery capability supplied by the application layer. */
export interface ResearchSearchTool extends ResearchToolBase {
  capability: "search";
  search(
    query: string,
    context: ArticleOperationContext,
    options?: ResearchSearchOptions,
  ): Promise<ResearchCandidate[]>;
}

export interface ResearchFeedInput {
  feedType: SourceFeedType;
  target: string;
  limit?: number;
  timeRange?: SourceTimeRange;
  rsshubConnectionId?: string;
}

/** Connector-neutral trending/subscription feed discovery capability. */
export interface ResearchFeedTool extends ResearchToolBase {
  capability: "feed";
  list(input: ResearchFeedInput, context: ArticleOperationContext): Promise<ResearchCandidate[]>;
}

export interface ResearchFetchOptions {
  useExtension?: boolean;
  /** Agent-chosen retry: skip configured third-party fetchers and use built-in fetch routing. */
  useBuiltIn?: boolean;
  preferredConnectionId?: string;
}

/** Connector-neutral source retrieval capability supplied by the application layer. */
export interface ResearchFetchTool extends ResearchToolBase {
  capability: "fetch";
  fetch(
    url: string,
    context: ArticleOperationContext,
    options?: ResearchFetchOptions,
  ): Promise<MaterialSnapshot[]>;
}

/** One research connector or smart router exposing search, feed, and/or fetch capabilities. */
export type ResearchTool = ResearchSearchTool | ResearchFeedTool | ResearchFetchTool;

/** Search or feed output used only to discover URLs; never valid as evidence by itself. */
export interface ResearchCandidate {
  id: string;
  title: string;
  url: string;
  snippet?: string;
  publishedAt?: string;
  author?: string;
  score?: number;
  sourceName?: string;
  alreadyCovered?: boolean;
}
