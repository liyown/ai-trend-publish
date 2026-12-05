export interface ServerConfig {
  apiKey?: string;
  port?: number;
  /** 预览回执 HMAC 专用密钥；缺省时进程启动生成随机服务端密钥。 */
  previewReceiptSecret?: string;
}

export interface DatabaseConfig {
  /** 本地模块化运行态数据库（SQLite）。 */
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
  weixinImages?: WeixinImageConfig;
}

export interface WeixinImageConfig {
  contentTargetKb?: number;
  coverTargetKb?: number;
  quality?: number;
}

export const WEIXIN_CONTENT_IMAGE_LIMIT = 1024 * 1024;
export const WEIXIN_COVER_IMAGE_LIMIT = 10 * 1024 * 1024;
const WEIXIN_CONTENT_IMAGE_TARGET_KB = 800;

export function resolveWeixinImageConfig(config: WeixinImageConfig = {}) {
  return {
    contentTargetKb: imageSetting(
      config.contentTargetKb,
      WEIXIN_CONTENT_IMAGE_TARGET_KB,
      WEIXIN_CONTENT_IMAGE_TARGET_KB,
      "TRENDPUBLISH_WEIXIN_CONTENT_IMAGE_TARGET_KB",
    ),
    coverTargetKb: imageSetting(
      config.coverTargetKb,
      500,
      WEIXIN_COVER_IMAGE_LIMIT / 1024,
      "TRENDPUBLISH_WEIXIN_COVER_IMAGE_TARGET_KB",
    ),
    quality: imageSetting(config.quality, 85, 100, "TRENDPUBLISH_WEIXIN_IMAGE_QUALITY"),
  };
}

function imageSetting(value: number | undefined, fallback: number, max: number, name: string) {
  const resolved = value ?? fallback;
  if (!Number.isInteger(resolved) || resolved < 1 || resolved > max) {
    throw new Error(`${name} 必须为 1 到 ${max} 之间的整数`);
  }
  return resolved;
}

export interface ResolvedTrendPublishConfig {
  server: { apiKey: string; port: number; previewReceiptSecret: string };
  database: { sqlitePath: string };
  weixinImages: Required<WeixinImageConfig>;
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
    server: {
      apiKey: config.server?.apiKey ?? "",
      port: config.server?.port ?? 8000,
      previewReceiptSecret: config.server?.previewReceiptSecret ?? "",
    },
    database: { sqlitePath: config.database?.sqlitePath ?? "data/trendpublish.sqlite3" },
    weixinImages: resolveWeixinImageConfig(config.weixinImages),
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
