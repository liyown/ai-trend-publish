import { expect, test } from "vitest";
import {
  ChannelId,
  type ChannelAccount,
  type ContentPlan,
  type PublicConnection,
  type PublicConnectorDefinition,
  type Source,
} from "@trendpublish/contracts";
import type { JobRecord, RunRecord } from "#runtime";
import type { ApplicationRuntime } from "../application/runtime.ts";
import {
  buildHealthReport,
  hostMatchesNoProxy,
  isLanHostname,
  readProxyEnvironment,
  type HealthCheck,
  type HealthReport,
} from "./health-report.ts";

const NOW = new Date("2026-08-04T12:00:00.000Z");

interface MockData {
  sources?: Source[];
  contentPlans?: ContentPlan[];
  channelAccounts?: ChannelAccount[];
  jobs?: JobRecord[];
  runs?: RunRecord[];
  connections?: PublicConnection[];
  definitions?: PublicConnectorDefinition[];
  failDatabase?: boolean;
}

function mockRuntime(data: MockData = {}): ApplicationRuntime {
  return {
    workspace: {
      async ensureSchema() {},
      async list(kind: string) {
        if (data.failDatabase) throw new Error("SQLITE_BUSY: database is locked");
        if (kind === "source") return data.sources ?? [];
        if (kind === "content-plan") return data.contentPlans ?? [];
        if (kind === "channel-account") return data.channelAccounts ?? [];
        return [];
      },
    },
    jobs: { list: async () => data.jobs ?? [] },
    runs: { store: { listRuns: async () => data.runs ?? [] } },
    connectionManager: {
      list: async () => data.connections ?? [],
      definitions: () => data.definitions ?? [],
    },
    objects: {},
  } as unknown as ApplicationRuntime;
}

function checkById(report: HealthReport, id: string): HealthCheck {
  const check = report.checks.find((item) => item.id === id);
  expect(check, `missing check ${id}`).toBeDefined();
  return check!;
}

test("healthy workspace report contains all core checks and ok summary", async () => {
  const report = await buildHealthReport(mockRuntime(), {
    now: () => NOW,
    env: {},
    mode: "local",
    version: "4.1.2",
    nodeVersion: "v24.4.0",
    config: {
      database: { sqlitePath: "data/test.sqlite3" },
      objectStorage: { mode: "local", local: { path: "data/objects" } },
    },
  });

  expect(report.ok).toBe(true);
  expect(report.generatedAt).toBe(NOW.toISOString());
  expect(report.summary).toEqual({
    total: report.checks.length,
    ok: report.checks.length,
    warning: 0,
    error: 0,
  });
  for (const id of [
    "runtime",
    "database",
    "storage",
    "server",
    "connections.credentials",
    "connections.disabled",
    "connections.references",
    "models.tool_calling",
    "models.context_window",
    "sources.health",
    "sources.alerts",
    "jobs.recent",
    "proxy",
    "proxy.no_proxy",
  ]) {
    expect(checkById(report, id).severity).toBe("ok");
  }
  expect(checkById(report, "storage").detail).toContain("data/objects");
  expect(checkById(report, "server").detail).toContain("4.1.2");
  expect(checkById(report, "server").detail).toContain("v24.4.0");
  expect(checkById(report, "database").detail).toContain("data/test.sqlite3");
});

