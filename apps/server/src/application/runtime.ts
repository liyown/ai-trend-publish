import {
  BlueskyPublishCapability,
  ConnectorManager,
  ConnectorClientResolver,
  ChatCapability,
  DevtoPublishCapability,
  DiscordPublishCapability,
  ExtensionPublishCapability,
  GhostPublishCapability,
  GitHubMarkdownCapability,
  HashnodePublishCapability,
  ImageCapability,
  MastodonPublishCapability,
  NotificationCapability,
  NotionPublishCapability,
  PostizGatewayCapability,
  PostizPublishCapability,
  TelegramPublishCapability,
  WebhookPublishCapability,
  WeixinCapability,
  WordPressPublishCapability,
  YuquePublishCapability,
  createBuiltInConnectorRegistry,
  describeConnectorError,
} from "#connectors";
import { AutomationApplication, AutomationScheduler } from "#automation";
import {
  InProcessBackgroundTasks,
  recoverBackgroundJobs,
  type BackgroundTasks,
} from "#shared/background-tasks";
import {
  ArticleApplication,
  ResearchRouter,
  SourceGatherer,
  WorkspaceContentPlanResolver,
} from "#article/application";
import type { WorkspaceRepository } from "#workspace";
import { JobType, WorkspaceKind } from "@trendpublish/contracts";
import {
  ChannelRegistry,
  FetchPublicationAssetLoader,
  PublicationRunner,
  PublishingApplication,
  WeixinChannelAdapter,
  WeixinNewspicAdapter,
  WEIXIN_ARTICLE_PROFILE,
  WEIXIN_NEWSPIC_PROFILE,
  WEIXIN_CHANNEL_DEFINITION,
  createCoreChannelRegistrations,
  createExtendedChannelRegistrations,
  createExtensionChannelRegistrations,
  createGlobalChannelRegistrations,
} from "#publishing";
import {
  EventedJobStore,
  JobCancellationRegistry,
  RuntimeEventHub,
  type JobStore,
  type RuntimeEventSource,
  RunManager,
  type TaskStore,
} from "#runtime";
import type { ObjectStorage } from "#storage";
import {
  createSqliteDatabase,
  type ConsumedSourceStore,
  type ExecutorStore,
  type SourceSignalStore,
} from "#db";
import {
  ChatbotApplication,
  ChatbotProfileRegistry,
  createWeixinTemplateChatbotProfile,
} from "#chatbot";
import { defaultMetrics, METRIC_NAMES, type MetricsRegistry } from "#shared/observability";
import { dispatchDuePublicationSchedules } from "./publication-schedules.ts";

export interface ApplicationRuntime {
  workspace: WorkspaceRepository;
  jobs: JobStore;
  tasks: TaskStore;
  events: RuntimeEventSource;
  runs: RunManager;
  connectors: ConnectorClientResolver;
  connectionManager: ConnectorManager;
  channels: ChannelRegistry;
  articles: ArticleApplication;
  publishing: PublishingApplication;
  automations: AutomationApplication;
  scheduler: AutomationScheduler;
  background: BackgroundTasks;
  cancellations: JobCancellationRegistry;
  objects: ObjectStorage;
  chatbots: ChatbotApplication;
  executors: ExecutorStore;
  consumedSources: ConsumedSourceStore;
  sourceSignals: SourceSignalStore;
  researchRouter: ResearchRouter;
  sourceGatherer: SourceGatherer;
  metrics: MetricsRegistry;
  close?: () => void;
}

