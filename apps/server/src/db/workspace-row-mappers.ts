import type {
  Automation,
  ChannelAccount,
  ChannelPublicationTemplate,
  ChannelTemplateBuildRecord,
  ChannelTemplateVersion,
  ContentIdentity,
  ContentPlan,
  KnowledgeBase,
  KnowledgeDocument,
  SourceCollection,
  SourceItem,
  StoredContentPackage,
  StoredPublication,
  StoredReviewRequest,
  WritingStyle,
} from "@trendpublish/contracts";
import {
  automations,
  channelAccounts,
  channelTemplateBuilds,
  channelTemplates,
  channelTemplateVersions,
  contentPackages,
  contentPlans,
  identities,
  knowledgeBases,
  knowledgeDocuments,
  publications,
  reviewRequests,
  sourceCollections,
  sourceItems,
  writingStyles,
} from "./schema.ts";

export function toIdentity(row: typeof identities.$inferSelect): ContentIdentity {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    positioning: row.positioning,
    audience: row.audience,
    tone: row.tone,
    forbiddenTopics: row.forbiddenTopics,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toKnowledgeBase(
  row: typeof knowledgeBases.$inferSelect,
  docs: Array<typeof knowledgeDocuments.$inferSelect>,
): KnowledgeBase {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    documents: docs.map((doc): KnowledgeDocument => ({
      id: doc.id,
      title: doc.title,
      content: doc.content,
      ...(doc.fileName ? { fileName: doc.fileName } : {}),
      ...(doc.mediaType ? { mediaType: doc.mediaType } : {}),
    })),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toSourceCollection(
  row: typeof sourceCollections.$inferSelect,
  items: Array<typeof sourceItems.$inferSelect>,
): SourceCollection {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    sources: items.map((item): SourceItem => {
      const config = (item.config ?? {}) as Record<string, unknown>;
      if (item.kind === "url") {
        return {
          id: item.id,
          kind: "url",
          enabled: item.enabled,
          ...(item.title ? { title: item.title } : {}),
          url: item.url ?? "",
          ...(typeof config.preferredFetcher === "string" && config.preferredFetcher
            ? { preferredFetcher: config.preferredFetcher }
            : {}),
        };
      }
      if (item.kind === "feed") {
        return {
          id: item.id,
          kind: "feed",
          enabled: item.enabled,
          ...(item.title ? { title: item.title } : {}),
          feedType: (typeof config.feedType === "string" ? config.feedType : "rss") as Extract<
            SourceItem,
            { kind: "feed" }
          >["feedType"],
          target: typeof config.target === "string" ? config.target : "",
          ...(typeof config.limit === "number" ? { limit: config.limit } : {}),
          ...(typeof config.timeRange === "string"
            ? {
                timeRange: config.timeRange as Extract<SourceItem, { kind: "feed" }>["timeRange"],
              }
            : {}),
        };
      }
      return {
        id: item.id,
        kind: "query",
        enabled: item.enabled,
        ...(item.title ? { title: item.title } : {}),
        query: item.query ?? "",
        ...(typeof config.timeRange === "string"
          ? {
              timeRange: config.timeRange as Extract<SourceItem, { kind: "query" }>["timeRange"],
            }
          : {}),
        ...(typeof config.language === "string" && config.language
          ? { language: config.language }
          : {}),
        ...(Array.isArray(config.includeDomains) && config.includeDomains.length > 0
          ? {
              includeDomains: config.includeDomains.filter(
                (d): d is string => typeof d === "string",
              ),
            }
          : {}),
      };
    }),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toContentPlan(row: typeof contentPlans.$inferSelect): ContentPlan {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    identityId: row.identityId,
    knowledgeBaseIds: row.knowledgeBaseIds,
    sourceCollectionIds: row.sourceCollectionIds,
    connections: row.connections,
    ...(row.researchConnections ? { researchConnections: row.researchConnections } : {}),
    ...(row.agent ? { agent: row.agent } : {}),
    publishing: row.publishing,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toChannelAccount(row: typeof channelAccounts.$inferSelect): ChannelAccount {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    channel: row.channel,
    connectionId: row.connectionId,
    ...(row.connectorId ? { connectorId: row.connectorId } : {}),
    settings: row.settings,
    ...(row.credentialState ? { credentialState: row.credentialState } : {}),
    ...(row.publisher ? { publisher: row.publisher } : {}),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toChannelTemplate(
  row: typeof channelTemplates.$inferSelect,
  versions: Array<typeof channelTemplateVersions.$inferSelect>,
): ChannelPublicationTemplate {
  return structuredClone({
    id: row.id,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    enabled: row.enabled,
    channel: row.channel,
    publicationType: row.publicationType,
    templateKind: row.templateKind,
    ...(row.activeVersionId ? { activeVersionId: row.activeVersionId } : {}),
    versions: versions.map((ver): ChannelTemplateVersion => ({
      id: ver.id,
      version: ver.version,
      schemaVersion: ver.schemaVersion,
      checksum: ver.checksum,
      compilerVersion: ver.compilerVersion,
      ...(ver.artifact !== null && ver.artifact !== undefined ? { artifact: ver.artifact } : {}),
      ...(ver.artifactSchemaVersion ? { artifactSchemaVersion: ver.artifactSchemaVersion } : {}),
      ...(ver.profileId ? { profileId: ver.profileId } : {}),
      ...(ver.profileVersion ? { profileVersion: ver.profileVersion } : {}),
      ...(ver.artifactChecksum ? { artifactChecksum: ver.artifactChecksum } : {}),
      source: ver.source,
      createdAt: ver.createdAt,
    })),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toChannelTemplateBuild(
  row: typeof channelTemplateBuilds.$inferSelect,
): ChannelTemplateBuildRecord {
  return structuredClone({
    id: row.id,
    channel: row.channel,
    publicationType: row.publicationType,
    templateKind: row.templateKind,
    status: row.status,
    source: row.source,
    ...(row.contentPackageId ? { contentPackageId: row.contentPackageId } : {}),
    diagnostics: row.diagnostics,
    ...(row.templateId ? { templateId: row.templateId } : {}),
    ...(row.templateVersionId ? { templateVersionId: row.templateVersionId } : {}),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toAutomation(row: typeof automations.$inferSelect): Automation {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    contentPlanId: row.contentPlanId,
    ...(row.instructions ? { instructions: row.instructions } : {}),
    keywords: row.keywords,
    trigger: row.trigger,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toContentPackage(row: typeof contentPackages.$inferSelect): StoredContentPackage {
  return structuredClone({
    id: row.id,
    jobId: row.jobId,
    planId: row.planId,
    contentPackage: row.contentPackage,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toReviewRequest(row: typeof reviewRequests.$inferSelect): StoredReviewRequest {
  return structuredClone({
    id: row.id,
    jobId: row.jobId,
    planId: row.planId,
    status: row.status,
    request: row.request,
    ...(row.resolvedPackageId ? { resolvedPackageId: row.resolvedPackageId } : {}),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toPublication(row: typeof publications.$inferSelect): StoredPublication {
  return structuredClone({
    id: row.id,
    jobId: row.jobId,
    packageId: row.packageId,
    batch: row.batch,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function toWritingStyle(row: typeof writingStyles.$inferSelect): WritingStyle {
  return structuredClone({
    id: row.id,
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    enabled: row.enabled,
    ...(row.channel ? { channel: row.channel } : {}),
    rules: row.rules,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

export function groupBy<T>(items: T[], getKey: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = getKey(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}
