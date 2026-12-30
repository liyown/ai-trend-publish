import {
  WorkspaceKind,
  type ChannelAccount,
  type ContentPlan,
  type PublicConnection,
  type PublicConnectorDefinition,
  type Source,
} from "@trendpublish/contracts";
import { JobStatus, RunStatus, type JobRecord, type RunRecord } from "#runtime";
import { redactSensitiveText } from "#shared/utilities";
import type { ApplicationRuntime } from "../application/runtime.ts";
import { SERVER_VERSION } from "../shared/utils/server-version.ts";

export type HealthCheckSeverity = "ok" | "warning" | "error";

export interface HealthCheck {
  id: string;
  severity: HealthCheckSeverity;
  title: string;
  detail: string;
  suggestion?: string;
}

export interface HealthReportSummary {
  total: number;
  ok: number;
  warning: number;
  error: number;
}

export interface HealthReport {
  ok: boolean;
  generatedAt: string;
  checks: HealthCheck[];
  summary: HealthReportSummary;
}

export interface HealthStorageConfigSnapshot {
  mode?: "local" | "s3";
  local?: { path?: string };
  s3?: { bucket?: string; region?: string; endpoint?: string; prefix?: string };
}

export interface HealthReportConfigSnapshot {
  database?: { sqlitePath?: string };
  objectStorage?: HealthStorageConfigSnapshot;
}

export interface HealthReportStorageOverride {
  mode?: "local" | "s3";
  path?: string;
  bucket?: string;
  region?: string;
  endpoint?: string;
  prefix?: string;
}

export interface HealthReportDeps {
  now?: () => Date;
  env?: Record<string, string | undefined>;
  mode?: string;
  config?: HealthReportConfigSnapshot | null;
  configError?: string;
  version?: string;
  nodeVersion?: string;
  storage?: HealthReportStorageOverride | null;
}

const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;
const SOURCE_ALERT_FAILURE_THRESHOLD = 3;
const MAX_LISTED_ITEMS = 5;
const MAX_ERROR_SNIPPET = 120;
const MINIMUM_NODE_MAJOR = 24;

interface GatheredHealthData {
  sources: Source[];
  contentPlans: ContentPlan[];
  channelAccounts: ChannelAccount[];
  jobs: JobRecord[];
  runs: RunRecord[];
  connections: PublicConnection[];
  definitions: PublicConnectorDefinition[];
}

/**
 * One-click workspace health report. Performs only read-only inspection (plus an idempotent schema
 * check), never leaks credentials, and turns detected configuration or runtime issues into
 * actionable Chinese suggestions.
 */
export async function buildHealthReport(
  runtime: ApplicationRuntime,
  deps: HealthReportDeps = {},
): Promise<HealthReport> {
  const now = deps.now ?? (() => new Date());
  const generatedAt = now().toISOString();
  const env = deps.env ?? process.env;
  const mode = deps.mode ?? "local";
  const checks: HealthCheck[] = [];

  const runtimeReady = isRuntimeReady(runtime);
  checks.push({
    id: "runtime",
    severity: runtimeReady ? "ok" : "error",
    title: "应用运行时",
    detail: runtimeReady
      ? `应用运行时已就绪（模式：${mode}）`
      : "应用运行时未完整初始化（缺少工作区、连接、任务或存储服务）",
    ...(runtimeReady
      ? {}
      : { suggestion: "重新启动服务并查看启动日志，确认本地数据库与对象存储初始化成功。" }),
  });
  checks.push(
    serverCheck(deps.version ?? SERVER_VERSION, deps.nodeVersion ?? process.version, mode),
  );
  checks.push(storageCheck(runtime, deps));

  if (!runtimeReady) return finalize(generatedAt, checks);

  let data: GatheredHealthData;
  try {
    await runtime.workspace.ensureSchema();
    const [sources, contentPlans, channelAccounts, jobs, connections, definitions, runs] =
      await Promise.all([
        runtime.workspace.list(WorkspaceKind.Source),
        runtime.workspace.list(WorkspaceKind.ContentPlan),
        runtime.workspace.list(WorkspaceKind.ChannelAccount),
        runtime.jobs.list(undefined, 500),
        runtime.connectionManager.list(),
        Promise.resolve(runtime.connectionManager.definitions()),
        loadRecentRuns(runtime),
      ]);
    data = { sources, contentPlans, channelAccounts, jobs, runs, connections, definitions };
    checks.push({
      id: "database",
      severity: "ok",
      title: "数据库可用性",
      detail: deps.config?.database?.sqlitePath
        ? `工作区数据库可读写（SQLite：${deps.config.database.sqlitePath}）`
        : "工作区数据库可读写",
    });
  } catch (error) {
    checks.push({
      id: "database",
      severity: "error",
      title: "数据库可用性",
      detail: `无法读取本地数据库：${describeError(error)}`,
      suggestion:
        "检查 TRENDPUBLISH_SQLITE_PATH 指向的数据库文件是否可读写、磁盘空间是否充足，然后运行 pnpm run doctor 复核。",
    });
    return finalize(generatedAt, checks);
  }

  const definitionById = new Map(data.definitions.map((item) => [item.id, item]));
  checks.push(...connectionChecks(data, definitionById));
  checks.push(...modelConnectionChecks(data.connections, definitionById));
  checks.push(...sourceChecks(data.sources));
  checks.push(recentActivityCheck(data.jobs, data.runs, now));
  checks.push(...proxyChecks(env, data.connections, definitionById));

  return finalize(generatedAt, checks);
}

