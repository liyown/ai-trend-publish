import type { ResearchCandidate } from "../extensions.ts";
import type { ArticleExecutionPlan } from "../pipeline.ts";
import { ChatCapability, type ConnectorManager, type ConnectorClientResolver } from "#connectors";
import {
  hashCanonicalUrl,
  type ConsumedSourceStore,
  type ExecutorStore,
  type SourceSignalStore,
} from "#db";
import type { ContentPlanResolver } from "./article-application.ts";
import type { ContentPlan, WorkspaceRepository } from "./workspace.ts";
import { ResearchRouter } from "./research-router.ts";
import { SourceGatherer } from "./source-gatherer.ts";
import { resolveContentStrategy } from "../strategies.ts";
import { ContentReactAgent } from "../react-content-agent.ts";

export interface WorkspaceContentPlanResolverOptions {
  workspace: WorkspaceRepository;
  connectors: ConnectorClientResolver;
  connectionManager: ConnectorManager;
  consumedSources?: ConsumedSourceStore;
  sourceSignals?: SourceSignalStore;
  executors?: ExecutorStore;
}

export class WorkspaceContentPlanResolver implements ContentPlanResolver {
  constructor(private readonly options: WorkspaceContentPlanResolverOptions) {}

  async resolve(plan: ContentPlan): Promise<ArticleExecutionPlan> {
    const chatConnectionId = plan.agent?.modelConnectionId ?? plan.connections.chat;
    if (!chatConnectionId) throw new Error("内容方案没有绑定对话模型连接");
    const chat = await this.options.connectors.get(chatConnectionId, ChatCapability);
    const strategy = resolveContentStrategy(plan.agent?.strategyId);

    const router = new ResearchRouter({
      connectors: this.options.connectors,
      connectionManager: this.options.connectionManager,
      executors: this.options.executors,
      preferredConnectionIds: plan.agent?.toolConnectionIds ?? [],
    });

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

    const tools = router.asAgentTools({
      allowAdHocSearch: plan.agent?.allowAdHocSearch !== false,
      annotateCandidates,
    });

    const recommendedMaxTurns = chat.capabilities?.recommendedMaxTurns;
    const maxTurns =
      plan.agent?.budget?.maxTurns ??
      (typeof recommendedMaxTurns === "number" ? recommendedMaxTurns : undefined);
    const budget =
      maxTurns === undefined ? plan.agent?.budget : { ...plan.agent?.budget, maxTurns };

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
        tools,
        budget,
      }),
    };
  }

  createGatherer(): SourceGatherer {
    const router = new ResearchRouter({
      connectors: this.options.connectors,
      connectionManager: this.options.connectionManager,
      executors: this.options.executors,
    });
    return new SourceGatherer({
      workspace: this.options.workspace,
      connectors: this.options.connectors,
      router,
      consumedSources: this.options.consumedSources,
      sourceSignals: this.options.sourceSignals,
    });
  }
}
