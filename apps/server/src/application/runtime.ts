import {
  ConnectorManager,
  ConnectorClientResolver,
  ChatCapability,
  ImageCapability,
  WeixinCapability,
  createBuiltInConnectorRegistry,
  describeConnectorError,
} from "#connectors";
import { AutomationApplication, AutomationScheduler } from "#automation";
import {
  InProcessBackgroundTasks,
  recoverBackgroundJobs,
  type BackgroundTasks,
} from "#shared/background-tasks";
import { ArticleApplication, WorkspaceContentPlanResolver } from "#article/application";
import type { WorkspaceRepository } from "#workspace";
import { JobType, WorkspaceKind } from "@trendpublish/contracts";
import {
  ChannelRegistry,
  FetchPublicationAssetLoader,
  PublicationRunner,
  PublishingApplication,
  WeixinChannelAdapter,
  WEIXIN_ARTICLE_PROFILE,
  WEIXIN_CHANNEL_DEFINITION,
} from "#publishing";
import {
  EventedJobStore,
  RuntimeEventHub,
  type JobStore,
  type RuntimeEventSource,
  RunManager,
  type TaskStore,
} from "#runtime";
import type { ObjectStorage } from "#storage";
import { createSqliteDatabase } from "#db";
import {
  ChatbotApplication,
  ChatbotProfileRegistry,
  createWeixinTemplateChatbotProfile,
} from "#chatbot";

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
  objects: ObjectStorage;
  chatbots: ChatbotApplication;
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
  } = database;
  const registry = createBuiltInConnectorRegistry();
  const events = new RuntimeEventHub();
  const runs = new RunManager(runStore, storedJobs, events);
  const jobs = new EventedJobStore(storedJobs, events, runs);
  const connectors = new ConnectorClientResolver({
    registry,
    connections,
    credentials,
    observer: connectorEventObserver(events),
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
  const channels = new ChannelRegistry([
    {
      definition: WEIXIN_CHANNEL_DEFINITION,
      profiles: [WEIXIN_ARTICLE_PROFILE],
      adapters: [
        new WeixinChannelAdapter({
          resolveClient: (connectionId) => connectors.get(connectionId, WeixinCapability),
          assetLoader: new FetchPublicationAssetLoader({ objects }),
          objectStorage: objects,
          resolveTemplate: (id) => workspace.get(WorkspaceKind.ChannelTemplate, id),
        }),
      ],
    },
  ]);
  const planResolver = new WorkspaceContentPlanResolver({
    workspace,
    connectors,
    connectionManager,
  });
  const articles = new ArticleApplication({
    workspace,
    jobs,
    tasks,
    planResolver,
    events,
    runs,
  });
  const publishing = new PublishingApplication({
    workspace,
    jobs,
    tasks,
    publishing: new PublicationRunner(channels, {
      resolveModel: async (contentPackage) => {
        const plan = await workspace.get(WorkspaceKind.ContentPlan, contentPackage.origin.planId);
        const connectionId = plan?.agent?.modelConnectionId ?? plan?.connections.chat;
        if (!connectionId) throw new Error("内容包对应的内容方案没有生成模型连接");
        return await connectors.get(connectionId, ChatCapability);
      },
      resolveImage: async (_contentPackage, _destination, account) => {
        const available = await connectionManager.listByCapability("image");
        const connectionId = account.publisher?.toolConnectionIds.find((id) =>
          available.some((connection) => connection.id === id),
        );
        if (!connectionId) throw new Error("发布账号未配置可用的图片生成连接");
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
  });
  const automations = new AutomationApplication({
    workspace,
    jobs,
    articles,
    publishing,
    events,
  });
  const background = new InProcessBackgroundTasks();
  const scheduler = new AutomationScheduler({
    workspace,
    jobs,
    runs,
    automations,
    background,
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
    objects,
    chatbots,
    close() {
      scheduler.stop();
      database.close();
    },
  };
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

export function connectorEventObserver(events: RuntimeEventSource) {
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
      events.publish({
        type: "connector.operation.completed",
        jobId: event.traceId,
        taskId: event.taskId,
        data: event,
      });
    },
  };
}
