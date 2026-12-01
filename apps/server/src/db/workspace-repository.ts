import { asc, desc, eq } from "drizzle-orm";
import {
  WorkspaceKind,
  type Automation,
  type ChannelAccount,
  type ChannelPublicationTemplate,
  type ChannelTemplateBuildRecord,
  type ChannelTemplateVersion,
  type ContentIdentity,
  type ContentPlan,
  type KnowledgeBase,
  type KnowledgeDocument,
  type SourceCollection,
  type SourceItem,
  type StoredContentPackage,
  type StoredPublication,
  type StoredReviewRequest,
} from "@trendpublish/contracts";
import {
  WorkspaceRevisionConflictError,
  type WorkspaceDocumentKind,
  type WorkspaceDocumentMap,
  type WorkspaceRepository,
} from "#workspace";
import type { SqliteDatabaseHandle } from "./client.ts";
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
} from "./schema.ts";

export class DrizzleWorkspaceRepository implements WorkspaceRepository {
  constructor(private readonly handle: SqliteDatabaseHandle) {}

  ensureSchema(): Promise<void> {
    return this.handle.ensureSchema();
  }

  list<K extends WorkspaceDocumentKind>(kind: K): Promise<WorkspaceDocumentMap[K][]> {
    return Promise.resolve(this.listSync(kind) as WorkspaceDocumentMap[K][]);
  }

  get<K extends WorkspaceDocumentKind>(
    kind: K,
    id: string,
  ): Promise<WorkspaceDocumentMap[K] | null> {
    return Promise.resolve(this.getSync(kind, id) as WorkspaceDocumentMap[K] | null);
  }

  save<K extends WorkspaceDocumentKind>(
    kind: K,
    value: WorkspaceDocumentMap[K],
  ): Promise<WorkspaceDocumentMap[K]> {
    this.handle.db.transaction((tx) => {
      const currentRevision = this.getRevisionSync(kind, value.id, tx);
      if (currentRevision !== null && value.revision <= currentRevision) {
        throw new WorkspaceRevisionConflictError(kind, value.id, currentRevision, value.revision);
      }
      this.upsertSync(kind, value, tx);
    });
    return Promise.resolve(structuredClone(value));
  }

  remove(kind: WorkspaceDocumentKind, id: string): Promise<boolean> {
    const db = this.handle.db;
    let changes = 0;
    switch (kind) {
      case WorkspaceKind.Identity:
        changes = db.delete(identities).where(eq(identities.id, id)).run().changes;
        break;
      case WorkspaceKind.KnowledgeBase:
        changes = db.delete(knowledgeBases).where(eq(knowledgeBases.id, id)).run().changes;
        break;
      case WorkspaceKind.SourceCollection:
        changes = db.delete(sourceCollections).where(eq(sourceCollections.id, id)).run().changes;
        break;
      case WorkspaceKind.ContentPlan:
        changes = db.delete(contentPlans).where(eq(contentPlans.id, id)).run().changes;
        break;
      case WorkspaceKind.ChannelAccount:
        changes = db.delete(channelAccounts).where(eq(channelAccounts.id, id)).run().changes;
        break;
      case WorkspaceKind.ChannelTemplate:
        changes = db.delete(channelTemplates).where(eq(channelTemplates.id, id)).run().changes;
        break;
      case WorkspaceKind.ChannelTemplateBuild:
        changes = db
          .delete(channelTemplateBuilds)
          .where(eq(channelTemplateBuilds.id, id))
          .run().changes;
        break;
      case WorkspaceKind.Automation:
        changes = db.delete(automations).where(eq(automations.id, id)).run().changes;
        break;
      case WorkspaceKind.ContentPackage:
        changes = db.delete(contentPackages).where(eq(contentPackages.id, id)).run().changes;
        break;
      case WorkspaceKind.ReviewRequest:
        changes = db.delete(reviewRequests).where(eq(reviewRequests.id, id)).run().changes;
        break;
      case WorkspaceKind.Publication:
        changes = db.delete(publications).where(eq(publications.id, id)).run().changes;
        break;
    }
    return Promise.resolve(changes > 0);
  }

