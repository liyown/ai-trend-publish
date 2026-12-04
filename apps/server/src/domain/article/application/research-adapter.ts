import type {
  ArticleOperationContext,
  ResearchCandidate,
  ResearchFeedInput,
  ResearchFeedTool,
  ResearchFetchTool,
  ResearchSearchOptions,
  ResearchSearchTool,
  ResearchTool,
} from "../extensions.ts";
import type { MaterialSnapshot } from "../domain.ts";
import {
  SourceFeedCapability,
  SourceFetchCapability,
  SourceSearchCapability,
  type ConnectorClientResolver,
  type PublicConnection,
} from "#connectors";
import type { ExecutorStore } from "#db";
import { fingerprint } from "#runtime";

export type ResearchCapability = "source-search" | "source-feed" | "source-fetch";

export type CandidateAnnotator = (candidates: ResearchCandidate[]) => Promise<ResearchCandidate[]>;

export interface ConnectionResearchAdapterOptions {
  connection: Pick<PublicConnection, "id" | "revision" | "connectorId">;
  capability: ResearchCapability;
  connectors: ConnectorClientResolver;
  annotateCandidates?: CandidateAnnotator;
}

/** Adapts one configured connection to one explicit research capability. */
export class ConnectionResearchAdapter {
  static create(options: ConnectionResearchAdapterOptions): ResearchTool {
    const id = `${options.capability}:${options.connection.id}`;
    const version = String(options.connection.revision);
    if (options.capability === "source-search") {
      return {
        capability: "search",
        id,
        version,
        search: (query, context, searchOptions) => search(options, query, context, searchOptions),
      } satisfies ResearchSearchTool;
    }
    if (options.capability === "source-feed") {
      return {
        capability: "feed",
        id,
        version,
        list: (input, context) => listFeed(options, input, context),
      } satisfies ResearchFeedTool;
    }
    return {
      capability: "fetch",
      id,
      version,
      fetch: (url, context) => fetchSource(options, url, context),
    } satisfies ResearchFetchTool;
  }

  /**
   * Creates a live reverse-capture fetch tool backed by a paired browser extension node.
   * When the extension is offline or times out (30s), falls back gracefully to `fallbackFetch`
   * when provided so writing jobs never hang.
   */
  static createExtensionCaptureTool(options: {
    connection: Pick<PublicConnection, "id" | "revision">;
    executors: ExecutorStore;
    fallbackFetch?: ResearchFetchTool;
    timeoutMs?: number;
  }): ResearchFetchTool {
    return {
      capability: "fetch",
      id: `extension-capture:${options.connection.id}`,
      version: String(options.connection.revision),
      async fetch(url, context) {
        const status = await options.executors.getExecutorStatus(
          options.connection.id,
          context.now(),
        );
        if (!status?.online) {
          if (options.fallbackFetch) {
            return await options.fallbackFetch.fetch(url, context);
          }
          throw new Error(
            `浏览器扩展节点（${options.connection.id}）当前离线，无法抓取需登录页面：${url}`,
          );
        }
        const capture = await options.executors.enqueueCapture({
          executorConnectionId: options.connection.id,
          url,
          jobId: context.task.jobId,
          now: context.now(),
        });
        const finished = await options.executors.waitForCapture(
          capture.id,
          options.timeoutMs ?? 30_000,
          context.signal,
        );
        if (!finished || finished.status !== "succeeded" || !finished.result) {
          if (options.fallbackFetch) {
            return await options.fallbackFetch.fetch(url, context);
          }
          throw new Error(
            finished?.error ||
              `等待浏览器扩展抓取 ${url} 超时（30 秒内未返回结果），请确认浏览器处于打开状态`,
          );
        }
        const captured = finished.result;
        const retrievedAt = context.now().toISOString();
        const contentHash = await fingerprint({
          content: captured.content,
          url: captured.url,
          title: captured.title,
        });
        return [
          {
            id: `material:ext-capture:${capture.id}`,
            mediaType: "webpage",
            title: captured.title || url,
            sourceUrl: captured.url || url,
            content: captured.content,
            publishedAt: captured.publishedAt,
            author: captured.author,
            sourceName: captured.siteName || "browser-extension",
            retrievedAt,
            contentHash,
            snapshotRef: `extension-capture:${options.connection.id}:${capture.id}`,
            metadata: {
              connectionId: options.connection.id,
              connectorId: "browser-extension",
              captureId: capture.id,
            },
          },
        ];
      },
    };
  }
}

async function search(
  options: ConnectionResearchAdapterOptions,
  query: string,
  context: ArticleOperationContext,
  searchOptions?: ResearchSearchOptions,
): Promise<ResearchCandidate[]> {
  const client = await options.connectors.get(options.connection.id, SourceSearchCapability);
  const candidates = await client.search(
    {
      query,
      ...(searchOptions?.limit ? { limit: searchOptions.limit } : {}),
      ...(searchOptions?.timeRange ? { timeRange: searchOptions.timeRange } : {}),
      ...(searchOptions?.language ? { language: searchOptions.language } : {}),
      ...(searchOptions?.includeDomains?.length
        ? { includeDomains: searchOptions.includeDomains }
        : {}),
    },
    { signal: context.signal, traceId: context.task.jobId, taskId: context.task.taskId },
  );
  return options.annotateCandidates ? await options.annotateCandidates(candidates) : candidates;
}

async function listFeed(
  options: ConnectionResearchAdapterOptions,
  input: ResearchFeedInput,
  context: ArticleOperationContext,
): Promise<ResearchCandidate[]> {
  const client = await options.connectors.get(options.connection.id, SourceFeedCapability);
  const candidates = await client.list(input, {
    signal: context.signal,
    traceId: context.task.jobId,
    taskId: context.task.taskId,
  });
  return options.annotateCandidates ? await options.annotateCandidates(candidates) : candidates;
}

async function fetchSource(
  options: ConnectionResearchAdapterOptions,
  url: string,
  context: ArticleOperationContext,
): Promise<MaterialSnapshot[]> {
  const connection = options.connection;
  const client = await options.connectors.get(connection.id, SourceFetchCapability);
  const documents = await client.fetch(url, {
    signal: context.signal,
    traceId: context.task.jobId,
    taskId: context.task.taskId,
  });
  return await Promise.all(
    documents.map(async (document, index): Promise<MaterialSnapshot> => {
      const retrievedAt = context.now().toISOString();
      const contentHash = await fingerprint({
        content: document.content,
        transcript: document.transcript,
        url: document.url,
        title: document.title,
      });
      return {
        id: `material:${connection.id}:${document.id || index}`,
        mediaType: document.mediaType ?? "webpage",
        title: document.title,
        sourceUrl: document.url,
        content: document.content,
        transcript: document.transcript,
        durationMs: document.durationMs,
        publishedAt: document.publishedAt,
        author: document.author,
        sourceName: document.sourceName,
        retrievedAt,
        contentHash,
        snapshotRef: `connector:${connection.id}:${document.id || index}`,
        metadata: {
          connectionId: connection.id,
          connectorId: connection.connectorId,
        },
      };
    }),
  );
}