function isRuntimeReady(runtime: ApplicationRuntime | null | undefined): boolean {
  if (!runtime) return false;
  return Boolean(
    runtime.workspace &&
    runtime.connectionManager &&
    runtime.jobs &&
    runtime.runs &&
    runtime.objects,
  );
}

function serverCheck(version: string, nodeVersion: string, mode: string): HealthCheck {
  const major = Number(nodeVersion.replace(/^v/, "").split(".")[0]);
  const outdated = Number.isFinite(major) && major > 0 && major < MINIMUM_NODE_MAJOR;
  return {
    id: "server",
    severity: outdated ? "warning" : "ok",
    title: "服务版本与 Node 运行时",
    detail: `TrendPublish ${version} · Node ${nodeVersion} · ${process.platform}/${process.arch} · 模式 ${mode}`,
    ...(outdated
      ? {
          suggestion: `项目要求 Node.js ${MINIMUM_NODE_MAJOR} 或更高版本，请升级 Node 运行时并重新安装依赖。`,
        }
      : {}),
  };
}

function storageCheck(runtime: ApplicationRuntime, deps: HealthReportDeps): HealthCheck {
  if (deps.configError) {
    return {
      id: "storage",
      severity: "error",
      title: "对象存储配置",
      detail: `配置加载失败：${deps.configError}`,
      suggestion:
        "检查 .env 中的 TRENDPUBLISH_OBJECT_STORAGE 与 S3_* 配置后重启服务；可运行 pnpm run doctor 复核配置。",
    };
  }
  const configStorage = deps.config?.objectStorage;
  const override = deps.storage;
  const mode = override?.mode ?? configStorage?.mode ?? inferStorageMode(runtime);
  if (mode === "s3") {
    const bucket = override?.bucket?.trim() || configStorage?.s3?.bucket?.trim() || "";
    const region = override?.region?.trim() || configStorage?.s3?.region?.trim() || "";
    const endpoint = override?.endpoint?.trim() || configStorage?.s3?.endpoint?.trim() || "";
    const prefix = override?.prefix?.trim() || configStorage?.s3?.prefix?.trim() || "";
    if (!bucket || !region) {
      return {
        id: "storage",
        severity: "error",
        title: "对象存储",
        detail: "S3 对象存储缺少 bucket 或 region 配置",
        suggestion:
          "在 .env 中配置 S3_BUCKET 与 S3_REGION（以及必要的 S3_ENDPOINT、S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY），或将 TRENDPUBLISH_OBJECT_STORAGE 改为 local。",
      };
    }
    return {
      id: "storage",
      severity: "ok",
      title: "对象存储",
      detail: [
        "S3 模式",
        `bucket=${bucket}`,
        `region=${region}`,
        ...(endpoint ? [`endpoint=${endpoint}`] : []),
        ...(prefix ? [`prefix=${prefix}`] : []),
      ].join(" · "),
    };
  }
  const path = override?.path?.trim() || configStorage?.local?.path?.trim() || "data/objects";
  return {
    id: "storage",
    severity: "ok",
    title: "对象存储",
    detail: `本地目录模式 · ${path}`,
  };
}