  private listSync(kind: WorkspaceDocumentKind): unknown[] {
    const db = this.handle.db;
    switch (kind) {
      case WorkspaceKind.Identity:
        return db
          .select()
          .from(identities)
          .orderBy(desc(identities.updatedAt))
          .all()
          .map(toIdentity);
      case WorkspaceKind.KnowledgeBase: {
        const bases = db
          .select()
          .from(knowledgeBases)
          .orderBy(desc(knowledgeBases.updatedAt))
          .all();
        const docs = db
          .select()
          .from(knowledgeDocuments)
          .orderBy(asc(knowledgeDocuments.position))
          .all();
        const byBase = groupBy(docs, (doc) => doc.knowledgeBaseId);
        return bases.map((base) => toKnowledgeBase(base, byBase.get(base.id) ?? []));
      }
      case WorkspaceKind.SourceCollection: {
        const cols = db
          .select()
          .from(sourceCollections)
          .orderBy(desc(sourceCollections.updatedAt))
          .all();
        const items = db.select().from(sourceItems).orderBy(asc(sourceItems.position)).all();
        const byCol = groupBy(items, (item) => item.collectionId);
        return cols.map((col) => toSourceCollection(col, byCol.get(col.id) ?? []));
      }
      case WorkspaceKind.ContentPlan:
        return db
          .select()
          .from(contentPlans)
          .orderBy(desc(contentPlans.updatedAt))
          .all()
          .map(toContentPlan);
      case WorkspaceKind.ChannelAccount:
        return db
          .select()
          .from(channelAccounts)
          .orderBy(desc(channelAccounts.updatedAt))
          .all()
          .map(toChannelAccount);
      case WorkspaceKind.ChannelTemplate: {
        const templates = db
          .select()
          .from(channelTemplates)
          .orderBy(desc(channelTemplates.updatedAt))
          .all();
        const versions = db
          .select()
          .from(channelTemplateVersions)
          .orderBy(asc(channelTemplateVersions.version))
          .all();
        const byTemplate = groupBy(versions, (ver) => ver.templateId);
        return templates.map((tpl) => toChannelTemplate(tpl, byTemplate.get(tpl.id) ?? []));
      }
      case WorkspaceKind.ChannelTemplateBuild:
        return db
          .select()
          .from(channelTemplateBuilds)
          .orderBy(desc(channelTemplateBuilds.updatedAt))
          .all()
          .map(toChannelTemplateBuild);
      case WorkspaceKind.Automation:
        return db
          .select()
          .from(automations)
          .orderBy(desc(automations.updatedAt))
          .all()
          .map(toAutomation);
      case WorkspaceKind.ContentPackage:
        return db
          .select()
          .from(contentPackages)
          .orderBy(desc(contentPackages.updatedAt))
          .all()
          .map(toContentPackage);
      case WorkspaceKind.ReviewRequest:
        return db
          .select()
          .from(reviewRequests)
          .orderBy(desc(reviewRequests.updatedAt))
          .all()
          .map(toReviewRequest);
      case WorkspaceKind.Publication:
        return db
          .select()
          .from(publications)
          .orderBy(desc(publications.updatedAt))
          .all()
          .map(toPublication);
    }
  }

