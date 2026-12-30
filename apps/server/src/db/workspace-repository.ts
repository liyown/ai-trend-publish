import { asc, desc, eq } from "drizzle-orm";
import {
  WorkspaceKind,
  type Automation,
  type ChannelAccount,
  type ChannelPublicationTemplate,
  type ChannelTemplateBuildRecord,
  type ContentIdentity,
  type ContentPlan,
  type KnowledgeBase,
  type Source,
  type StoredContentPackage,
  type PublicationSchedule,
  type StoredPublication,
  type StoredReviewRequest,
  type WorkspaceJson,
  type WritingStyle,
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
  publicationSchedules,
  publications,
  reviewRequests,
  sources,
  writingStyles,
} from "./schema.ts";
import {
  groupBy,
  toAutomation,
  toChannelAccount,
  toChannelTemplate,
  toChannelTemplateBuild,
  toContentPackage,
  toContentPlan,
  toIdentity,
  toKnowledgeBase,
  toPublication,
  toPublicationSchedule,
  toReviewRequest,
  toSource,
  toWritingStyle,
} from "./workspace-row-mappers.ts";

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
      case WorkspaceKind.Source:
        changes = db.delete(sources).where(eq(sources.id, id)).run().changes;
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
      case WorkspaceKind.PublicationSchedule:
        changes = db
          .delete(publicationSchedules)
          .where(eq(publicationSchedules.id, id))
          .run().changes;
        break;
      case WorkspaceKind.WritingStyle:
        changes = db.delete(writingStyles).where(eq(writingStyles.id, id)).run().changes;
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
      case WorkspaceKind.Source:
        return db.select().from(sources).orderBy(desc(sources.updatedAt)).all().map(toSource);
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
      case WorkspaceKind.PublicationSchedule:
        return db
          .select()
          .from(publicationSchedules)
          .orderBy(desc(publicationSchedules.updatedAt))
          .all()
          .map(toPublicationSchedule);
      case WorkspaceKind.WritingStyle:
        return db
          .select()
          .from(writingStyles)
          .orderBy(desc(writingStyles.updatedAt))
          .all()
          .map(toWritingStyle);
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
      case WorkspaceKind.Source: {
        const row = db.select().from(sources).where(eq(sources.id, id)).get();
        return row ? toSource(row) : null;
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
      case WorkspaceKind.PublicationSchedule: {
        const row = db
          .select()
          .from(publicationSchedules)
          .where(eq(publicationSchedules.id, id))
          .get();
        return row ? toPublicationSchedule(row) : null;
      }
      case WorkspaceKind.WritingStyle: {
        const row = db.select().from(writingStyles).where(eq(writingStyles.id, id)).get();
        return row ? toWritingStyle(row) : null;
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
      case WorkspaceKind.Source:
        return (
          tx.select({ revision: sources.revision }).from(sources).where(eq(sources.id, id)).get()
            ?.revision ?? null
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
      case WorkspaceKind.PublicationSchedule:
        return (
          tx
            .select({ revision: publicationSchedules.revision })
            .from(publicationSchedules)
            .where(eq(publicationSchedules.id, id))
            .get()?.revision ?? null
        );
      case WorkspaceKind.WritingStyle:
        return (
          tx
            .select({ revision: writingStyles.revision })
            .from(writingStyles)
            .where(eq(writingStyles.id, id))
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
      case WorkspaceKind.Source: {
        const value = raw as Source;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          kind: value.kind,
          tags: value.tags ?? [],
          priorityWeight: Math.round((value.priorityWeight ?? 1) * 1000),
          config: value.config as unknown as Record<string, WorkspaceJson>,
          filters: value.filters ?? null,
          health: value.health ?? null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(sources).values(row).onConflictDoUpdate({ target: sources.id, set: row }).run();
        return;
      }
      case WorkspaceKind.ContentPlan: {
        const value = raw as ContentPlan;
        const row = {
          id: value.id,
          name: value.name,
          enabled: value.enabled,
          identityId: value.identityId,
          knowledgeBaseIds: value.knowledgeBaseIds,
          sourceIds: value.sourceIds ?? [],
          sourceTags: value.sourceTags ?? [],
          emptySignalPolicy: value.emptySignalPolicy ?? "skip",
          connections: value.connections,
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
      case WorkspaceKind.PublicationSchedule: {
        const value = raw as PublicationSchedule;
        const row = {
          id: value.id,
          name: value.name,
          packageId: value.packageId,
          packageTitle: value.packageTitle ?? null,
          destinations: value.destinations,
          scheduledFor: value.scheduledFor,
          status: value.status,
          requireApproval: value.requireApproval,
          note: value.note ?? null,
          decision: value.decision ?? null,
          dispatchedAt: value.dispatchedAt ?? null,
          runId: value.runId ?? null,
          jobId: value.jobId ?? null,
          error: value.error ?? null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(publicationSchedules)
          .values(row)
          .onConflictDoUpdate({ target: publicationSchedules.id, set: row })
          .run();
        return;
      }
      case WorkspaceKind.WritingStyle: {
        const value = raw as WritingStyle;
        const row = {
          id: value.id,
          name: value.name,
          description: value.description ?? null,
          enabled: value.enabled,
          channel: value.channel ?? null,
          rules: value.rules,
          samples: value.samples?.length ? value.samples : null,
          revision: value.revision,
          createdAt: value.createdAt,
          updatedAt: value.updatedAt,
        };
        tx.insert(writingStyles)
          .values(row)
          .onConflictDoUpdate({ target: writingStyles.id, set: row })
          .run();
        return;
      }
    }
  }
}
