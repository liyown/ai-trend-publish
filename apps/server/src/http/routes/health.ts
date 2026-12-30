import { Hono } from "hono";
import { WorkspaceKind, type WorkspaceSnapshot } from "@trendpublish/contracts";
import { CONTENT_STRATEGIES } from "#article/application";
import { listAllWritingStyles } from "#publishing";
import { getAppConfig, type ResolvedTrendPublishConfig } from "#shared/config";
import { buildHealthReport, type HealthReportConfigSnapshot } from "../../ops/health-report.ts";
import { factory, type AppVariables } from "../deps.ts";

const health = factory.createHandlers(async (c) => {
  try {
    const runtime = await c.var.deps.getRuntime();
    await runtime.workspace.ensureSchema();
    return c.json({
      ok: true,
      mode: c.var.deps.mode,
      timestamp: new Date().toISOString(),
      checks: {
        runtime: { ok: true, detail: "application runtime ready" },
        storage: { ok: true, detail: "workspace, connections, jobs and task checkpoints ready" },
      },
    });
  } catch (error) {
    return c.json(
      {
        ok: false,
        mode: c.var.deps.mode,
        timestamp: new Date().toISOString(),
        checks: {
          runtime: { ok: false, detail: error instanceof Error ? error.message : String(error) },
        },
      },
      500,
    );
  }
});

const healthReport = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  let config: HealthReportConfigSnapshot | undefined;
  let configError: string | undefined;
  try {
    config = toHealthConfigSnapshot(getAppConfig());
  } catch (error) {
    configError = error instanceof Error ? error.message : String(error);
  }
  const report = await buildHealthReport(runtime, {
    mode: c.var.deps.mode,
    env: process.env,
    config,
    configError,
  });
  c.header("Cache-Control", "no-store");
  return c.json(report);
});

const metrics = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  c.header("Cache-Control", "no-store");
  return c.json(runtime.metrics.snapshot());
});

function toHealthConfigSnapshot(config: ResolvedTrendPublishConfig): HealthReportConfigSnapshot {
  return {
    database: { sqlitePath: config.database.sqlitePath },
    objectStorage: {
      mode: config.objectStorage.mode,
      local: { path: config.objectStorage.local.path },
      s3: {
        bucket: config.objectStorage.s3.bucket,
        region: config.objectStorage.s3.region,
        endpoint: config.objectStorage.s3.endpoint,
        prefix: config.objectStorage.s3.prefix,
      },
    },
  };
}

const workspace = factory.createHandlers(async (c) => {
  const runtime = await c.var.deps.getRuntime();
  const [
    automations,
    identities,
    knowledgeBases,
    sources,
    contentPlans,
    storedChannelAccounts,
    channelTemplates,
    channelTemplateBuilds,
    customWritingStyles,
    publicationSchedules,
    jobs,
    connections,
  ] = await Promise.all([
    runtime.workspace.list(WorkspaceKind.Automation),
    runtime.workspace.list(WorkspaceKind.Identity),
    runtime.workspace.list(WorkspaceKind.KnowledgeBase),
    runtime.workspace.list(WorkspaceKind.Source),
    runtime.workspace.list(WorkspaceKind.ContentPlan),
    runtime.workspace.list(WorkspaceKind.ChannelAccount),
    runtime.workspace.list(WorkspaceKind.ChannelTemplate),
    runtime.workspace.list(WorkspaceKind.ChannelTemplateBuild),
    runtime.workspace.list(WorkspaceKind.WritingStyle),
    runtime.workspace.list(WorkspaceKind.PublicationSchedule),
    runtime.jobs.list(undefined, 100),
    runtime.connectionManager.list(),
  ]);
  const channelAccounts = await Promise.all(
    storedChannelAccounts.map(async (account) => {
      const connection = connections.find((item) => item.id === account.connectionId);
      return {
        ...account,
        enabled: account.enabled !== false && Boolean(connection?.enabled),
        settings: connection?.settings ?? account.settings,
        connectorId: connection?.connectorId ?? account.connectorId,
        credentialState: connection?.credentialState ?? account.credentialState,
      };
    }),
  );
  const workspaceSnapshot: WorkspaceSnapshot = {
    generatedAt: new Date().toISOString(),
    mode: c.var.deps.mode,
    automations,
    identities,
    knowledgeBases,
    sources,
    contentPlans,
    channelAccounts,
    contentPackages: [],
    reviewRequests: [],
    publications: [],
    publicationSchedules,
    channelTemplates,
    channelTemplateBuilds,
    writingStyles: listAllWritingStyles(customWritingStyles),
    jobs,
    connections: connections.filter(
      (connection) => connection.metadata["managedBy"] !== "channel-account",
    ),
    connectorDefinitions: runtime.connectionManager.definitions(),
    contentStrategies: CONTENT_STRATEGIES.map((strategy) => strategy.definition),
    channelDefinitions: runtime.channels.definitions(),
    publicationTypeProfiles: runtime.channels.profileDefinitions(),
  };
  return c.json({ workspace: workspaceSnapshot });
});

export const healthRoutes = new Hono<{ Variables: AppVariables }>()
  .get("/api/health", ...health)
  .get("/api/health/report", ...healthReport)
  .get("/api/metrics", ...metrics)
  .get("/api/workspace", ...workspace);