async function loadRecentRuns(runtime: ApplicationRuntime): Promise<RunRecord[]> {
  try {
    return await runtime.runs.store.listRuns(undefined, 200);
  } catch {
    return [];
  }
}

function connectionChecks(
  data: GatheredHealthData,
  definitionById: Map<string, PublicConnectorDefinition>,
): HealthCheck[] {
  const checks: HealthCheck[] = [];
  const enabledConnections = data.connections.filter((connection) => connection.enabled);
  const missingCredentials: string[] = [];
  const unknownConnector: string[] = [];
  for (const connection of enabledConnections) {
    const definition = definitionById.get(connection.connectorId);
    if (!definition) {
      unknownConnector.push(`${connection.name}（${connection.connectorId}）`);
      continue;
    }
    const missing = definition.fields
      .filter(
        (field) =>
          field.location === "credentials" &&
          field.required &&
          connection.credentialState[field.key] !== true,
      )
      .map((field) => field.label || field.key);
    if (missing.length) {
      missingCredentials.push(
        `${connection.name}（${definition.displayName}：缺少 ${missing.join("、")}）`,
      );
    }
  }
  if (missingCredentials.length || unknownConnector.length) {
    checks.push({
      id: "connections.credentials",
      severity: "warning",
      title: "连接凭证完整性",
      detail: [
        missingCredentials.length
          ? `以下已启用连接缺少必填凭证：${summarize(missingCredentials)}`
          : "",
        unknownConnector.length
          ? `以下连接引用了未知的 Connector 类型：${summarize(unknownConnector)}`
          : "",
      ]
        .filter(Boolean)
        .join("；"),
      suggestion:
        "前往「设置 → 连接」为这些连接补全必填凭证并点击「测试连接」；暂不使用的连接可以先停用，避免运行时才报错。",
    });
  } else {
    checks.push({
      id: "connections.credentials",
      severity: "ok",
      title: "连接凭证完整性",
      detail: enabledConnections.length
        ? `已检查 ${enabledConnections.length} 个已启用连接，必填凭证齐全`
        : "尚未配置已启用的外部连接",
    });
  }

  const usage = new Map<string, string[]>();
  const addReference = (connectionId: string | undefined, consumer: string) => {
    if (!connectionId) return;
    const existing = usage.get(connectionId);
    if (existing) existing.push(consumer);
    else usage.set(connectionId, [consumer]);
  };
  for (const plan of data.contentPlans) {
    const label = `内容方案「${plan.name}」${plan.enabled === false ? "（已停用）" : ""}`;
    for (const [slot, connectionId] of Object.entries(plan.connections ?? {})) {
      addReference(connectionId, `${label}·${slot}`);
    }
    addReference(plan.agent?.modelConnectionId, `${label}·模型`);
    for (const connectionId of plan.agent?.toolConnectionIds ?? []) {
      addReference(connectionId, `${label}·工具`);
    }
  }
  for (const account of data.channelAccounts) {
    const label = `发布账号「${account.name}」${account.enabled === false ? "（已停用）" : ""}`;
    addReference(account.connectionId, label);
    for (const connectionId of account.publisher?.toolConnectionIds ?? []) {
      addReference(connectionId, `${label}·工具`);
    }
  }

  const connectionById = new Map(data.connections.map((item) => [item.id, item]));
  const disabledUsed: string[] = [];
  const missingReferences: string[] = [];
  for (const [connectionId, consumers] of usage) {
    const connection = connectionById.get(connectionId);
    const uniqueConsumers = [...new Set(consumers)];
    if (!connection) {
      missingReferences.push(`${connectionId}（被 ${summarize(uniqueConsumers, 3)} 引用）`);
      continue;
    }
    if (!connection.enabled) {
      disabledUsed.push(
        `${connection.name}（${connectionId}，被 ${summarize(uniqueConsumers, 3)} 使用）`,
      );
    }
  }
  checks.push(
    disabledUsed.length
      ? {
          id: "connections.disabled",
          severity: "warning",
          title: "已停用连接的引用",
          detail: `以下已停用连接仍被内容方案或发布账号使用：${summarize(disabledUsed)}`,
          suggestion:
            "在「设置 → 连接」启用这些连接，或在内容方案/发布账号中改绑为已启用的连接，否则相关运行会因连接不可用而失败。",
        }
      : {
          id: "connections.disabled",
          severity: "ok",
          title: "已停用连接的引用",
          detail: "内容方案与发布账号引用的连接均处于启用状态",
        },
  );
  checks.push(
    missingReferences.length
      ? {
          id: "connections.references",
          severity: "warning",
          title: "连接引用完整性",
          detail: `以下引用指向不存在的连接：${summarize(missingReferences)}`,
          suggestion: "重新选择有效连接或删除失效引用，避免运行到对应步骤时才因找不到连接而失败。",
        }
      : {
          id: "connections.references",
          severity: "ok",
          title: "连接引用完整性",
          detail: "内容方案与发布账号的连接引用完整",
        },
  );
  return checks;
}

