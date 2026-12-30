import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type {
  AutomationTrigger,
  ChannelTemplateSourceKind,
  ChannelTemplateVersion,
  ChatArtifact,
  ChatContextCheckpoint,
  ChatEvent,
  ChatSession,
  ChatTurnRecord,
  ContentPackage,
  ContentPlan,
  EmptySignalPolicy,
  ExtensionAccountSlot,
  ExtensionCaptureResult,
  ExtensionCaptureStatus,
  ExtensionDeliveryPayload,
  ExtensionDeliveryStatus,
  ExtensionPlatformSession,
  JobRecord,
  JsonObject,
  PreparedPublication,
  PublicationBatchResult,
  PublicationDestinationSelection,
  PublicationLayoutSelection,
  PublicationScheduleDecision,
  PublicationScheduleStatus,
  PublishReceipt,
  ReviewRequest,
  RunActivity,
  RunRecord,
  RunSession,
  SourceFilters,
  SourceHealth,
  SourceKind,
  SourceSignalOrigin,
  WorkspaceJson,
  WritingStyleRules,
  WritingStyleSample,
  WritingStyleSelection,
} from "@trendpublish/contracts";
import type { RequestOverrides } from "#connectors";
import type { TaskRecord } from "#runtime";

// ── Connections & Credentials ────────────────────────────────────────────────