test("report surfaces credential, reference, model, source, job and proxy issues with suggestions", async () => {
  const definitions: PublicConnectorDefinition[] = [
    {
      id: "openai-compatible",
      version: 1,
      displayName: "OpenAI Compatible",
      description: "model",
      category: "model",
      capabilities: ["chat"],
      fields: [
        {
          key: "contextWindowTokens",
          location: "settings",
          label: "上下文窗口",
          input: "number",
          required: false,
        },
        {
          key: "apiKey",
          location: "credentials",
          label: "API Key",
          input: "password",
          required: true,
        },
      ],
      requestOverrides: false,
      settingsSchema: {},
      credentialsSchema: {},
    },
    {
      id: "channel-connector",
      version: 1,
      displayName: "渠道连接",
      description: "channel",
      category: "channel",
      capabilities: ["publish"],
      fields: [
        {
          key: "appSecret",
          location: "credentials",
          label: "App Secret",
          input: "password",
          required: true,
        },
      ],
      requestOverrides: false,
      settingsSchema: {},
      credentialsSchema: {},
    },
  ];
  const modelConnection: PublicConnection = {
    id: "model-1",
    connectorId: "openai-compatible",
    connectorVersion: 1,
    name: "本地模型",
    enabled: true,
    settings: {
      baseUrl: "http://192.168.1.20:8000/v1",
      nativeToolCalling: false,
    },
    metadata: {},
    revision: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    credentialState: { apiKey: false },
  };
  const disabledConnection: PublicConnection = {
    id: "conn-disabled",
    connectorId: "channel-connector",
    connectorVersion: 1,
    name: "已停用渠道",
    enabled: false,
    settings: {},
    metadata: {},
    revision: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    credentialState: { appSecret: false },
  };
  const plan = {
    id: "plan-1",
    revision: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    name: "每日简报",
    enabled: true,
    identityId: "identity-1",
    knowledgeBaseIds: [],
    sourceIds: [],
    sourceTags: [],
    connections: { chat: "model-1" },
    agent: {
      modelConnectionId: "conn-disabled",
      strategyId: "daily-brief",
      toolConnectionIds: ["missing-connection"],
    },
    publishing: { destinations: [] },
  } as unknown as ContentPlan;
  const account = {
    id: "account-1",
    revision: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    name: "主号",
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    connectionId: "conn-disabled",
    settings: {},
  } as ChannelAccount;
  const source = {
    id: "source-1",
    revision: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    name: "故障源",
    enabled: true,
    tags: [],
    priorityWeight: 1,
    kind: "rss",
    config: { url: "https://example.com/feed.xml" },
    health: {
      status: "error",
      consecutiveFailures: 4,
      lastCheckedAt: "2026-08-04T10:00:00.000Z",
      lastError: "upstream 503",
    },
  } as Source;
  const failedJob = {
    id: "job-1",
    type: "article.generate",
    status: "failed",
    input: {},
    createdAt: "2026-08-04T11:00:00.000Z",
    updatedAt: "2026-08-04T11:10:00.000Z",
  } as JobRecord;
  const oldFailedJob = {
    ...failedJob,
    id: "job-old",
    createdAt: "2026-07-01T11:00:00.000Z",
    updatedAt: "2026-07-01T11:10:00.000Z",
  } as JobRecord;
  const needsAttentionRun = {
    id: "run-1",
    kind: "content",
    status: "needs_attention",
    trigger: { kind: "manual" },
    subsequentRunIds: [],
    publicationSummary: {
      total: 0,
      queued: 0,
      running: 0,
      succeeded: 0,
      failed: 0,
      needsAttention: 0,
      cancelled: 0,
    },
    createdAt: "2026-08-04T11:20:00.000Z",
    updatedAt: "2026-08-04T11:30:00.000Z",
  } as RunRecord;

  const report = await buildHealthReport(
    mockRuntime({
      definitions,
      connections: [modelConnection, disabledConnection],
      contentPlans: [plan],
      channelAccounts: [account],
      sources: [source],
      jobs: [failedJob, oldFailedJob],
      runs: [needsAttentionRun],
    }),
    {
      now: () => NOW,
      env: {
        HTTPS_PROXY: "http://proxy-user:proxy-pass@proxy.local:8080",
        NO_PROXY: "localhost",
      },
      config: {
        objectStorage: { mode: "s3", s3: { bucket: "bucket-a", region: "us-east-1" } },
      },
    },
  );

  expect(report.ok).toBe(true);
  expect(report.summary.warning).toBeGreaterThanOrEqual(8);

  const credentials = checkById(report, "connections.credentials");
  expect(credentials.severity).toBe("warning");
  expect(credentials.detail).toContain("本地模型");
  expect(credentials.detail).toContain("API Key");
  expect(credentials.suggestion).toBeTruthy();

  const disabled = checkById(report, "connections.disabled");
  expect(disabled.severity).toBe("warning");
  expect(disabled.detail).toContain("已停用渠道");
  expect(disabled.detail).toContain("每日简报");
  expect(disabled.detail).toContain("主号");
  expect(disabled.suggestion).toContain("启用");

  const references = checkById(report, "connections.references");
  expect(references.severity).toBe("warning");
  expect(references.detail).toContain("missing-connection");

  const toolCalling = checkById(report, "models.tool_calling");
  expect(toolCalling.severity).toBe("warning");
  expect(toolCalling.detail).toContain("nativeToolCalling 已关闭");
  expect(toolCalling.suggestion).toContain("tool-calling");

  const contextWindow = checkById(report, "models.context_window");
  expect(contextWindow.severity).toBe("warning");
  expect(contextWindow.detail).toContain("contextWindowTokens");
  expect(contextWindow.suggestion).toContain("上下文窗口");

  const sourcesHealth = checkById(report, "sources.health");
  expect(sourcesHealth.severity).toBe("warning");
  expect(sourcesHealth.detail).toContain("故障源");
  expect(sourcesHealth.detail).toContain("连续失败 4 次");
  expect(sourcesHealth.suggestion).toContain("测试拉取");

  const alerts = checkById(report, "sources.alerts");
  expect(alerts.severity).toBe("warning");
  expect(alerts.detail).toContain("故障源");
  expect(alerts.suggestion).toContain("通知");

  const recent = checkById(report, "jobs.recent");
  expect(recent.severity).toBe("warning");
  expect(recent.detail).toContain("Job 1 个");
  expect(recent.detail).toContain("运行 1 次");
  expect(recent.suggestion).toContain("运行记录");

  const proxy = checkById(report, "proxy");
  expect(proxy.severity).toBe("ok");
  expect(proxy.detail).not.toContain("proxy-pass");
  expect(proxy.detail).toContain("proxy.local");

  const noProxy = checkById(report, "proxy.no_proxy");
  expect(noProxy.severity).toBe("warning");
  expect(noProxy.detail).toContain("192.168.1.20");
  expect(noProxy.suggestion).toContain("NO_PROXY");
  expect(noProxy.suggestion).toContain("192.168.1.20");

  for (const check of report.checks.filter((item) => item.severity !== "ok")) {
    expect(check.suggestion, `${check.id} should include a suggestion`).toBeTruthy();
  }
});

