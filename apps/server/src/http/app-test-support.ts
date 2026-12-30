import { Hono } from "hono";
import {
  ConnectorManager,
  ConnectorClientResolver,
  MemoryConnectionStore,
  MemoryCredentialStore,
  createBuiltInConnectorRegistry,
  type ChatClient,
} from "#connectors";
import { ChannelId, ChatArtifactPreviewStage, type JsonObject } from "@trendpublish/contracts";
import { MemoryWorkspaceRepository } from "#workspace";
import {
  JobCancellationRegistry,
  MemoryJobStore,
  MemoryTaskStore,
  RuntimeEventHub,
  MemoryRunStore,
  RunManager,
} from "#runtime";
import { InProcessBackgroundTasks } from "#shared/background-tasks";
import {
  ChannelRegistry,
  WEIXIN_ARTICLE_PROFILE,
  WEIXIN_CHANNEL_DEFINITION,
  type ChannelAdapter,
} from "#publishing";
import { ResearchRouter, SourceGatherer } from "#article/application";
import type { ApplicationRuntime } from "../application/runtime.ts";
import type { AppVariables, HttpDeps } from "./deps.ts";
import { MemoryObjectStorage } from "#storage";
import {
  ChatbotApplication,
  ChatbotProfileRegistry,
  MemoryChatStore,
  type ChatbotProfile,
} from "#chatbot";
import { defaultMetrics } from "#shared/observability";

export const API_KEY = "test-key-12345";

export const auth = { Authorization: `Bearer ${API_KEY}` };

export function buildTestDeps(overrides: Partial<ApplicationRuntime> = {}): HttpDeps {
  const dashboardApp = new Hono<{ Variables: AppVariables }>()
    .get("/dashboard", (c) => c.html("<!doctype html><title>Dashboard</title>"))
    .get("/dashboard/*", (c) => c.html("<!doctype html><title>Dashboard</title>"));
  const workspace = new MemoryWorkspaceRepository();
  const jobs = new MemoryJobStore();
  const tasks = new MemoryTaskStore();
  const events = new RuntimeEventHub();
  const runs = new RunManager(new MemoryRunStore(), jobs, events);
  const registry = createBuiltInConnectorRegistry();
  const connections = new MemoryConnectionStore();
  const credentials = new MemoryCredentialStore();
  const connectors = new ConnectorClientResolver({ registry, connections, credentials });
  const connectionManager = new ConnectorManager(connectors, registry, connections, credentials);
  const consumedRecords: import("#db").ConsumedSourceRecord[] = [];
  const consumedSources: import("#db").ConsumedSourceStore = {
    async record(input) {
      for (const scope of input.scopes) {
        for (const item of input.urls) {
          consumedRecords.push({
            id: `cs_${crypto.randomUUID().slice(0, 12)}`,
            scopeKind: scope.kind,
            scopeId: scope.id,
            urlHash: item.url,
            canonicalUrl: item.url,
            title: item.title,
            jobId: input.jobId,
            packageId: input.packageId,
            consumedAt: input.consumedAt ?? new Date().toISOString(),
          });
        }
      }
    },
    async findCoveredUrlHashes() {
      return new Set<string>();
    },
    async listRecent() {
      return [];
    },
    async listAllRecent(limit = 200) {
      return consumedRecords.slice(0, limit);
    },
    async removeById(id) {
      const idx = consumedRecords.findIndex((r) => r.id === id);
      if (idx < 0) return false;
      consumedRecords.splice(idx, 1);
      return true;
    },
    async clearAll() {
      const n = consumedRecords.length;
      consumedRecords.length = 0;
      return n;
    },
  };
  const storedSignals: import("#db").StoredSourceSignal[] = [];
  const sourceSignals: import("#db").SourceSignalStore = {
    async upsertMany(inputs) {
      const created = inputs.map((item) => ({
        id: `sig_${crypto.randomUUID().slice(0, 12)}`,
        sourceId: item.sourceId,
        sourceName: item.sourceName,
        url: item.url,
        canonicalUrl: item.url,
        urlHash: item.url,
        title: item.title,
        snippet: item.snippet,
        content: item.content,
        author: item.author,
        publishedAt: item.publishedAt,
        score: item.score,
        mediaType: item.mediaType,
        origin: item.origin,
        fetchedAt: item.fetchedAt ?? new Date().toISOString(),
      }));
      storedSignals.push(...created);
      return created;
    },
    async listBySource(sourceId, opts) {
      return storedSignals
        .filter((s) => s.sourceId === sourceId && (!opts?.unconsumedOnly || !s.consumedAt))
        .slice(0, opts?.limit ?? 50);
    },
    async hasSeenUrlHashes() {
      return new Set<string>();
    },
    async markConsumed() {},
    async pruneOlderThan() {
      return 0;
    },
  };
  const researchRouter = new ResearchRouter({ connectors, connectionManager });
  const sourceGatherer = new SourceGatherer({
    workspace,
    connectors,
    router: researchRouter,
    consumedSources,
    sourceSignals,
  });
  const runtime: ApplicationRuntime = {
    workspace,
    jobs,
    tasks,
    events,
    runs,
    connectors,
    connectionManager,
    channels: testChannels(),
    articles: {} as never,
    publishing: {} as never,
    automations: {} as never,
    scheduler: {} as never,
    background: new InProcessBackgroundTasks(),
    cancellations: new JobCancellationRegistry(),
    objects: new MemoryObjectStorage(),
    chatbots: new ChatbotApplication(new MemoryChatStore(), new ChatbotProfileRegistry(), events),
    consumedSources,
    sourceSignals,
    researchRouter,
    sourceGatherer,
    metrics: defaultMetrics,
    executors: {
      upsertHeartbeat: async () => {
        throw new Error("not implemented in mock runtime");
      },
      getExecutorStatus: async () => null,
      listExecutorStatuses: async () => [],
      enqueueDelivery: async () => {
        throw new Error("not implemented in mock runtime");
      },
      getDelivery: async () => null,
      listDeliveries: async () => [],
      countPendingDeliveries: async () => 0,
      claimDelivery: async () => null,
      completeDelivery: async () => null,
      enqueueCapture: async () => {
        throw new Error("not implemented in mock runtime");
      },
      listCaptures: async () => [],
      completeCapture: async () => null,
      waitForCapture: async () => {
        throw new Error("not implemented in mock runtime");
      },
    },
    ...overrides,
  };
  return {
    mode: "local",
    dashboardApp,
    getApiKey: async () => API_KEY,
    getReceiptSecret: async () => "test-receipt-secret",
    getRuntime: async () => runtime,
  };
}