export const connections = sqliteTable(
  "connections",
  {
    id: text("id").primaryKey(),
    connectorId: text("connector_id").notNull(),
    connectorVersion: integer("connector_version").notNull().default(1),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    settings: text("settings", { mode: "json" }).$type<JsonObject>().notNull(),
    credentialRef: text("credential_ref").notNull(),
    overrides: text("overrides", { mode: "json" }).$type<RequestOverrides>(),
    metadata: text("metadata", { mode: "json" }).$type<JsonObject>().notNull(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_connections_updated").on(table.updatedAt)],
);

export const connectionCredentials = sqliteTable("connection_credentials", {
  credentialRef: text("credential_ref").primaryKey(),
  credentials: text("credentials", { mode: "json" }).$type<JsonObject>().notNull(),
  updatedAt: text("updated_at").notNull(),
});

// ── Content Configuration Entities ───────────────────────────────────────────

export const identities = sqliteTable(
  "identities",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    positioning: text("positioning").notNull(),
    audience: text("audience").notNull(),
    tone: text("tone").notNull(),
    forbiddenTopics: text("forbidden_topics", { mode: "json" }).$type<string[]>().notNull(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_identities_updated").on(table.updatedAt)],
);

export const knowledgeBases = sqliteTable(
  "knowledge_bases",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_knowledge_bases_updated").on(table.updatedAt)],
);

export const knowledgeDocuments = sqliteTable(
  "knowledge_documents",
  {
    id: text("id").notNull(),
    knowledgeBaseId: text("knowledge_base_id")
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    fileName: text("file_name"),
    mediaType: text("media_type"),
  },
  (table) => [
    primaryKey({ columns: [table.knowledgeBaseId, table.id] }),
    index("idx_knowledge_documents_kb").on(table.knowledgeBaseId, table.position),
  ],
);

export const sources = sqliteTable(
  "sources",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    kind: text("kind").$type<SourceKind>().notNull(),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull(),
    priorityWeight: integer("priority_weight_milli").notNull().default(1000),
    config: text("config", { mode: "json" }).$type<Record<string, WorkspaceJson>>().notNull(),
    filters: text("filters", { mode: "json" }).$type<SourceFilters>(),
    health: text("health", { mode: "json" }).$type<SourceHealth>(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_sources_updated").on(table.updatedAt),
    index("idx_sources_kind").on(table.kind),
  ],
);

export const sourceSignals = sqliteTable(
  "source_signals",
  {
    id: text("id").primaryKey(),
    sourceId: text("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    sourceName: text("source_name").notNull(),
    url: text("url").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    urlHash: text("url_hash").notNull(),
    title: text("title").notNull(),
    snippet: text("snippet"),
    content: text("content"),
    author: text("author"),
    publishedAt: text("published_at"),
    score: integer("score"),
    mediaType: text("media_type").$type<"webpage" | "document" | "video" | "audio">(),
    origin: text("origin").$type<SourceSignalOrigin>().notNull(),
    embedding: text("embedding", { mode: "json" }).$type<number[]>(),
    fetchedAt: text("fetched_at").notNull(),
    consumedAt: text("consumed_at"),
  },
  (table) => [
    uniqueIndex("uq_source_signals_source_url").on(table.sourceId, table.urlHash),
    index("idx_source_signals_source_fetched").on(table.sourceId, table.fetchedAt),
  ],
);

export const contentPlans = sqliteTable(
  "content_plans",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    identityId: text("identity_id").notNull(),
    knowledgeBaseIds: text("knowledge_base_ids", { mode: "json" }).$type<string[]>().notNull(),
    sourceIds: text("source_ids", { mode: "json" }).$type<string[]>().notNull(),
    sourceTags: text("source_tags", { mode: "json" }).$type<string[]>().notNull(),
    emptySignalPolicy: text("empty_signal_policy")
      .$type<EmptySignalPolicy>()
      .notNull()
      .default("skip"),
    connections: text("connections", { mode: "json" }).$type<Record<string, string>>().notNull(),
    agent: text("agent", { mode: "json" }).$type<ContentPlan["agent"]>(),
    publishing: text("publishing", { mode: "json" }).$type<ContentPlan["publishing"]>().notNull(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_content_plans_updated").on(table.updatedAt),
    index("idx_content_plans_identity").on(table.identityId),
  ],
);

// ── Publishing & Templates ───────────────────────────────────────────────────

export const channelAccounts = sqliteTable(
  "channel_accounts",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    channel: text("channel").notNull(),
    connectionId: text("connection_id").notNull(),
    connectorId: text("connector_id"),
    settings: text("settings", { mode: "json" }).$type<Record<string, WorkspaceJson>>().notNull(),
    credentialState: text("credential_state", { mode: "json" }).$type<Record<string, boolean>>(),
    publisher: text("publisher", { mode: "json" }).$type<{
      toolConnectionIds: string[];
      layouts?: Record<string, PublicationLayoutSelection>;
      writingStyles?: Record<string, WritingStyleSelection>;
    }>(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_channel_accounts_updated").on(table.updatedAt),
    index("idx_channel_accounts_channel").on(table.channel),
  ],
);

export const writingStyles = sqliteTable(
  "writing_styles",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    channel: text("channel"),
    rules: text("rules", { mode: "json" }).$type<WritingStyleRules>().notNull(),
    samples: text("samples", { mode: "json" }).$type<WritingStyleSample[]>(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_writing_styles_updated").on(table.updatedAt),
    index("idx_writing_styles_channel").on(table.channel),
  ],
);

export const channelTemplates = sqliteTable(
  "channel_templates",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    description: text("description"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    channel: text("channel").notNull(),
    publicationType: text("publication_type").notNull(),
    templateKind: text("template_kind").notNull(),
    activeVersionId: text("active_version_id"),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_channel_templates_updated").on(table.updatedAt),
    index("idx_channel_templates_channel_type").on(table.channel, table.publicationType),
  ],
);

export const channelTemplateVersions = sqliteTable(
  "channel_template_versions",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => channelTemplates.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    schemaVersion: text("schema_version").notNull(),
    checksum: text("checksum").notNull(),
    compilerVersion: text("compiler_version").notNull(),
    artifact: text("artifact", { mode: "json" }).$type<WorkspaceJson>(),
    artifactSchemaVersion: text("artifact_schema_version"),
    profileId: text("profile_id"),
    profileVersion: text("profile_version"),
    artifactChecksum: text("artifact_checksum"),
    source: text("source", { mode: "json" }).$type<ChannelTemplateVersion["source"]>().notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [index("idx_channel_template_versions_template").on(table.templateId, table.version)],
);

export const channelTemplateBuilds = sqliteTable(
  "channel_template_builds",
  {
    id: text("id").primaryKey(),
    channel: text("channel").notNull(),
    publicationType: text("publication_type").notNull(),
    templateKind: text("template_kind").notNull(),
    status: text("status").$type<"draft" | "validated" | "failed" | "saved">().notNull(),
    source: text("source").$type<ChannelTemplateSourceKind>().notNull(),
    contentPackageId: text("content_package_id"),
    diagnostics: text("diagnostics", { mode: "json" })
      .$type<Array<{ pointer: string; message: string }>>()
      .notNull(),
    templateId: text("template_id"),
    templateVersionId: text("template_version_id"),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_channel_template_builds_updated").on(table.updatedAt)],
);

export const automations = sqliteTable(
  "automations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    contentPlanId: text("content_plan_id").notNull(),
    instructions: text("instructions"),
    keywords: text("keywords", { mode: "json" }).$type<string[]>().notNull(),
    trigger: text("trigger", { mode: "json" }).$type<AutomationTrigger>().notNull(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_automations_updated").on(table.updatedAt),
    index("idx_automations_plan").on(table.contentPlanId),
  ],
);

export const contentPackages = sqliteTable(
  "content_packages",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id").notNull(),
    planId: text("plan_id").notNull(),
    contentPackage: text("content_package", { mode: "json" }).$type<ContentPackage>().notNull(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_content_packages_updated").on(table.updatedAt),
    index("idx_content_packages_plan").on(table.planId),
    index("idx_content_packages_job").on(table.jobId),
  ],
);

export const reviewRequests = sqliteTable(
  "review_requests",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id").notNull(),
    planId: text("plan_id").notNull(),
    status: text("status").$type<"open" | "resolved" | "dismissed">().notNull(),
    request: text("request", { mode: "json" }).$type<ReviewRequest>().notNull(),
    resolvedPackageId: text("resolved_package_id"),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_review_requests_updated").on(table.updatedAt)],
);

export const publications = sqliteTable(
  "publications",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id").notNull(),
    packageId: text("package_id").notNull(),
    status: text("status").notNull(),
    batch: text("batch", { mode: "json" }).$type<PublicationBatchResult>().notNull(),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_publications_updated").on(table.updatedAt),
    index("idx_publications_package").on(table.packageId),
  ],
);

export const publicationSchedules = sqliteTable(
  "publication_schedules",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    packageId: text("package_id").notNull(),
    packageTitle: text("package_title"),
    destinations: text("destinations", { mode: "json" })
      .$type<PublicationDestinationSelection[]>()
      .notNull(),
    scheduledFor: text("scheduled_for").notNull(),
    status: text("status").$type<PublicationScheduleStatus>().notNull(),
    requireApproval: integer("require_approval", { mode: "boolean" }).notNull().default(true),
    note: text("note"),
    decision: text("decision", { mode: "json" }).$type<PublicationScheduleDecision>(),
    dispatchedAt: text("dispatched_at"),
    runId: text("run_id"),
    jobId: text("job_id"),
    error: text("error"),
    revision: integer("revision").notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_publication_schedules_scheduled").on(table.scheduledFor),
    index("idx_publication_schedules_status").on(table.status),
  ],
);

// ── Runtime Jobs, Tasks & Runs ───────────────────────────────────────────────

export const runtimeJobs = sqliteTable(
  "runtime_jobs",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    status: text("status").notNull(),
    data: text("data", { mode: "json" }).$type<JobRecord>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_runtime_jobs_type_created").on(table.type, table.createdAt)],
);

export const runtimeTasks = sqliteTable(
  "runtime_tasks",
  {
    jobId: text("job_id").notNull(),
    taskId: text("task_id").notNull(),
    status: text("status").notNull(),
    fingerprint: text("fingerprint").notNull(),
    data: text("data", { mode: "json" }).$type<TaskRecord>().notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.jobId, table.taskId] }),
    index("idx_runtime_tasks_job").on(table.jobId, table.updatedAt),
  ],
);