test("report ignores LAN model baseUrl when it is covered by NO_PROXY", async () => {
  const definitions: PublicConnectorDefinition[] = [
    {
      id: "openai-compatible",
      version: 1,
      displayName: "OpenAI Compatible",
      description: "model",
      category: "model",
      capabilities: ["chat", "tool-calling"],
      fields: [],
      requestOverrides: false,
      settingsSchema: {},
      credentialsSchema: {},
    },
  ];
  const connection: PublicConnection = {
    id: "model-local",
    connectorId: "openai-compatible",
    connectorVersion: 1,
    name: "内网模型",
    enabled: true,
    settings: { baseUrl: "http://10.0.0.8:11434/v1" },
    metadata: {},
    revision: 1,
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    credentialState: {},
  };
  const report = await buildHealthReport(mockRuntime({ definitions, connections: [connection] }), {
    now: () => NOW,
    env: { HTTPS_PROXY: "http://proxy.local:8080", NO_PROXY: "10.0.0.0/8,localhost" },
  });
  expect(checkById(report, "proxy.no_proxy").severity).toBe("ok");
  expect(checkById(report, "proxy.no_proxy").detail).toContain("NO_PROXY");
});

test("report returns an error when config or database is unavailable", async () => {
  const configFailure = await buildHealthReport(mockRuntime(), {
    now: () => NOW,
    env: {},
    configError: "S3 对象存储缺少 bucket 配置",
  });
  expect(configFailure.ok).toBe(false);
  const storage = checkById(configFailure, "storage");
  expect(storage.severity).toBe("error");
  expect(storage.detail).toContain("S3 对象存储缺少 bucket 配置");
  expect(storage.suggestion).toContain(".env");

  const databaseFailure = await buildHealthReport(mockRuntime({ failDatabase: true }), {
    now: () => NOW,
    env: {},
  });
  expect(databaseFailure.ok).toBe(false);
  const database = checkById(databaseFailure, "database");
  expect(database.severity).toBe("error");
  expect(database.detail).toContain("SQLITE_BUSY");
  expect(database.suggestion).toContain("doctor");
});

test("report warns on outdated Node runtime and S3 config without bucket", async () => {
  const report = await buildHealthReport(mockRuntime(), {
    now: () => NOW,
    env: {},
    nodeVersion: "v20.11.0",
    config: { objectStorage: { mode: "s3", s3: { bucket: "", region: "" } } },
  });
  expect(checkById(report, "server").severity).toBe("warning");
  expect(checkById(report, "server").suggestion).toContain("Node");
  expect(checkById(report, "storage").severity).toBe("error");
  expect(report.ok).toBe(false);
});

test("proxy helpers detect LAN hosts and NO_PROXY patterns", () => {
  expect(readProxyEnvironment({ HTTPS_PROXY: "http://proxy:8080" })).toEqual({
    configured: true,
    httpsProxy: "http://proxy:8080",
  });
  expect(readProxyEnvironment({ ALL_PROXY: "socks5://proxy:1080" })).toEqual({
    configured: true,
    httpProxy: "socks5://proxy:1080",
    httpsProxy: "socks5://proxy:1080",
  });
  expect(readProxyEnvironment({})).toEqual({ configured: false });

  expect(isLanHostname("localhost")).toBe(true);
  expect(isLanHostname("127.0.0.1")).toBe(true);
  expect(isLanHostname("192.168.1.10")).toBe(true);
  expect(isLanHostname("172.16.0.5")).toBe(true);
  expect(isLanHostname("10.1.2.3")).toBe(true);
  expect(isLanHostname("::1")).toBe(true);
  expect(isLanHostname("model.internal")).toBe(true);
  expect(isLanHostname("api.openai.com")).toBe(false);
  expect(isLanHostname("172.32.0.5")).toBe(false);

  expect(hostMatchesNoProxy("192.168.1.20", "localhost,192.168.0.0/16")).toBe(true);
  expect(hostMatchesNoProxy("api.local", ".local")).toBe(true);
  expect(hostMatchesNoProxy("api.example.com", "example.com")).toBe(true);
  expect(hostMatchesNoProxy("notexample.com", "example.com")).toBe(false);
  expect(hostMatchesNoProxy("localhost", "*")).toBe(true);
  expect(hostMatchesNoProxy("localhost", undefined)).toBe(false);
  expect(hostMatchesNoProxy("10.0.0.5", "10.0.0.5:8080")).toBe(true);
});
