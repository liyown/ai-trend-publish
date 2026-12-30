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
  PublicationSchedule,
  Source,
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
  publicationSchedules,
  publications,
  reviewRequests,
  sources,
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

export function toSource(row: typeof sources.$inferSelect): Source {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    kind: row.kind,
    tags: row.tags ?? [],
    priorityWeight: Number((row.priorityWeight / 1000).toFixed(2)),
    config: row.config,
    ...(row.filters ? { filters: row.filters } : {}),
    ...(row.health ? { health: row.health } : {}),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }) as Source;
}

export function toContentPlan(row: typeof contentPlans.$inferSelect): ContentPlan {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    identityId: row.identityId,
    knowledgeBaseIds: row.knowledgeBaseIds,
    sourceIds: row.sourceIds ?? [],
    sourceTags: row.sourceTags ?? [],
    emptySignalPolicy: row.emptySignalPolicy ?? "skip",
    connections: row.connections,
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

export function toPublicationSchedule(
  row: typeof publicationSchedules.$inferSelect,
): PublicationSchedule {
  return structuredClone({
    id: row.id,
    name: row.name,
    packageId: row.packageId,
    ...(row.packageTitle ? { packageTitle: row.packageTitle } : {}),
    destinations: row.destinations,
    scheduledFor: row.scheduledFor,
    status: row.status,
    requireApproval: row.requireApproval,
    ...(row.note ? { note: row.note } : {}),
    ...(row.decision ? { decision: row.decision } : {}),
    ...(row.dispatchedAt ? { dispatchedAt: row.dispatchedAt } : {}),
    ...(row.runId ? { runId: row.runId } : {}),
    ...(row.jobId ? { jobId: row.jobId } : {}),
    ...(row.error ? { error: row.error } : {}),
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
    ...(row.samples?.length ? { samples: row.samples } : {}),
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