function modelConnectionChecks(
  connections: PublicConnection[],
  definitionById: Map<string, PublicConnectorDefinition>,
): HealthCheck[] {
  const chatConnections = connections.filter((connection) => {
    if (!connection.enabled) return false;
    const definition = definitionById.get(connection.connectorId);
    return Boolean(definition?.capabilities.includes("chat"));
  });
  const toolCallingIssues: string[] = [];
  const contextWindowIssues: string[] = [];
  for (const connection of chatConnections) {
    const definition = definitionById.get(connection.connectorId);
    const connectorName = definition?.displayName ?? connection.connectorId;
    const capabilities = definition?.capabilities ?? [];
    const nativeToolCalling = connection.settings["nativeToolCalling"];
    if (nativeToolCalling === false || !capabilities.includes("tool-calling")) {
      toolCallingIssues.push(
        `${connection.name}（${connectorName}：${
          nativeToolCalling === false ? "nativeToolCalling 已关闭" : "未声明 tool-calling 能力"
        }）`,
      );
    }
    const expectsContextWindow =
      definition?.fields.some((field) => field.key === "contextWindowTokens") ?? false;
    if (expectsContextWindow && !isPositiveNumber(connection.settings["contextWindowTokens"])) {
      contextWindowIssues.push(`${connection.name}（${connectorName}）`);
    }
  }
  return [
    toolCallingIssues.length
      ? {
          id: "models.tool_calling",
          severity: "warning" as const,
          title: "模型原生工具调用",
          detail: `以下已启用对话模型不支持原生工具调用：${summarize(toolCallingIssues)}`,
          suggestion:
            "在「设置 → 连接」改用声明了 tool-calling 能力的模型连接（如 OpenAI Compatible 或 Gemini），并确认未关闭 nativeToolCalling。",
        }
      : {
          id: "models.tool_calling",
          severity: "ok" as const,
          title: "模型原生工具调用",
          detail: chatConnections.length
            ? `已检查 ${chatConnections.length} 个对话模型连接，均支持原生工具调用`
            : "尚未配置已启用的对话模型连接",
        },
    contextWindowIssues.length
      ? {
          id: "models.context_window",
          severity: "warning" as const,
          title: "模型上下文窗口",
          detail: `以下对话模型未填写上下文窗口（contextWindowTokens）：${summarize(contextWindowIssues)}`,
          suggestion:
            "在连接设置中填写模型真实上下文窗口（例如 8192、32768、128000），避免长对话按默认 64000 预算裁剪或超出模型上限。",
        }
      : {
          id: "models.context_window",
          severity: "ok" as const,
          title: "模型上下文窗口",
          detail: chatConnections.length
            ? "已配置的对话模型连接都提供了合理的上下文窗口设置"
            : "尚未配置已启用的对话模型连接",
        },
  ];
}