export const runtimeRuns = sqliteTable(
  "runtime_runs",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    planId: text("plan_id"),
    packageId: text("package_id"),
    data: text("data", { mode: "json" }).$type<RunRecord>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_runtime_runs_created").on(table.createdAt),
    index("idx_runtime_runs_plan_created").on(table.planId, table.createdAt),
  ],
);

export const runtimeRunSessions = sqliteTable(
  "runtime_run_sessions",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runtimeRuns.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    destinationId: text("destination_id"),
    data: text("data", { mode: "json" }).$type<RunSession>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [index("idx_runtime_run_sessions_run").on(table.runId, table.createdAt)],
);

export const runtimeRunActivities = sqliteTable(
  "runtime_run_activities",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => runtimeRuns.id, { onDelete: "cascade" }),
    sessionId: text("session_id")
      .notNull()
      .references(() => runtimeRunSessions.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    activityKey: text("activity_key").notNull(),
    kind: text("kind").notNull(),
    status: text("status").notNull(),
    data: text("data", { mode: "json" }).$type<RunActivity>().notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_runtime_run_activities_seq").on(table.runId, table.sequence),
    uniqueIndex("uq_runtime_run_activities_key").on(table.runId, table.activityKey),
    index("idx_runtime_run_activities_session").on(table.runId, table.sessionId, table.sequence),
  ],
);

export const internalSchemaVersions = sqliteTable("internal_schema_versions", {
  name: text("name").primaryKey(),
  version: text("version").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// ── ChatBot Tables ───────────────────────────────────────────────────────────

export const chatSessions = sqliteTable(
  "chat_sessions",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id").notNull(),
    status: text("status").notNull(),
    subjectKind: text("subject_kind").notNull(),
    subjectId: text("subject_id"),
    revision: integer("revision").notNull(),
    data: text("data", { mode: "json" }).$type<ChatSession>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_chat_sessions_profile_updated").on(table.profileId, table.updatedAt),
    index("idx_chat_sessions_subject_updated").on(
      table.subjectKind,
      table.subjectId,
      table.updatedAt,
    ),
  ],
);

export const chatEventSequences = sqliteTable("chat_event_sequences", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => chatSessions.id, { onDelete: "cascade" }),
  lastSequence: integer("last_sequence").notNull(),
});