export async function createLocalApplicationRuntime(
  databasePath: string,
  objects: ObjectStorage,
): Promise<ApplicationRuntime> {
  const database = createSqliteDatabase(databasePath);
  await database.ensureSchema();
  const {
    workspace,
    connections,
    credentials,
    jobs: storedJobs,
    runs: runStore,
    tasks,
    chats,
    executors,
    consumedSources,
    sourceSignals,
  } = database;
  const registry = createBuiltInConnectorRegistry();
  const events = new RuntimeEventHub();
  const cancellations = new JobCancellationRegistry();
  const metrics = defaultMetrics;
  let runsRef: RunManager | undefined;
  const jobs = new EventedJobStore(storedJobs, events, {
    onJobChanged: async (job) => {
      await runsRef?.onJobChanged(job);
    },
  });
  const runs = new RunManager(runStore, jobs, events, undefined, metrics);
  runsRef = runs;
  const connectors = new ConnectorClientResolver({
    registry,
    connections,
    credentials,
    observer: connectorEventObserver(events, metrics),
  });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const chatbots = new ChatbotApplication(
    chats,
    new ChatbotProfileRegistry([
      createWeixinTemplateChatbotProfile({
        workspace,
        connectionManager,
        connectors,
        objectStorage: objects,
      }),
    ]),
    events,
  );
  const assetLoader = new FetchPublicationAssetLoader({ objects });
  const channels = new ChannelRegistry([
    {
      definition: WEIXIN_CHANNEL_DEFINITION,
      profiles: [WEIXIN_ARTICLE_PROFILE, WEIXIN_NEWSPIC_PROFILE],
      adapters: [
        new WeixinChannelAdapter({
          resolveClient: (connectionId) => connectors.get(connectionId, WeixinCapability),
          assetLoader,
          objectStorage: objects,
          resolveTemplate: (id) => workspace.get(WorkspaceKind.ChannelTemplate, id),
        }),
        new WeixinNewspicAdapter({
          resolveClient: (connectionId) => connectors.get(connectionId, WeixinCapability),
          assetLoader,
          objectStorage: objects,
        }),
      ],
    },
    ...createCoreChannelRegistrations({
      resolveWebhookClient: (connectionId) =>
        connectors.get(connectionId, WebhookPublishCapability),
      resolveGitHubClient: (connectionId) => connectors.get(connectionId, GitHubMarkdownCapability),
      resolveGhostClient: (connectionId) => connectors.get(connectionId, GhostPublishCapability),
      resolveWordPressClient: (connectionId) =>
        connectors.get(connectionId, WordPressPublishCapability),
      assetLoader,
    }),
    ...createExtendedChannelRegistrations({
      resolveTelegramClient: (connectionId) =>
        connectors.get(connectionId, TelegramPublishCapability),
      resolveDiscordClient: (connectionId) =>
        connectors.get(connectionId, DiscordPublishCapability),
      resolveYuqueClient: (connectionId) => connectors.get(connectionId, YuquePublishCapability),
      resolveNotionClient: (connectionId) => connectors.get(connectionId, NotionPublishCapability),
      resolvePostizClient: (connectionId) => connectors.get(connectionId, PostizPublishCapability),
      resolvePostizGatewayClient: async (account) => {
        const available = await connectionManager.listByCapability("postiz-gateway");
        const gatewayId = account.publisher?.toolConnectionIds.find((id) =>
          available.some((connection) => connection.id === id),
        );
        if (!gatewayId) return undefined;
        return await connectors.get(gatewayId, PostizGatewayCapability);
      },
      assetLoader,
    }),
    ...createGlobalChannelRegistrations({
      resolveBlueskyClient: (connectionId) =>
        connectors.get(connectionId, BlueskyPublishCapability),
      resolveMastodonClient: (connectionId) =>
        connectors.get(connectionId, MastodonPublishCapability),
      resolveDevtoClient: (connectionId) => connectors.get(connectionId, DevtoPublishCapability),
      resolveHashnodeClient: (connectionId) =>
        connectors.get(connectionId, HashnodePublishCapability),
      assetLoader,
    }),
    ...createExtensionChannelRegistrations({
      resolveClient: (connectionId) => connectors.get(connectionId, ExtensionPublishCapability),
      dispatcher: {
        async resolveExecutorConnectionId(account) {
          const available = await connectionManager.listByCapability("browser-extension");
          const explicit = account.publisher?.toolConnectionIds.find((id) =>
            available.some((connection) => connection.id === id),
          );
          const resolved = explicit ?? available[0]?.id;
          if (!resolved) {
            throw new Error(
              "未找到可用的官方浏览器扩展连接；请先在「设置 → 连接 → 发布扩展与网关」新建并配对官方浏览器扩展。",
            );
          }
          return resolved;
        },
        async enqueue(input) {
          const delivery = await executors.enqueueDelivery(input);
          events.publish({
            type: "delivery.queued",
            jobId: input.jobId,
            data: {
              deliveryId: delivery.id,
              channel: delivery.channel,
              executorConnectionId: delivery.executorConnectionId,
            },
          });
          return delivery;
        },
      },
    }),
  ]);
  const notifySourceAlert = async (alert: {
    sourceName: string;
    kind: string;
    consecutiveFailures: number;
    error: string;
  }) => {
    const notificationConnections = await connectionManager.listByCapability("notification");
    if (!notificationConnections.length) return;
    await Promise.allSettled(
      notificationConnections.map(async (conn) => {
        const client = await connectors.get(conn.id, NotificationCapability);
        await client.send({
          title: `数据源异常告警：${alert.sourceName}`,
          content: `类型：${alert.kind}\n已连续失败 ${alert.consecutiveFailures} 次\n最近报错：${alert.error}`,
          level: "timeSensitive",
        });
      }),
    );
  };
  const researchRouter = new ResearchRouter({
    connectors,
    connectionManager,
    executors,
  });
  const sourceGatherer = new SourceGatherer({
    workspace,
    connectors,
    router: researchRouter,
    consumedSources,
    sourceSignals,
    onSourceAlert: notifySourceAlert,
  });
  const planResolver = new WorkspaceContentPlanResolver({
    workspace,
    connectors,
    connectionManager,
    consumedSources,
    sourceSignals,
    executors,
  });
  const articles = new ArticleApplication({
    workspace,
    jobs,
    tasks,
    planResolver,
    consumedSources,
    sourceGatherer,
    events,
    runs,
    cancellations,
  });
  const publishing = new PublishingApplication({
    workspace,
    jobs,
    tasks,
    publishing: new PublicationRunner(channels, {
      resolveModel: async (contentPackage) => {
        const plan = await workspace.get(WorkspaceKind.ContentPlan, contentPackage.origin.planId);
        const connectionId = plan?.agent?.modelConnectionId ?? plan?.connections.chat;
        if (!connectionId) return undefined;
        return await connectors.get(connectionId, ChatCapability);
      },
      resolveImage: async (_contentPackage, _destination, account) => {
        const available = await connectionManager.listByCapability("image");
        const connectionId = account.publisher?.toolConnectionIds.find((id) =>
          available.some((connection) => connection.id === id),
        );
        if (!connectionId) return undefined;
        try {
          return await connectors.get(connectionId, ImageCapability);
        } catch (error) {
          throw new Error(`图片生成连接初始化失败：${describeConnectorError(error)}`, {
            cause: error,
          });
        }
      },
      lookupReceipt: async (packageId, destinationId) => {
        const publications = await workspace.list(WorkspaceKind.Publication);
        for (const publication of publications) {
          if (publication.packageId !== packageId) continue;
          const destination = publication.batch.destinations.find(
            (item) => item.destinationId === destinationId,
          );
          if (destination?.status === "succeeded" && destination.receipt) {
            return destination.receipt;
          }
        }
        return undefined;
      },
      resolveWritingStyle: (id) => workspace.get(WorkspaceKind.WritingStyle, id),
    }),
    events,
    runs,
    cancellations,
  });
  const automations = new AutomationApplication({
    workspace,
    jobs,
    articles,
    publishing,
    events,
    cancellations,
  });
  const background = new InProcessBackgroundTasks();
  let runtimeRef: ApplicationRuntime | undefined;
  const scheduler = new AutomationScheduler({
    workspace,
    jobs,
    runs,
    automations,
    background,
    hotspotProbe: async (automation, plan, now) => {
      if (automation.trigger.type !== "hotspot") return { triggered: false };
      return await sourceGatherer.detectHotspot(plan, {
        query: automation.trigger.query,
        keywords: automation.keywords,
        now,
      });
    },
    onPublicationSchedulesDue: async (now) => {
      if (runtimeRef) await dispatchDuePublicationSchedules(runtimeRef, now);
    },
    onHourlyMaintenance: async (now) => {
      const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
      await sourceSignals.pruneOlderThan(cutoff);
    },
  });
  const runtime: ApplicationRuntime = {
    workspace,
    jobs,
    tasks,
    events,
    runs,
    connectors,
    connectionManager,
    channels,
    articles,
    publishing,
    automations,
    scheduler,
    background,
    cancellations,
    objects,
    chatbots,
    executors,
    consumedSources,
    sourceSignals,
    researchRouter,
    sourceGatherer,
    metrics,
    close() {
      scheduler.stop();
      database.close();
    },
  };
  runtimeRef = runtime;
  await recoverBackgroundJobs({
    jobs,
    tasks,
    background,
    resumers: {
      [JobType.GenerateArticle]: (jobId) => articles.resume(jobId),
      [JobType.PublishContent]: (jobId) => publishing.resume(jobId),
      [JobType.RunAutomation]: (jobId) => automations.resume(jobId),
    },
  });
  await runs.reconcileInterruptedActivities();
  return runtime;
}

export function connectorEventObserver(
  events: RuntimeEventSource,
  metrics: MetricsRegistry = defaultMetrics,
) {
  return {
    onOperationStart(
      event: Parameters<
        NonNullable<import("#connectors").ConnectorObserver["onOperationStart"]>
      >[0],
    ) {
      events.publish({
        type: "connector.operation.started",
        jobId: event.traceId,
        taskId: event.taskId,
        data: event,
      });
    },
    onOperationEnd(
      event: Parameters<NonNullable<import("#connectors").ConnectorObserver["onOperationEnd"]>>[0],
    ) {
      const connector = event.connectorId;
      const capability = event.operation.capability;
      metrics.increment(METRIC_NAMES.ConnectorRequests, {
        connector,
        capability,
        outcome: event.success ? "success" : "failure",
      });
      metrics.observe(METRIC_NAMES.ConnectorDuration, event.durationMs, { connector });
      if (!event.success) {
        metrics.increment(METRIC_NAMES.ConnectorFailures, {
          connector,
          kind: event.errorKind ?? "unknown",
        });
      }
      events.publish({
        type: "connector.operation.completed",
        jobId: event.traceId,
        taskId: event.taskId,
        data: event,
      });
    },
  };
}