  private getSync(kind: WorkspaceDocumentKind, id: string): unknown {
    const db = this.handle.db;
    switch (kind) {
      case WorkspaceKind.Identity: {
        const row = db.select().from(identities).where(eq(identities.id, id)).get();
        return row ? toIdentity(row) : null;
      }
      case WorkspaceKind.KnowledgeBase: {
        const row = db.select().from(knowledgeBases).where(eq(knowledgeBases.id, id)).get();
        if (!row) return null;
        const docs = db
          .select()
          .from(knowledgeDocuments)
          .where(eq(knowledgeDocuments.knowledgeBaseId, id))
          .orderBy(asc(knowledgeDocuments.position))
          .all();
        return toKnowledgeBase(row, docs);
      }
      case WorkspaceKind.SourceCollection: {
        const row = db.select().from(sourceCollections).where(eq(sourceCollections.id, id)).get();
        if (!row) return null;
        const items = db
          .select()
          .from(sourceItems)
          .where(eq(sourceItems.collectionId, id))
          .orderBy(asc(sourceItems.position))
          .all();
        return toSourceCollection(row, items);
      }
      case WorkspaceKind.ContentPlan: {
        const row = db.select().from(contentPlans).where(eq(contentPlans.id, id)).get();
        return row ? toContentPlan(row) : null;
      }
      case WorkspaceKind.ChannelAccount: {
        const row = db.select().from(channelAccounts).where(eq(channelAccounts.id, id)).get();
        return row ? toChannelAccount(row) : null;
      }
      case WorkspaceKind.ChannelTemplate: {
        const row = db.select().from(channelTemplates).where(eq(channelTemplates.id, id)).get();
        if (!row) return null;
        const versions = db
          .select()
          .from(channelTemplateVersions)
          .where(eq(channelTemplateVersions.templateId, id))
          .orderBy(asc(channelTemplateVersions.version))
          .all();
        return toChannelTemplate(row, versions);
      }
      case WorkspaceKind.ChannelTemplateBuild: {
        const row = db
          .select()
          .from(channelTemplateBuilds)
          .where(eq(channelTemplateBuilds.id, id))
          .get();
        return row ? toChannelTemplateBuild(row) : null;
      }
      case WorkspaceKind.Automation: {
        const row = db.select().from(automations).where(eq(automations.id, id)).get();
        return row ? toAutomation(row) : null;
      }
      case WorkspaceKind.ContentPackage: {
        const row = db.select().from(contentPackages).where(eq(contentPackages.id, id)).get();
        return row ? toContentPackage(row) : null;
      }
      case WorkspaceKind.ReviewRequest: {
        const row = db.select().from(reviewRequests).where(eq(reviewRequests.id, id)).get();
        return row ? toReviewRequest(row) : null;
      }
      case WorkspaceKind.Publication: {
        const row = db.select().from(publications).where(eq(publications.id, id)).get();
        return row ? toPublication(row) : null;
      }
    }
  }