export const chatEvents = sqliteTable(
  "chat_events",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    type: text("type").notNull(),
    data: text("data", { mode: "json" }).$type<ChatEvent>().notNull(),
    occurredAt: text("occurred_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_chat_events_session_seq").on(table.sessionId, table.sequence),
    index("idx_chat_events_session_sequence").on(table.sessionId, table.sequence),
  ],
);

export const chatArtifacts = sqliteTable(
  "chat_artifacts",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    checksum: text("checksum").notNull(),
    status: text("status").notNull(),
    data: text("data", { mode: "json" }).$type<ChatArtifact>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_chat_artifacts_session_ordinal").on(table.sessionId, table.ordinal),
    uniqueIndex("uq_chat_artifacts_session_checksum").on(table.sessionId, table.checksum),
    index("idx_chat_artifacts_session_ordinal").on(table.sessionId, table.ordinal),
  ],
);

export const chatTurns = sqliteTable(
  "chat_turns",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => chatSessions.id, { onDelete: "cascade" }),
    clientTurnId: text("client_turn_id").notNull(),
    status: text("status").notNull(),
    data: text("data", { mode: "json" }).$type<ChatTurnRecord>().notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [uniqueIndex("uq_chat_turns_session_client").on(table.sessionId, table.clientTurnId)],
);

export const chatContextCheckpoints = sqliteTable("chat_context_checkpoints", {
  sessionId: text("session_id")
    .primaryKey()
    .references(() => chatSessions.id, { onDelete: "cascade" }),
  throughSequence: integer("through_sequence").notNull(),
  data: text("data", { mode: "json" }).$type<ChatContextCheckpoint>().notNull(),
  createdAt: text("created_at").notNull(),
});

// ── Browser Extension Executors & Async Publish Deliveries ──────────────────

export const publishExecutors = sqliteTable("publish_executors", {
  connectionId: text("connection_id").primaryKey(),
  nodeName: text("node_name").notNull(),
  extensionVersion: text("extension_version"),
  platforms: text("platforms", { mode: "json" }).$type<ExtensionPlatformSession[]>().notNull(),
  accounts: text("accounts", { mode: "json" }).$type<ExtensionAccountSlot[]>(),
  lastSeenAt: text("last_seen_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const publishDeliveries = sqliteTable(
  "publish_deliveries",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id").notNull(),
    packageId: text("package_id").notNull(),
    destinationId: text("destination_id").notNull(),
    accountId: text("account_id").notNull(),
    accountName: text("account_name"),
    executorConnectionId: text("executor_connection_id").notNull(),
    channel: text("channel").notNull(),
    publicationType: text("publication_type").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: text("status").$type<ExtensionDeliveryStatus>().notNull(),
    leaseUntil: text("lease_until"),
    payload: text("payload", { mode: "json" }).$type<ExtensionDeliveryPayload>().notNull(),
    prepared: text("prepared", { mode: "json" }).$type<PreparedPublication>().notNull(),
    receipt: text("receipt", { mode: "json" }).$type<PublishReceipt>(),
    error: text("error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_publish_deliveries_idempotency").on(table.idempotencyKey),
    index("idx_publish_deliveries_executor_status").on(
      table.executorConnectionId,
      table.status,
      table.updatedAt,
    ),
    index("idx_publish_deliveries_package_dest").on(table.packageId, table.destinationId),
  ],
);

// ── Cross-Run Source Deduplication Memory & Extension Reverse Captures ───────

export const consumedSources = sqliteTable(
  "consumed_sources",
  {
    id: text("id").primaryKey(),
    scopeKind: text("scope_kind").$type<"identity" | "plan">().notNull(),
    scopeId: text("scope_id").notNull(),
    urlHash: text("url_hash").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    title: text("title"),
    embedding: text("embedding", { mode: "json" }).$type<number[]>(),
    jobId: text("job_id").notNull(),
    packageId: text("package_id").notNull(),
    consumedAt: text("consumed_at").notNull(),
  },
  (table) => [
    uniqueIndex("uq_consumed_sources_scope_url").on(table.scopeKind, table.scopeId, table.urlHash),
    index("idx_consumed_sources_scope_time").on(table.scopeKind, table.scopeId, table.consumedAt),
  ],
);

export const extensionCaptures = sqliteTable(
  "extension_captures",
  {
    id: text("id").primaryKey(),
    executorConnectionId: text("executor_connection_id").notNull(),
    jobId: text("job_id"),
    url: text("url").notNull(),
    status: text("status").$type<ExtensionCaptureStatus>().notNull(),
    result: text("result", { mode: "json" }).$type<ExtensionCaptureResult>(),
    error: text("error"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("idx_extension_captures_executor_status").on(
      table.executorConnectionId,
      table.status,
      table.updatedAt,
    ),
  ],
);
