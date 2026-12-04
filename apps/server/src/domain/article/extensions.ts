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

export type ResearchSource =
  | {
      type: "query";
      query: string;
      timeRange?: SourceTimeRange;
      language?: string;
      includeDomains?: string[];
    }
  | { type: "url"; url: string; preferredFetcher?: string }
  | {
      type: "feed";
      feedType: SourceFeedType;
      target: string;
      limit?: number;
      timeRange?: SourceTimeRange;
    };

export interface ConfiguredResearchSeed {
  id: string;
  label?: string;
  source: ResearchSource;
}

interface ResearchToolBase {
  id: string;
  version: string;
}

export interface ResearchSearchOptions {
  timeRange?: SourceTimeRange;
  language?: string;
  includeDomains?: string[];
  limit?: number;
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
}

/** Connector-neutral trending/subscription feed discovery capability. */
export interface ResearchFeedTool extends ResearchToolBase {
  capability: "feed";
  list(input: ResearchFeedInput, context: ArticleOperationContext): Promise<ResearchCandidate[]>;
}

/** Connector-neutral source retrieval capability supplied by the application layer. */
export interface ResearchFetchTool extends ResearchToolBase {
  capability: "fetch";
  fetch(url: string, context: ArticleOperationContext): Promise<MaterialSnapshot[]>;
}

/** One research connector may expose explicit search, feed, and/or fetch capabilities. */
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
