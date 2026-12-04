import type { ConfiguredResearchSeed, ResearchCandidate, ResearchTool } from "../extensions.ts";
import type { ArticleExecutionPlan } from "../pipeline.ts";
import { WorkspaceKind } from "@trendpublish/contracts";
import {
  ChatCapability,
  type ConnectorManager,
  type ConnectorClientResolver,
  type PublicConnection,
} from "#connectors";
import { hashCanonicalUrl, type ConsumedSourceStore, type ExecutorStore } from "#db";
import type { ContentPlanResolver } from "./article-application.ts";
import type { ContentPlan, WorkspaceRepository } from "./workspace.ts";
import { ConnectionResearchAdapter } from "./research-adapter.ts";
import { resolveContentStrategy } from "../strategies.ts";
import { ContentReactAgent } from "../react-content-agent.ts";

export interface WorkspaceContentPlanResolverOptions {
  workspace: WorkspaceRepository;
  connectors: ConnectorClientResolver;
  connectionManager: ConnectorManager;
  consumedSources?: ConsumedSourceStore;
  executors?: ExecutorStore;
}

export class WorkspaceContentPlanResolver implements ContentPlanResolver {
  constructor(private readonly options: WorkspaceContentPlanResolverOptions) {}

  async resolve(plan: ContentPlan): Promise<ArticleExecutionPlan> {
    const chatConnectionId = plan.agent?.modelConnectionId ?? plan.connections.chat;
    if (!chatConnectionId) throw new Error("内容方案没有绑定对话模型连接");
    const chat = await this.options.connectors.get(chatConnectionId, ChatCapability);
    const research = await this.resolveResearch(plan);
    const strategy = resolveContentStrategy(plan.agent?.strategyId);
    return {
      id: plan.id,
      revision: plan.revision,
      agent: new ContentReactAgent({
        model: chat,
        modelConnectionId: chatConnectionId,
        strategyId: strategy.definition.id,
        strategyInstructions: [
          strategy.definition.description,
          ...strategy.titleRules,
          ...strategy.writingStandards,
        ].join("；"),
        titleRange: strategy.definition.titleRange,
        seeds: research.seeds,
        tools: research.tools,
        budget: plan.agent?.budget,
      }),
    };
  }

  private async resolveResearch(plan: ContentPlan): Promise<{
    seeds: ConfiguredResearchSeed[];
    tools: ResearchTool[];
  }> {
    const collections = await Promise.all(
      plan.sourceCollectionIds.map((id) =>
        this.options.workspace.get(WorkspaceKind.SourceCollection, id),
      ),
    );
    const missingCollection = plan.sourceCollectionIds.find((_, index) => !collections[index]);
    if (missingCollection) throw new Error(`内容方案绑定的来源配置不存在：${missingCollection}`);
    const sources = collections
      .filter((collection) => collection?.enabled)
      .flatMap((collection) => collection!.sources)
      .filter((source) => source.enabled);

    const selected = plan.agent
      ? {
          search: plan.agent.toolConnectionIds,
          fetch: plan.agent.toolConnectionIds,
          feed: plan.agent.toolConnectionIds,
          extension: plan.agent.toolConnectionIds,
          explicit: true,
        }
      : {
          search: plan.researchConnections?.search ?? [],
          fetch: plan.researchConnections?.fetch ?? [],
          feed: plan.researchConnections?.feed ?? [],
          extension: [] as string[],
          explicit: false,
        };

    const resolveConnections = (compatible: PublicConnection[], ids: string[]) => {
      if (!ids.length) return selected.explicit ? [] : compatible.slice(0, 1);
      return ids
        .map((id) => compatible.find((connection) => connection.id === id))
        .filter((connection): connection is PublicConnection => Boolean(connection));
    };

    const searchConnections = resolveConnections(
      await this.options.connectionManager.listByCapability("source-search"),
      selected.search,
    );
    const feedConnections = resolveConnections(
      await this.options.connectionManager.listByCapability("source-feed"),
      selected.feed,
    );
    const fetchConnections = resolveConnections(
      await this.options.connectionManager.listByCapability("source-fetch"),
      selected.fetch,
    );
    const extensionConnections = this.options.executors
      ? resolveConnections(
          await this.options.connectionManager.listByCapability("browser-extension"),
          selected.extension,
        )
      : [];

    const dedupScopes = [
      { kind: "identity" as const, id: plan.identityId },
      { kind: "plan" as const, id: plan.id },
    ];
    const annotateCandidates = this.options.consumedSources
      ? async (candidates: ResearchCandidate[]): Promise<ResearchCandidate[]> => {
          const coveredHashes = await this.options.consumedSources!.findCoveredUrlHashes(
            dedupScopes,
            candidates.map((c) => c.url),
          );
          if (!coveredHashes.size) return candidates;
          return candidates.map((candidate) =>
            coveredHashes.has(hashCanonicalUrl(candidate.url))
              ? { ...candidate, alreadyCovered: true }
              : candidate,
          );
        }
      : undefined;

    const fetchTools = fetchConnections.map((connection) =>
      ConnectionResearchAdapter.create({
        connection,
        capability: "source-fetch",
        connectors: this.options.connectors,
      }),
    );
    const primaryFallbackFetch = fetchTools.find((tool) => tool.capability === "fetch");

    const extensionFetchTools =
      this.options.executors && extensionConnections.length > 0
        ? extensionConnections.map((connection) =>
            ConnectionResearchAdapter.createExtensionCaptureTool({
              connection,
              executors: this.options.executors!,
              fallbackFetch: primaryFallbackFetch,
            }),
          )
        : [];

    const tools: ResearchTool[] = [
      ...searchConnections.map((connection) =>
        ConnectionResearchAdapter.create({
          connection,
          capability: "source-search",
          connectors: this.options.connectors,
          annotateCandidates,
        }),
      ),
      ...feedConnections.map((connection) =>
        ConnectionResearchAdapter.create({
          connection,
          capability: "source-feed",
          connectors: this.options.connectors,
          annotateCandidates,
        }),
      ),
      ...fetchTools,
      ...extensionFetchTools,
    ];

    if (
      !plan.agent &&
      sources.some((source) => source.kind === "query") &&
      !tools.some((tool) => tool.capability === "fetch")
    ) {
      throw new Error("查询来源必须同时配置可用的网页抓取连接，搜索摘要不能直接作为证据");
    }

    const seeds: ConfiguredResearchSeed[] = sources.map((source) => {
      if (source.kind === "url") {
        return {
          id: source.id,
          label: source.title || source.url,
          source: {
            type: "url",
            url: source.url,
            ...(source.preferredFetcher ? { preferredFetcher: source.preferredFetcher } : {}),
          },
        };
      }
      if (source.kind === "feed") {
        return {
          id: source.id,
          label: source.title || `${source.feedType}:${source.target || "default"}`,
          source: {
            type: "feed",
            feedType: source.feedType,
            target: source.target,
            ...(source.limit ? { limit: source.limit } : {}),
            ...(source.timeRange ? { timeRange: source.timeRange } : {}),
          },
        };
      }
      return {
        id: source.id,
        label: source.title || source.query,
        source: {
          type: "query",
          query: source.query,
          ...(source.timeRange ? { timeRange: source.timeRange } : {}),
          ...(source.language ? { language: source.language } : {}),
          ...(source.includeDomains?.length ? { includeDomains: source.includeDomains } : {}),
        },
      };
    });
    return { seeds, tools };
  }
}