function sourceChecks(sources: Source[]): HealthCheck[] {
  const enabledSources = sources.filter((source) => source.enabled !== false);
  const unhealthy = enabledSources.filter(
    (source) =>
      Boolean(source.health) &&
      (source.health!.status === "error" || (source.health!.consecutiveFailures ?? 0) > 0),
  );
  const alerts = enabledSources.filter(
    (source) => (source.health?.consecutiveFailures ?? 0) >= SOURCE_ALERT_FAILURE_THRESHOLD,
  );
  const healthCheck: HealthCheck = unhealthy.length
    ? {
        id: "sources.health",
        severity: "warning",
        title: "数据源健康状态",
        detail: `以下数据源近期抓取失败：${summarize(
          unhealthy.map((source) => {
            const health = source.health!;
            const snippet = health.lastError
              ? `：${truncate(redactSensitiveText(health.lastError), MAX_ERROR_SNIPPET)}`
              : "";
            return `${source.name}（${health.status === "error" ? "抓取失败" : "有失败记录"}，连续失败 ${health.consecutiveFailures} 次${snippet}）`;
          }),
        )}`,
        suggestion:
          "在「数据源」页对这些源执行「测试拉取」，检查 URL、网络或代理、登录与反爬限制；需要登录的站点可改用浏览器扩展采集，或暂时停用该源。",
      }
    : {
        id: "sources.health",
        severity: "ok",
        title: "数据源健康状态",
        detail: enabledSources.length
          ? `已启用的 ${enabledSources.length} 个数据源最近没有抓取失败`
          : "尚未配置已启用的数据源",
      };
  const alertCheck: HealthCheck = alerts.length
    ? {
        id: "sources.alerts",
        severity: "warning",
        title: "数据源连续失败告警",
        detail: `以下数据源已达到连续失败告警阈值（≥${SOURCE_ALERT_FAILURE_THRESHOLD} 次）：${summarize(
          alerts.map((source) => {
            const health = source.health!;
            const checked = health.lastCheckedAt ? `，最近检查 ${health.lastCheckedAt}` : "";
            return `${source.name}（连续失败 ${health.consecutiveFailures} 次${checked}）`;
          }),
        )}`,
        suggestion:
          "尽快修复或停用这些数据源，避免自动化任务持续空跑；如需收到告警推送，请在「设置 → 连接」配置通知连接。",
      }
    : {
        id: "sources.alerts",
        severity: "ok",
        title: "数据源连续失败告警",
        detail: "没有达到连续失败告警阈值的数据源",
      };
  return [healthCheck, alertCheck];
}

function recentActivityCheck(jobs: JobRecord[], runs: RunRecord[], now: () => Date): HealthCheck {
  const cutoff = now().getTime() - RECENT_WINDOW_MS;
  const isRecent = (...timestamps: Array<string | undefined>) =>
    timestamps.some((value) => {
      if (!value) return false;
      const time = Date.parse(value);
      return Number.isFinite(time) && time >= cutoff;
    });
  const failedJobs = jobs.filter(
    (job) =>
      (job.status === JobStatus.Failed || job.status === JobStatus.NeedsAttention) &&
      isRecent(job.updatedAt, job.finishedAt, job.createdAt),
  );
  const failedRuns = runs.filter(
    (run) =>
      (run.status === RunStatus.Failed || run.status === RunStatus.NeedsAttention) &&
      isRecent(run.updatedAt, run.finishedAt, run.createdAt),
  );
  if (!failedJobs.length && !failedRuns.length) {
    return {
      id: "jobs.recent",
      severity: "ok",
      title: "最近运行异常",
      detail: "最近 24 小时没有失败或需人工处理的 Job 与运行",
    };
  }
  return {
    id: "jobs.recent",
    severity: "warning",
    title: "最近运行异常",
    detail: `最近 24 小时：失败或需人工处理的 Job ${failedJobs.length} 个，运行 ${failedRuns.length} 次`,
    suggestion:
      "前往「运行记录」查看失败原因，修复配置或数据源后重试；对「需处理」的外部副作用先核销结果，再决定是否重试。",
  };
}

