import { z } from "zod";
import { ChannelId } from "@trendpublish/contracts";
import { ConnectorError, ConnectorOutcome } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import type { HttpRequest, HttpResponse, HttpTransport } from "../http.ts";
import { defineCapability, type CallContext, type JsonObject } from "../types.ts";

export interface WeixinAssetInput {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
  sourceUrl?: string;
}

export interface WeixinDraftInput {
  title: string;
  digest: string;
  contentHtml: string;
  coverMediaId: string;
  author?: string;
  needOpenComment?: boolean;
  onlyFansCanComment?: boolean;
}

export interface WeixinDraftResult {
  mediaId: string;
  articleId?: string;
  url?: string;
  raw?: JsonObject;
}

export interface WeixinClient {
  check(context?: CallContext): Promise<string>;
  /** 可选：发布前只读检查账号是否具备发布所需接口权限（例如素材管理）。 */
  checkPublishPermission?(context?: CallContext): Promise<void>;
  uploadCover(asset: WeixinAssetInput, context?: CallContext): Promise<string>;
  uploadContentImage(asset: WeixinAssetInput, context?: CallContext): Promise<string>;
  createDraft(input: WeixinDraftInput, context?: CallContext): Promise<WeixinDraftResult>;
}

export const WeixinCapability = defineCapability<WeixinClient>("weixin");

const directSettingsSchema = z.object({
  baseUrl: z.string().url().default("https://api.weixin.qq.com"),
  author: z.string().default(""),
  needOpenComment: z.boolean().default(false),
  onlyFansCanComment: z.boolean().default(false),
});
const directCredentialsSchema = z.object({
  appId: z.string().min(1),
  appSecret: z.string().min(1),
  proxyUrl: z
    .string()
    .url()
    .refine((value) => ["http:", "https:"].includes(new URL(value).protocol), {
      message: "HTTP 代理地址只支持 http:// 或 https://",
    })
    .optional(),
});
type DirectSettings = z.infer<typeof directSettingsSchema>;
type DirectCredentials = z.infer<typeof directCredentialsSchema>;

const relaySettingsSchema = z.object({
  relayUrl: z.string().url(),
  author: z.string().default(""),
  needOpenComment: z.boolean().default(false),
  onlyFansCanComment: z.boolean().default(false),
});
const relayCredentialsSchema = z.object({
  relayToken: z.string().min(1),
  appId: z.string().min(1),
  appSecret: z.string().min(1),
});
type RelaySettings = z.infer<typeof relaySettingsSchema>;
type RelayCredentials = z.infer<typeof relayCredentialsSchema>;

const tokenOperation = { name: "weixin.token", capability: "weixin" } as const;
const materialCountOperation = { name: "weixin.material-count", capability: "weixin" } as const;
const uploadCoverOperation = { name: "weixin.upload-cover", capability: "weixin" } as const;
const uploadContentOperation = {
  name: "weixin.upload-content-image",
  capability: "weixin",
} as const;
const createDraftOperation = { name: "weixin.create-draft", capability: "weixin" } as const;
const relayOperation = { name: "weixin.relay", capability: "weixin" } as const;
const WEIXIN_RELAY_PROTOCOL_VERSION = 2;

/**
 * 公众号常见错误码的可操作提示。48001 是最容易误判的一类：它表示账号本身没有该接口权限，
 * 而不是 access_token / AppSecret 失效，重试或刷新令牌都不会生效。
 */
const WEIXIN_ERROR_HINTS: Readonly<Record<number, string>> = {
  48001:
    "当前公众号没有该接口权限。请确认填写的 AppID / AppSecret 属于已通过微信认证的公众号，并在微信公众平台「设置与开发 → 接口权限」中确认已开通「素材管理」与「草稿箱」接口；个人未认证订阅号无法使用官方 API 发布，可改用「微信公众号（网页版）」渠道",
  40164:
    "当前出口 IP 不在公众号 IP 白名单中。请在微信公众平台「设置与开发 → 基本配置 → IP 白名单」加入本服务出口 IP，或为该账号配置固定出口 IP 的 HTTP 代理 / Relay",
  40013: "AppID 无效，请核对公众号 App ID 是否填写正确",
  40125: "AppSecret 无效，请在微信公众平台重置 AppSecret 后重新保存",
  40001: "access_token 无效或 AppSecret 错误，请核对 App ID / App Secret 后重试",
  45009: "接口调用次数已达上限，请稍后重试或在微信公众平台确认接口配额",
};

