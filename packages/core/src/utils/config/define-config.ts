export interface ServerConfig {
  apiKey?: string;
  port?: number;
}

export interface DatabaseConfig {
  /** 本地模块化运行态数据库。Cloudflare 部署使用 ARTICLE_DB binding。 */
  sqlitePath?: string;
}

export interface ObjectStorageConfig {
  mode?: "local" | "s3";
  local?: { path?: string };
  s3?: {
    endpoint?: string;
    region?: string;
    bucket?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    forcePathStyle?: boolean;
    prefix?: string;
  };
}

export interface ObservabilityConfig {
  enabled?: boolean;
  serviceName?: string;
  environment?: string;
  stdout?: { enabled?: boolean; format?: "json" | "pretty" };
  http?: {
    enabled?: boolean;
    endpoint?: string;
    bearerToken?: string;
    headers?: Record<string, string>;
    format?: "object" | "array" | "ndjson";
    timeoutMs?: number;
  };
  axiom?: {
    enabled?: boolean;
    dataset?: string;
    token?: string;
    apiUrl?: string;
    timeoutMs?: number;
  };
  betterStack?: {
    enabled?: boolean;
    sourceToken?: string;
    ingestingHost?: string;
    timeoutMs?: number;
  };
}

export interface TrendPublishConfig {
  server?: ServerConfig;
  database?: DatabaseConfig;
  objectStorage?: ObjectStorageConfig;
  observability?: ObservabilityConfig;
}

export interface ResolvedTrendPublishConfig {
  server: { apiKey: string; port: number };
  database: { sqlitePath: string };
  objectStorage: {
    mode: "local" | "s3";
    local: { path: string };
    s3: {
      endpoint: string;
      region: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
      forcePathStyle: boolean;
      prefix: string;
    };
  };
  observability: {
    enabled: boolean;
    serviceName: string;
    environment: string;
    stdout: { enabled: boolean; format: "json" | "pretty" };
    http: {
      enabled: boolean;
      endpoint: string;
      bearerToken: string;
      headers: Record<string, string>;
      format: "object" | "array" | "ndjson";
      timeoutMs: number;
    };
    axiom: {
      enabled: boolean;
      dataset: string;
      token: string;
      apiUrl: string;
      timeoutMs: number;
    };
    betterStack: {
      enabled: boolean;
      sourceToken: string;
      ingestingHost: string;
      timeoutMs: number;
    };
  };
}

const DEFAULT_HTTP: ResolvedTrendPublishConfig["observability"]["http"] = {
  enabled: false,
  endpoint: "",
  bearerToken: "",
  headers: {},
  format: "object",
  timeoutMs: 5000,
};

const DEFAULT_AXIOM: ResolvedTrendPublishConfig["observability"]["axiom"] = {
  enabled: false,
  dataset: "",
  token: "",
  apiUrl: "https://api.axiom.co",
  timeoutMs: 5000,
};

const DEFAULT_BETTERSTACK: ResolvedTrendPublishConfig["observability"]["betterStack"] = {
  enabled: false,
  sourceToken: "",
  ingestingHost: "https://in.logs.betterstack.com",
  timeoutMs: 5000,
};

export function resolveTrendPublishConfig(config: TrendPublishConfig): ResolvedTrendPublishConfig {
  const obs = config.observability ?? {};
  const storage = config.objectStorage ?? {};
  const storageMode = storage.mode ?? "local";
  if (storageMode !== "local" && storageMode !== "s3") {
    throw new Error(`不支持的对象存储模式：${String(storageMode)}`);
  }
  const s3 = storage.s3 ?? {};
  if (storageMode === "s3") {
    if (!s3.bucket?.trim()) throw new Error("S3 对象存储缺少 bucket 配置");
    if (!s3.region?.trim()) throw new Error("S3 对象存储缺少 region 配置");
    if (Boolean(s3.accessKeyId?.trim()) !== Boolean(s3.secretAccessKey?.trim())) {
      throw new Error("S3 access key 和 secret key 必须同时配置");
    }
  }
  return {
    server: { apiKey: config.server?.apiKey ?? "", port: config.server?.port ?? 8000 },
    database: { sqlitePath: config.database?.sqlitePath ?? "data/trendpublish.sqlite3" },
    objectStorage: {
      mode: storageMode,
      local: { path: storage.local?.path?.trim() || "data/objects" },
      s3: {
        endpoint: s3.endpoint?.trim() || "",
        region: s3.region?.trim() || "",
        bucket: s3.bucket?.trim() || "",
        accessKeyId: s3.accessKeyId?.trim() || "",
        secretAccessKey: s3.secretAccessKey?.trim() || "",
        forcePathStyle: s3.forcePathStyle ?? false,
        prefix: s3.prefix?.trim() || "",
      },
    },
    observability: {
      enabled: obs.enabled ?? true,
      serviceName: obs.serviceName ?? "trendpublish",
      environment: obs.environment ?? "local",
      stdout: { enabled: obs.stdout?.enabled ?? false, format: obs.stdout?.format ?? "json" },
      http: { ...DEFAULT_HTTP, ...obs.http },
      axiom: { ...DEFAULT_AXIOM, ...obs.axiom },
      betterStack: { ...DEFAULT_BETTERSTACK, ...obs.betterStack },
    },
  };
}