interface ProxyEnvironmentSummary {
  configured: boolean;
  httpProxy?: string;
  httpsProxy?: string;
  noProxy?: string;
}

function proxyChecks(
  env: Record<string, string | undefined>,
  connections: PublicConnection[],
  definitionById: Map<string, PublicConnectorDefinition>,
): HealthCheck[] {
  const proxy = readProxyEnvironment(env);
  const proxyDetail = proxy.configured
    ? `已配置出站代理（${maskProxyUrl(proxy.httpsProxy ?? proxy.httpProxy ?? "")}）${
        proxy.noProxy ? `，NO_PROXY=${proxy.noProxy}` : "，未设置 NO_PROXY"
      }`
    : "未配置 HTTP(S)_PROXY，外部请求将直连";
  const checks: HealthCheck[] = [
    {
      id: "proxy",
      severity: "ok",
      title: "出站代理配置",
      detail: proxyDetail,
    },
  ];

  const lanEndpoints: Array<{ label: string; hostname: string }> = [];
  for (const connection of connections) {
    if (!connection.enabled) continue;
    const definition = definitionById.get(connection.connectorId);
    const isModelConnection =
      definition?.category === "model" ||
      Boolean(
        definition?.capabilities.some(
          (capability) => capability === "chat" || capability === "image",
        ),
      );
    if (!isModelConnection) continue;
    const baseUrl = firstUrlSetting(connection.settings);
    if (!baseUrl) continue;
    const hostname = hostnameFromUrl(baseUrl);
    if (hostname && isLanHostname(hostname)) {
      lanEndpoints.push({ label: connection.name, hostname });
    }
  }

  if (!proxy.configured) {
    checks.push({
      id: "proxy.no_proxy",
      severity: "ok",
      title: "NO_PROXY 内网绕过",
      detail: lanEndpoints.length
        ? `模型连接使用本机/内网地址（${summarize(
            lanEndpoints.map((item) => `${item.label} → ${item.hostname}`),
          )}），当前未启用代理，直连正常`
        : "当前未启用代理，模型连接直连正常",
    });
    return checks;
  }

  const bypassMissing = lanEndpoints.filter(
    (item) => !hostMatchesNoProxy(item.hostname, proxy.noProxy),
  );
  if (bypassMissing.length) {
    const hosts = [...new Set(bypassMissing.map((item) => item.hostname))];
    checks.push({
      id: "proxy.no_proxy",
      severity: "warning",
      title: "NO_PROXY 内网绕过",
      detail: `已配置出站代理，但以下模型连接指向本机/内网地址且未出现在 NO_PROXY 中：${summarize(
        bypassMissing.map((item) => `${item.label} → ${item.hostname}`),
      )}`,
      suggestion: `将 ${hosts.join("、")} 加入环境变量 NO_PROXY（例如 NO_PROXY=localhost,127.0.0.1,${hosts[0]}），否则发往内网模型的请求可能被代理转发导致连接失败。`,
    });
  } else {
    checks.push({
      id: "proxy.no_proxy",
      severity: "ok",
      title: "NO_PROXY 内网绕过",
      detail: lanEndpoints.length
        ? "内网/本机模型地址均已包含在 NO_PROXY 中"
        : "没有需要通过 NO_PROXY 绕过的内网模型地址",
    });
  }
  return checks;
}

export function readProxyEnvironment(
  env: Record<string, string | undefined>,
): ProxyEnvironmentSummary {
  const fallback = firstNonEmpty(env.all_proxy, env.ALL_PROXY);
  const httpProxy = firstNonEmpty(env.http_proxy, env.HTTP_PROXY) ?? fallback;
  const httpsProxy = firstNonEmpty(env.https_proxy, env.HTTPS_PROXY) ?? fallback;
  const noProxy = firstNonEmpty(env.no_proxy, env.NO_PROXY);
  return {
    configured: Boolean(httpProxy || httpsProxy),
    ...(httpProxy ? { httpProxy } : {}),
    ...(httpsProxy ? { httpsProxy } : {}),
    ...(noProxy ? { noProxy } : {}),
  };
}