function testChannels(): ChannelRegistry {
  const adapter: ChannelAdapter = {
    id: "test-weixin",
    version: "1",
    channel: ChannelId.WeixinOfficialAccount,
    publicationType: "article",
    async prepare(contentPackage) {
      return {
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        body: { format: "html", content: "<p>test</p>" },
        assets: [],
      };
    },
    async publish(_prepared, _account, context) {
      return { status: "succeeded", publishedAt: context.now().toISOString() };
    },
  };
  return new ChannelRegistry([
    {
      definition: WEIXIN_CHANNEL_DEFINITION,
      profiles: [WEIXIN_ARTICLE_PROFILE],
      adapters: [adapter],
    },
  ]);
}

export function httpChatbotProfile(): ChatbotProfile {
  const model: ChatClient = {
    async complete(input, context) {
      const latest = [...input.messages]
        .reverse()
        .find((message) => message.role === "user")?.content;
      if (latest?.includes("生成候选")) {
        return {
          content: "候选已经生成，可以继续修改。",
          toolCalls: [
            {
              id: "artifact-http",
              name: "propose_http_artifact",
              arguments: JSON.stringify({ prompt: "HTTP 固定排版要求" }),
            },
          ],
        };
      }
      context?.onEvent?.({ type: "response.started", model: "http-test" });
      context?.onEvent?.({
        type: "response.delta",
        delta: "仅在 SSE 中出现",
        accumulatedCharacters: 10,
      });
      context?.onEvent?.({
        type: "response.completed",
        model: "http-test",
        accumulatedCharacters: 6,
      });
      return { content: "完整回复" };
    },
  };
  return {
    id: "test/http",
    version: "1",
    name: "HTTP ChatBot",
    description: "HTTP 契约测试",
    artifactKinds: ["http-template"],
    initializationSchema: { type: "object" },
    budget: { maxTurns: 8 },
    async validateContext(input) {
      return {
        title: "HTTP 会话",
        subject: {
          kind: "template",
          id: typeof input.subjectId === "string" ? input.subjectId : "",
        },
        context: structuredClone(input),
      };
    },
    async readiness() {
      return { ready: true, missingCapabilities: [] };
    },
    async resolveModel() {
      return model;
    },
    systemPrompt() {
      return "正常对话并按需生成候选";
    },
    async tools() {
      return [];
    },
    artifactInterrupt: {
      name: "propose_http_artifact",
      label: "提交测试候选",
      category: "artifact",
      description: "提交候选",
      inputSchema: { type: "object" },
      parse(value) {
        return {
          kind: "http-template",
          schemaVersion: "http-template.v1",
          payload: { prompt: typeof value.prompt === "string" ? value.prompt : "" },
        };
      },
    },
    async preview({ onProgress }) {
      onProgress?.({
        stage: ChatArtifactPreviewStage.LoadingContent,
        label: "正在读取测试内容",
      });
      return {
        content: { html: "<p>content</p>" },
        coverage: { html: "<p>coverage</p>" },
      };
    },
    async confirm() {
      return {
        entityId: "template-http",
        entityVersionId: "template-version-http",
        result: {
          templateId: "template-http",
          versionId: "template-version-http",
        } as JsonObject,
      };
    },
  };
}