export const weixinOfficialAccountConnector = defineConnector({
  id: ChannelId.WeixinOfficialAccount,
  version: 1,
  displayName: "微信公众号",
  description: "由当前服务直接调用微信公众平台 API。",
  category: ConnectorCategory.Channel,
  capabilities: ["weixin"],
  settingsSchema: directSettingsSchema,
  credentialsSchema: directCredentialsSchema,
  fields: [
    {
      key: "baseUrl",
      location: "settings",
      label: "API 地址",
      input: "url",
      required: true,
      defaultValue: "https://api.weixin.qq.com",
      order: 10,
    },
    {
      key: "author",
      location: "settings",
      label: "默认作者",
      input: "text",
      required: false,
      order: 20,
    },
    {
      key: "needOpenComment",
      location: "settings",
      label: "开启评论",
      input: "boolean",
      required: false,
      order: 30,
    },
    {
      key: "onlyFansCanComment",
      location: "settings",
      label: "仅粉丝评论",
      input: "boolean",
      required: false,
      order: 40,
    },
    {
      key: "appId",
      location: "credentials",
      label: "App ID",
      input: "text",
      required: true,
      order: 50,
    },
    {
      key: "appSecret",
      location: "credentials",
      label: "App Secret",
      input: "password",
      required: true,
      order: 60,
    },
    {
      key: "proxyUrl",
      location: "credentials",
      label: "HTTP 代理地址",
      description: "可选。微信 API 将通过该代理的固定出口 IP 请求，支持用户名和密码。",
      input: "password",
      required: false,
      placeholder: "http://username:password@proxy.example.com:8080",
      order: 70,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { weixin: new DirectWeixinClient(context) };
  },
  async check(context, signal) {
    return await new DirectWeixinClient(context).check({ signal });
  },
});

export const weixinRelayConnector = defineConnector({
  id: "weixin-relay",
  version: 1,
  displayName: "微信 Relay",
  description: "通过固定出口 IP 的 Relay 调用微信公众平台。",
  category: ConnectorCategory.Channel,
  capabilities: ["weixin"],
  settingsSchema: relaySettingsSchema,
  credentialsSchema: relayCredentialsSchema,
  fields: [
    {
      key: "relayUrl",
      location: "settings",
      label: "Relay 地址",
      input: "url",
      required: true,
      order: 10,
    },
    {
      key: "author",
      location: "settings",
      label: "默认作者",
      input: "text",
      required: false,
      order: 20,
    },
    {
      key: "needOpenComment",
      location: "settings",
      label: "开启评论",
      input: "boolean",
      required: false,
      order: 30,
    },
    {
      key: "onlyFansCanComment",
      location: "settings",
      label: "仅粉丝评论",
      input: "boolean",
      required: false,
      order: 40,
    },
    {
      key: "relayToken",
      location: "credentials",
      label: "Relay Token",
      input: "password",
      required: true,
      order: 50,
    },
    {
      key: "appId",
      location: "credentials",
      label: "App ID",
      input: "text",
      required: true,
      order: 60,
    },
    {
      key: "appSecret",
      location: "credentials",
      label: "App Secret",
      input: "password",
      required: true,
      order: 70,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { weixin: new RelayWeixinClient(context) };
  },
  async check(context, signal) {
    return await new RelayWeixinClient(context).check({ signal });
  },
});

interface TokenResponse extends JsonObject {
  access_token: string;
  expires_in: number;
}

class DirectWeixinClient implements WeixinClient {
  private token?: { value: string; expiresAt: number };
  private tokenInflight?: Promise<string>;
  private readonly proxyTransport?: HttpTransport;

  constructor(private readonly context: ConnectorCreateContext<DirectSettings, DirectCredentials>) {
    if (context.credentials.proxyUrl) {
      this.proxyTransport = context.proxyTransport(context.credentials.proxyUrl);
    }
  }

  async check(callContext: CallContext = {}): Promise<string> {
    await this.accessToken(callContext);
    await this.checkPublishPermission(callContext);
    return "连接成功，微信凭证与发布接口权限有效";
  }

  /**
   * 只读探测素材管理接口权限（get_materialcount）。公众号若未认证或未开通素材管理接口，
   * 这里就会返回 48001，可在连接测试和发布前检查阶段提前暴露，而不是等封面生成完才失败。
   */
  async checkPublishPermission(callContext: CallContext = {}): Promise<void> {
    await this.withTokenRefresh(callContext, async (token) => {
      const response = await this.request(
        materialCountOperation,
        {
          url: tokenUrl(
            this.context.settings.baseUrl,
            "/cgi-bin/material/get_materialcount",
            token,
          ),
        },
        callContext,
      );
      assertWeixinResponse<{ image_count?: number }>(response.json(), {
        operation: "校验公众号接口权限失败",
      });
    });
  }

  async uploadCover(asset: WeixinAssetInput, callContext: CallContext = {}): Promise<string> {
    const form = assetForm(asset);
    return await this.withTokenRefresh(callContext, async (token) => {
      const response = await this.request(
        uploadCoverOperation,
        {
          url: tokenUrl(this.context.settings.baseUrl, "/cgi-bin/material/add_material", token, {
            type: "image",
          }),
          method: "POST",
          body: form,
        },
        callContext,
      );
      const data = assertWeixinResponse<{ media_id?: string }>(response.json(), {
        sideEffect: true,
        operation: "上传封面素材失败",
      });
      if (!data.media_id)
        throw missingSideEffectId("微信未返回封面素材 ID，无法确认素材是否已上传");
      return data.media_id;
    });
  }

  async uploadContentImage(
    asset: WeixinAssetInput,
    callContext: CallContext = {},
  ): Promise<string> {
    const form = assetForm(asset);
    return await this.withTokenRefresh(callContext, async (token) => {
      const response = await this.request(
        uploadContentOperation,
        {
          url: tokenUrl(this.context.settings.baseUrl, "/cgi-bin/media/uploadimg", token),
          method: "POST",
          body: form,
        },
        callContext,
      );
      const data = assertWeixinResponse<{ url?: string }>(response.json(), {
        sideEffect: true,
        operation: "上传正文图片失败",
      });
      if (!data.url) throw missingSideEffectId("微信未返回正文图片 URL，无法确认图片是否已上传");
      return data.url;
    });
  }

  async createDraft(
    input: WeixinDraftInput,
    callContext: CallContext = {},
  ): Promise<WeixinDraftResult> {
    const body = JSON.stringify({
      articles: [
        {
          title: input.title,
          author: input.author ?? this.context.settings.author,
          digest: input.digest,
          content: input.contentHtml,
          thumb_media_id: input.coverMediaId,
          need_open_comment:
            (input.needOpenComment ?? this.context.settings.needOpenComment) ? 1 : 0,
          only_fans_can_comment:
            (input.onlyFansCanComment ?? this.context.settings.onlyFansCanComment) ? 1 : 0,
        },
      ],
    });
    return await this.withTokenRefresh(callContext, async (token) => {
      const response = await this.request(
        createDraftOperation,
        {
          url: tokenUrl(this.context.settings.baseUrl, "/cgi-bin/draft/add", token),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        },
        callContext,
      );
      const data = assertWeixinResponse<{ media_id?: string; article_id?: string }>(
        response.json(),
        {
          sideEffect: true,
          operation: "创建草稿失败",
        },
      );
      if (!data.media_id) throw missingSideEffectId("微信未返回草稿 ID，无法确认草稿是否已创建");
      // 草稿 media_id 不是已发布文章的短链；不伪造 https://mp.weixin.qq.com/s/ URL。
      return {
        mediaId: data.media_id,
        articleId: data.article_id,
        raw: data as JsonObject,
      };
    });
  }

  /** 令牌过期/无效时清空缓存并重取一次；其它错误（含 -1 歧义）原样抛出，不自动重试副作用。 */
  private async withTokenRefresh<T>(
    callContext: CallContext,
    run: (token: string) => Promise<T>,
  ): Promise<T> {
    try {
      return await run(await this.accessToken(callContext));
    } catch (error) {
      if (!isRefreshableTokenError(error)) throw error;
      this.token = undefined;
      return await run(await this.accessToken(callContext, true));
    }
  }

  private async accessToken(callContext: CallContext, forceRefresh = false): Promise<string> {
    if (!forceRefresh && this.token && this.token.expiresAt > Date.now() + 60_000) {
      return this.token.value;
    }
    if (!forceRefresh && this.tokenInflight) return this.tokenInflight;
    const pending = this.fetchToken(callContext);
    this.tokenInflight = pending;
    try {
      return await pending;
    } finally {
      if (this.tokenInflight === pending) this.tokenInflight = undefined;
    }
  }

  private async fetchToken(callContext: CallContext): Promise<string> {
    const url = new URL("/cgi-bin/token", this.context.settings.baseUrl);
    url.searchParams.set("grant_type", "client_credential");
    url.searchParams.set("appid", this.context.credentials.appId);
    url.searchParams.set("secret", this.context.credentials.appSecret);
    const response = await this.request(tokenOperation, { url: url.href }, callContext);
    const data = assertWeixinResponse<Partial<TokenResponse>>(response.json(), {
      operation: "获取 access_token 失败",
    });
    if (!data.access_token || typeof data.expires_in !== "number") {
      throw invalidResponse("微信未返回有效 access_token");
    }
    this.token = {
      value: data.access_token,
      expiresAt: Date.now() + data.expires_in * 1000,
    };
    return this.token.value;
  }

  private request(
    operation:
      | typeof tokenOperation
      | typeof materialCountOperation
      | typeof uploadCoverOperation
      | typeof uploadContentOperation
      | typeof createDraftOperation,
    request: HttpRequest,
    callContext: CallContext,
  ): Promise<HttpResponse> {
    return this.proxyTransport
      ? this.context.executeWithTransport(this.proxyTransport, operation, request, callContext)
      : this.context.execute(operation, request, callContext);
  }
}

class RelayWeixinClient implements WeixinClient {
  constructor(private readonly context: ConnectorCreateContext<RelaySettings, RelayCredentials>) {}

  async check(callContext: CallContext = {}): Promise<string> {
    const result = await this.request<{ result: string | boolean; protocolVersion?: number }>(
      "/api/weixin/validate-ip",
      {},
      callContext,
    );
    if (result.protocolVersion !== WEIXIN_RELAY_PROTOCOL_VERSION) {
      throw invalidResponse("微信 Relay 版本过旧，请升级 Relay 后重试");
    }
    return "连接成功，微信 Relay 可用";
  }

  async uploadCover(asset: WeixinAssetInput, callContext: CallContext = {}): Promise<string> {
    const payload = await assetPayload(asset);
    const result = await this.request<{ mediaId: string; receivedChecksum?: string }>(
      "/api/weixin/upload-image",
      payload,
      callContext,
    );
    assertRelayAssetReceipt(result.receivedChecksum, payload.checksum);
    return result.mediaId;
  }

  async uploadContentImage(
    asset: WeixinAssetInput,
    callContext: CallContext = {},
  ): Promise<string> {
    const payload = await assetPayload(asset);
    const result = await this.request<{ url: string; receivedChecksum?: string }>(
      "/api/weixin/upload-content-image",
      payload,
      callContext,
    );
    assertRelayAssetReceipt(result.receivedChecksum, payload.checksum);
    return result.url;
  }

  async createDraft(
    input: WeixinDraftInput,
    callContext: CallContext = {},
  ): Promise<WeixinDraftResult> {
    const result = await this.request<{
      publishId?: string;
      mediaId?: string;
      url?: string;
      coverMediaId?: string;
    }>(
      "/api/weixin/publish",
      {
        title: input.title,
        digest: input.digest,
        content: input.contentHtml,
        coverMediaId: input.coverMediaId,
      },
      callContext,
    );
    if (result.coverMediaId !== input.coverMediaId) {
      throw relayReceiptMismatch("微信 Relay 未确认草稿使用了本次上传的封面素材，请升级 Relay");
    }
    const mediaId = result.mediaId ?? result.publishId;
    if (!mediaId) throw invalidResponse("微信 Relay 未返回草稿 ID");
    return { mediaId, url: result.url, raw: result as JsonObject };
  }

  private async request<T>(path: string, payload: unknown, callContext: CallContext): Promise<T> {
    const response = await this.context.execute(
      relayOperation,
      {
        url: `${this.context.settings.relayUrl.replace(/\/+$/, "")}${path}`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: this.account(), payload }),
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.relayToken}` },
    );
    const result = response.json<{ success?: boolean; data?: T; error?: string }>();
    if (!result.success || result.data === undefined) {
      throw new ConnectorError({
        kind: "provider",
        message: result.error ?? "微信 Relay 返回失败",
      });
    }
    return result.data;
  }

  private account() {
    return {
      appId: this.context.credentials.appId,
      appSecret: this.context.credentials.appSecret,
      author: this.context.settings.author,
      needOpenComment: this.context.settings.needOpenComment,
      onlyFansCanComment: this.context.settings.onlyFansCanComment,
    };
  }
}

function assertWeixinResponse<T>(
  value: T & { errcode?: number; errmsg?: string },
  options: { sideEffect?: boolean; operation?: string } = {},
): T {
  if (value.errcode && value.errcode !== 0) {
    // -1（系统繁忙）发生在带副作用的操作上时，无法确认副作用是否已经发生，必须按 Unknown 处理，
    // 交由人工核销，避免自动重试产生重复草稿/素材。
    const ambiguousBusy = value.errcode === -1 && options.sideEffect === true;
    throw new ConnectorError({
      kind: classifyWeixinError(value.errcode),
      message: weixinApiErrorMessage(value.errcode, value.errmsg, options.operation),
      providerCode: String(value.errcode),
      retryable: value.errcode === -1,
      outcome: ambiguousBusy ? ConnectorOutcome.Unknown : ConnectorOutcome.Known,
    });
  }
  return value;
}

function weixinApiErrorMessage(
  code: number,
  errmsg: string | undefined,
  operation: string | undefined,
): string {
  const headline = `微信 API 错误 ${code}: ${errmsg ?? "unknown error"}`;
  const context = [operation, WEIXIN_ERROR_HINTS[code]].filter(Boolean).join("：");
  return context ? `${headline}（${context}）` : headline;
}

function classifyWeixinError(code: number): ConnectorError["kind"] {
  // 40001/40013/40014/40125/42001 属于凭证或令牌问题（其中 42001/40014 可清空缓存重取令牌）。
  // 40164（IP 未加白名单）与 48001（接口未授权）是权限问题，重取令牌无意义，不能归为 authentication。
  if ([40001, 40013, 40014, 40125, 42001].includes(code)) return "authentication";
  if ([40164, 48001].includes(code)) return "permission";
  if ([45009, 45011].includes(code)) return "rate_limit";
  if ([45008, 45028].includes(code)) return "quota";
  return "provider";
}

/** 令牌过期/无效（可安全重取后重试一次）；区别于 40001 这类凭证本身错误。 */
function isRefreshableTokenError(error: unknown): boolean {
  return (
    error instanceof ConnectorError &&
    error.kind === "authentication" &&
    (error.providerCode === "42001" || error.providerCode === "40014")
  );
}

/** errcode 为 0 但缺少关键 ID：副作用几乎必然已发生，按 Unknown 处理而非确定失败。 */
function missingSideEffectId(message: string): ConnectorError {
  return new ConnectorError({
    kind: "invalid_response",
    message,
    outcome: ConnectorOutcome.Unknown,
  });
}

function tokenUrl(
  baseUrl: string,
  path: string,
  token: string,
  params: Record<string, string> = {},
): string {
  const url = new URL(path, baseUrl);
  url.searchParams.set("access_token", token);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

function assetForm(asset: WeixinAssetInput): FormData {
  const form = new FormData();
  const buffer = new ArrayBuffer(asset.bytes.byteLength);
  new Uint8Array(buffer).set(asset.bytes);
  form.append("media", new Blob([buffer], { type: asset.mimeType }), asset.filename);
  return form;
}

async function assetPayload(asset: WeixinAssetInput) {
  return {
    imageUrl: asset.sourceUrl,
    imageBufferBase64: bytesToBase64(asset.bytes),
    mimeType: asset.mimeType,
    filename: asset.filename,
    checksum: await sha256(asset.bytes),
  };
}

function assertRelayAssetReceipt(received: string | undefined, expected: string): void {
  if (received !== expected) {
    throw relayReceiptMismatch("微信 Relay 未确认收到本次上传的图片，请升级 Relay 后重试");
  }
}

function relayReceiptMismatch(message: string): ConnectorError {
  return new ConnectorError({
    kind: "invalid_response",
    message,
    outcome: ConnectorOutcome.Unknown,
  });
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buffer));
  return [...digest].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}

function invalidResponse(message: string): ConnectorError {
  return new ConnectorError({ kind: "invalid_response", message });
}