export function hostMatchesNoProxy(hostname: string, noProxy: string | undefined): boolean {
  if (!noProxy?.trim()) return false;
  const host = normalizeHost(hostname);
  if (!host) return false;
  for (const rawEntry of noProxy.split(",")) {
    let entry = rawEntry.trim().toLowerCase();
    if (!entry) continue;
    if (entry === "*") return true;
    if (entry.includes("://")) {
      try {
        entry = new URL(entry).hostname.toLowerCase();
      } catch {
        // Fall through and treat the raw value as a hostname pattern.
      }
    }
    const withoutLeadingDots = entry.replace(/^\.+/, "");
    if (withoutLeadingDots.includes("/")) {
      if (ipv4InCidr(host, withoutLeadingDots)) return true;
      continue;
    }
    const candidate = normalizeHost(stripPort(withoutLeadingDots));
    if (!candidate) continue;
    if (host === candidate) return true;
    if (!isIpLiteral(candidate) && host.endsWith(`.${candidate}`)) return true;
  }
  return false;
}

export function isLanHostname(hostname: string): boolean {
  const host = normalizeHost(hostname);
  if (!host) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  for (const suffix of [".local", ".lan", ".internal", ".home", ".corp"]) {
    if (host.endsWith(suffix)) return true;
  }
  if (host === "::1") return true;
  return isPrivateIpv4Host(host);
}

function finalize(generatedAt: string, checks: HealthCheck[]): HealthReport {
  const summary: HealthReportSummary = {
    total: checks.length,
    ok: checks.filter((check) => check.severity === "ok").length,
    warning: checks.filter((check) => check.severity === "warning").length,
    error: checks.filter((check) => check.severity === "error").length,
  };
  return { ok: summary.error === 0, generatedAt, checks, summary };
}

function inferStorageMode(runtime: ApplicationRuntime): "local" | "s3" {
  const name = runtime.objects?.constructor?.name ?? "";
  return name.toLowerCase().includes("s3") ? "s3" : "local";
}

function firstUrlSetting(settings: Record<string, unknown>): string | undefined {
  for (const key of ["baseUrl", "apiHost", "apiEndpoint", "endpoint", "host"]) {
    const value = settings[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function hostnameFromUrl(value: string): string | undefined {
  try {
    return new URL(value).hostname;
  } catch {
    return undefined;
  }
}

function maskProxyUrl(value: string): string {
  if (!value) return "已配置";
  try {
    const url = new URL(value);
    if (url.username || url.password) {
      url.username = "***";
      url.password = "";
    }
    return url.toString();
  } catch {
    return "已配置";
  }
}

function firstNonEmpty(...values: Array<string | undefined>): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return undefined;
}

function isPositiveNumber(value: unknown): boolean {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) && number > 0;
}

function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

function stripPort(entry: string): string {
  if (entry.startsWith("[")) {
    const end = entry.indexOf("]");
    if (end > 0) return entry.slice(1, end);
  }
  const firstColon = entry.indexOf(":");
  if (firstColon > 0 && firstColon === entry.lastIndexOf(":")) return entry.slice(0, firstColon);
  return entry;
}

function isIpLiteral(host: string): boolean {
  if (host.includes(":")) return true;
  const parts = host.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part));
}

function isPrivateIpv4Host(host: string): boolean {
  const octets = parseIpv4(host);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function parseIpv4(value: string): [number, number, number, number] | null {
  const parts = value.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  if (numbers.some((item) => !Number.isFinite(item) || item < 0 || item > 255)) return null;
  return numbers as [number, number, number, number];
}

function ipv4InCidr(host: string, cidr: string): boolean {
  const [network, bitsValue] = cidr.split("/");
  const address = parseIpv4(host);
  const base = network ? parseIpv4(network) : null;
  const bits = Number(bitsValue);
  if (!address || !base || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
  const toNumber = (octets: [number, number, number, number]) =>
    ((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toNumber(address) & mask) === (toNumber(base) & mask);
}

function summarize(items: string[], max = MAX_LISTED_ITEMS): string {
  if (items.length <= max) return items.join("；");
  return `${items.slice(0, max).join("；")} 等 ${items.length} 项`;
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