  private getRevisionSync(
    kind: WorkspaceDocumentKind,
    id: string,
    tx: typeof this.handle.db,
  ): number | null {
    switch (kind) {
      case WorkspaceKind.Identity:
        return (
          tx
            .select({ revision: identities.revision })
            .from(identities)
            .where(eq(identities.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.KnowledgeBase:
        return (
          tx
            .select({ revision: knowledgeBases.revision })
            .from(knowledgeBases)
            .where(eq(knowledgeBases.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.SourceCollection:
        return (
          tx
            .select({ revision: sourceCollections.revision })
            .from(sourceCollections)
            .where(eq(sourceCollections.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.ContentPlan:
        return (
          tx
            .select({ revision: contentPlans.revision })
            .from(contentPlans)
            .where(eq(contentPlans.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.ChannelAccount:
        return (
          tx
            .select({ revision: channelAccounts.revision })
            .from(channelAccounts)
            .where(eq(channelAccounts.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.ChannelTemplate:
        return (
          tx
            .select({ revision: channelTemplates.revision })
            .from(channelTemplates)
            .where(eq(channelTemplates.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.ChannelTemplateBuild:
        return (
          tx
            .select({ revision: channelTemplateBuilds.revision })
            .from(channelTemplateBuilds)
            .where(eq(channelTemplateBuilds.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.Automation:
        return (
          tx
            .select({ revision: automations.revision })
            .from(automations)
            .where(eq(automations.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.ContentPackage:
        return (
          tx
            .select({ revision: contentPackages.revision })
            .from(contentPackages)
            .where(eq(contentPackages.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.ReviewRequest:
        return (
          tx
            .select({ revision: reviewRequests.revision })
            .from(reviewRequests)
            .where(eq(reviewRequests.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.Publication:
        return (
          tx
            .select({ revision: publications.revision })
            .from(publications)
            .where(eq(publications.id, id))
            .get()?.revision ?? null
        );
    }
  }

  private upsertSync(
    kind: WorkspaceDocumentKind,
    raw: WorkspaceDocumentMap[WorkspaceDocumentKind],
    tx: typeof this.handle.db,
  ): void {
    switch (kind) {
      case WorkspaceKind.Identity: {
        const value = raw as ContentIdentity;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          positioning: value.positioning,
          audience: value.audience,
          tone: value.tone,
          forbiddenTopics: value.forbiddenTopics,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(identities)
          .values(row)
          .onConflictDoUpdate({ target: identities.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.KnowledgeBase: {
        const value = raw as KnowledgeBase;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(knowledgeBases)
          .values(row)
          .onConflictDoUpdate({ target: knowledgeBases.id, set: row })
          .run();
        tx.delete(knowledgeDocuments).where(eq(knowledgeDocuments.knowledgeBaseId, value.id)).run();
        if (value.documents.length > 0) {
          tx.insert(knowledgeDocuments)
            .values(
              value.documents.map((doc, index) => ({
                id: doc.id,
                knowledgeBaseId: value.id,
                position: index,
                title: doc.title,
                content: doc.content,
                fileName: doc.fileName ?? null,
                mediaType: doc.mediaType ?? null,
              })),
            )
            .run();
        }
        return;
      }
      case WorkspaceKind.SourceCollection: {
        const value = raw as SourceCollection;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(sourceCollections)
          .values(row)
          .onConflictDoUpdate({ target: sourceCollections.id, set: row })
          .run();
        tx.delete(sourceItems).where(eq(sourceItems.collectionId, value.id)).run();
        if (value.sources.length > 0) {
          tx.insert(sourceItems)
            .values(
              value.sources.map((item, index) => ({
                id: item.id,
                collectionId: value.id,
                position: index,
                kind: item.kind,
                title: item.title ?? null,
                enabled: item.enabled,
                url: item.kind === "url" ? item.url : null,
                query: item.kind === "query" ? item.query : null,
              })),
            )
            .run();
        }
        return;
      }
      case WorkspaceKind.ContentPlan: {
        const value = raw as ContentPlan;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          templateId: value.templateId ?? null,
          identityId: value.identityId,
          knowledgeBaseIds: value.knowledgeBaseIds,
          sourceCollectionIds: value.sourceCollectionIds,
          connections: value.connections,
          researchConnections: value.researchConnections ?? null,
          agent: value.agent ?? null,
          publishing: value.publishing,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(contentPlans)
          .values(row)
          .onConflictDoUpdate({ target: contentPlans.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.ChannelAccount: {
        const value = raw as ChannelAccount;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          channel: value.channel,
          connectionId: value.connectionId,
          connectorId: value.connectorId ?? null,
          settings: value.settings,
          credentialState: value.credentialState ?? null,
          publisher: value.publisher ?? null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(channelAccounts)
          .values(row)
          .onConflictDoUpdate({ target: channelAccounts.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.ChannelTemplate: {
        const value = raw as ChannelPublicationTemplate;
        const row = {
          id: value.id,
          name: value.name,
          description: value.description ?? null,
          enabled: value.enabled,
          channel: value.channel,
          publicationType: value.publicationType,
          templateKind: value.templateKind,
          activeVersionId: value.activeVersionId ?? null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(channelTemplates)
          .values(row)
          .onConflictDoUpdate({ target: channelTemplates.id, set: row })
          .run();
        tx.delete(channelTemplateVersions)
          .where(eq(channelTemplateVersions.templateId, value.id))
          .run();
        if (value.versions.length > 0) {
          tx.insert(channelTemplateVersions)
            .values(
              value.versions.map((ver) => ({
                id: ver.id,
                templateId: value.id,
                version: ver.version,
                schemaVersion: ver.schemaVersion,
                checksum: ver.checksum,
                compilerVersion: ver.compilerVersion,
                artifact: ver.artifact ?? null,
                artifactSchemaVersion: ver.artifactSchemaVersion ?? null,
                profileId: ver.profileId ?? null,
                profileVersion: ver.profileVersion ?? null,
                artifactChecksum: ver.artifactChecksum ?? null,
                source: ver.source,
                createdAt: ver.createdAt,
              })),
            )
            .run();
        }
        return;
      }
      case WorkspaceKind.ChannelTemplateBuild: {
        const value = raw as ChannelTemplateBuildRecord;
        const row = {
          id: value.id,
          channel: value.channel,
          publicationType: value.publicationType,
          templateKind: value.templateKind,
          status: value.status,
          source: value.source,
          contentPackageId: value.contentPackageId ?? null,
          diagnostics: value.diagnostics,
          templateId: value.templateId ?? null,
          templateVersionId: value.templateVersionId ?? null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(channelTemplateBuilds)
          .values(row)
          .onConflictDoUpdate({ target: channelTemplateBuilds.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.Automation: {
        const value = raw as Automation;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          contentPlanId: value.contentPlanId,
          instructions: value.instructions ?? null,
          keywords: value.keywords,
          trigger: value.trigger,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(automations)
          .values(row)
          .onConflictDoUpdate({ target: automations.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.ContentPackage: {
        const value = raw as StoredContentPackage;
        const row = {
          id: value.id,
          jobId: value.jobId,
          planId: value.planId,
          contentPackage: value.contentPackage,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(contentPackages)
          .values(row)
          .onConflictDoUpdate({ target: contentPackages.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.ReviewRequest: {
        const value = raw as StoredReviewRequest;
        const row = {
          id: value.id,
          jobId: value.jobId,
          planId: value.planId,
          status: value.status,
          request: value.request,
          resolvedPackageId: value.resolvedPackageId ?? null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(reviewRequests)
          .values(row)
          .onConflictDoUpdate({ target: reviewRequests.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.Publication: {
        const value = raw as StoredPublication;
        const row = {
          id: value.id,
          jobId: value.jobId,
          packageId: value.packageId,
          status: value.batch.status,
          batch: value.batch,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(publications)
          .values(row)
          .onConflictDoUpdate({ target: publications.id, set: row })
          .run();
        return;
      }
    }
  }
}

// ── Row Mappers ──────────────────────────────────────────────────────────────

function toIdentity(row: typeof identities.$inferSelect): ContentIdentity {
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

function toKnowledgeBase(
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

function toSourceCollection(
  row: typeof sourceCollections.$inferSelect,
  items: Array<typeof sourceItems.$inferSelect>,
): SourceCollection {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    sources: items.map((item): SourceItem =>
      item.kind === "url"
        ? {
            id: item.id,
            kind: "url",
            enabled: item.enabled,
            ...(item.title ? { title: item.title } : {}),
            url: item.url ?? "",
          }
        : {
            id: item.id,
            kind: "query",
            enabled: item.enabled,
            ...(item.title ? { title: item.title } : {}),
            query: item.query ?? "",
          },
    ),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}

function toContentPlan(row: typeof contentPlans.$inferSelect): ContentPlan {
  return structuredClone({
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    ...(row.templateId ? { templateId: row.templateId } : {}),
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

function toChannelAccount(row: typeof channelAccounts.$inferSelect): ChannelAccount {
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

function toChannelTemplate(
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

function toChannelTemplateBuild(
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

function toAutomation(row: typeof automations.$inferSelect): Automation {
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

function toContentPackage(row: typeof contentPackages.$inferSelect): StoredContentPackage {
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

function toReviewRequest(row: typeof reviewRequests.$inferSelect): StoredReviewRequest {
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

function toPublication(row: typeof publications.$inferSelect): StoredPublication {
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

function groupBy<T>(items: T[], getKey: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = getKey(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}
