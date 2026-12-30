import { z } from "zod";
import { ChannelId } from "@trendpublish/contracts";
import { ConnectorError, ConnectorOutcome } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import type { HttpRequest, HttpResponse, HttpTransport } from "../http.ts";
import { defineCapability, type CallContext, type JsonObject, type JsonValue } from "../types.ts";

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

export interface WeixinNewspicDraftInput {
  title: string;
  content: string;
  imageMediaIds: string[];
  author?: string;
  needOpenComment?: boolean;
  onlyFansCanComment?: boolean;
}

export interface WeixinDraftReadback {
  mediaId: string;
  titles: string[];
  items: JsonValue[];
}

export interface WeixinClient {
  check(context?: CallContext): Promise<string>;
  uploadCover(asset: WeixinAssetInput, context?: CallContext): Promise<string>;
  uploadContentImage(asset: WeixinAssetInput, context?: CallContext): Promise<string>;
  createDraft(input: WeixinDraftInput, context?: CallContext): Promise<WeixinDraftResult>;
  /** Optional: create a WeChat image message (newspic / 贴图) draft. Relay clients may not support it. */
  createNewspicDraft?(
    input: WeixinNewspicDraftInput,
    context?: CallContext,
  ): Promise<WeixinDraftResult>;
  /** Optional: read back a created draft to verify its title/content in WeChat's draft box. */
  getDraft?(mediaId: string, context?: CallContext): Promise<WeixinDraftReadback>;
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
const uploadCoverOperation = { name: "weixin.upload-cover", capability: "weixin" } as const;
const uploadContentOperation = {
  name: "weixin.upload-content-image",
  capability: "weixin",
} as const;
const createDraftOperation = { name: "weixin.create-draft", capability: "weixin" } as const;
const createNewspicDraftOperation = {
  name: "weixin.create-newspic-draft",
  capability: "weixin",
} as const;
const readDraftOperation = { name: "weixin.read-draft", capability: "weixin" } as const;
const relayOperation = { name: "weixin.relay", capability: "weixin" } as const;
const WEIXIN_RELAY_MIN_PROTOCOL_VERSION = 2;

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
    return "连接成功，微信凭证有效";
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
      const data = assertWeixinResponse<{ media_id?: string }>(
        readWeixinJson(response, { sideEffect: true }),
        { sideEffect: true },
      );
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
      const data = assertWeixinResponse<{ url?: string }>(
        readWeixinJson(response, { sideEffect: true }),
        {
          sideEffect: true,
        },
      );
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
        readWeixinJson(response, { sideEffect: true }),
        { sideEffect: true },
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

  async createNewspicDraft(
    input: WeixinNewspicDraftInput,
    callContext: CallContext = {},
  ): Promise<WeixinDraftResult> {
    const title = input.title.trim();
    if (!title) throw invalidRequest("微信图片消息标题不能为空");
    if (title.length > 32) throw invalidRequest("微信图片消息标题不能超过 32 个字符");
    if (input.imageMediaIds.length < 1 || input.imageMediaIds.length > 20) {
      throw invalidRequest("微信图片消息需要 1-20 张永久素材图片");
    }
    const author = (input.author ?? this.context.settings.author).trim();
    const body = JSON.stringify({
      articles: [
        {
          article_type: "newspic",
          title,
          ...(author ? { author } : {}),
          content: input.content,
          need_open_comment:
            (input.needOpenComment ?? this.context.settings.needOpenComment) ? 1 : 0,
          only_fans_can_comment:
            (input.onlyFansCanComment ?? this.context.settings.onlyFansCanComment) ? 1 : 0,
          image_info: {
            image_list: input.imageMediaIds.map((mediaId) => ({ image_media_id: mediaId })),
          },
        },
      ],
    });
    return await this.withTokenRefresh(callContext, async (token) => {
      const response = await this.request(
        createNewspicDraftOperation,
        {
          url: tokenUrl(this.context.settings.baseUrl, "/cgi-bin/draft/add", token),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        },
        callContext,
      );
      const data = assertWeixinResponse<{ media_id?: string }>(
        readWeixinJson(response, { sideEffect: true }),
        { sideEffect: true },
      );
      if (!data.media_id) throw missingSideEffectId("微信未返回草稿 ID，无法确认草稿是否已创建");
      return { mediaId: data.media_id, raw: data as JsonObject };
    });
  }

  async getDraft(mediaId: string, callContext: CallContext = {}): Promise<WeixinDraftReadback> {
    return await this.withTokenRefresh(callContext, async (token) => {
      const response = await this.request(
        readDraftOperation,
        {
          url: tokenUrl(this.context.settings.baseUrl, "/cgi-bin/draft/get", token),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ media_id: mediaId }),
        },
        callContext,
      );
      const data = assertWeixinResponse<{
        media_id?: string;
        news_item?: Array<{ title?: string }>;
      }>(readWeixinJson(response));
      const items = Array.isArray(data.news_item) ? data.news_item : [];
      if (!items.length) throw invalidResponse("微信未返回草稿内容，无法确认草稿已创建");
      return {
        mediaId: data.media_id ?? mediaId,
        titles: items.map((item) => (typeof item?.title === "string" ? item.title : "")),
        items: items as JsonValue[],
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
    const data = assertWeixinResponse<Partial<TokenResponse>>(readWeixinJson(response));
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
      | typeof uploadCoverOperation
      | typeof uploadContentOperation
      | typeof createDraftOperation
      | typeof createNewspicDraftOperation
      | typeof readDraftOperation,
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
    if (
      typeof result.protocolVersion !== "number" ||
      result.protocolVersion < WEIXIN_RELAY_MIN_PROTOCOL_VERSION
    ) {
      throw invalidResponse("微信 Relay 版本过旧，请升级 Relay 后重试");
    }
    return "连接成功，微信 Relay 可用";
  }

  async uploadCover(asset: WeixinAssetInput, callContext: CallContext = {}): Promise<string> {
    const payload = await assetPayload(asset);
    const result = await this.request<{ mediaId?: string; receivedChecksum?: string }>(
      "/api/weixin/upload-image",
      payload,
      callContext,
      { sideEffect: true },
    );
    assertRelayAssetReceipt(result.receivedChecksum, payload.checksum);
    if (!result.mediaId) throw invalidResponse("微信 Relay 未返回素材 ID");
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
      { sideEffect: true },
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
      { sideEffect: true },
    );
    if (result.coverMediaId !== input.coverMediaId) {
      throw relayReceiptMismatch("微信 Relay 未确认草稿使用了本次上传的封面素材，请升级 Relay");
    }
    const mediaId = result.mediaId ?? result.publishId;
    if (!mediaId) throw invalidResponse("微信 Relay 未返回草稿 ID");
    return { mediaId, url: result.url, raw: result as JsonObject };
  }

  async createNewspicDraft(
    input: WeixinNewspicDraftInput,
    callContext: CallContext = {},
  ): Promise<WeixinDraftResult> {
    let result: {
      publishId?: string;
      mediaId?: string;
      imageMediaIds?: string[];
    };
    try {
      result = await this.request(
        "/api/weixin/publish-newspic",
        {
          title: input.title,
          content: input.content,
          imageMediaIds: input.imageMediaIds,
        },
        callContext,
        { sideEffect: true },
      );
    } catch (error) {
      if (isRelayRouteMissing(error)) {
        throw invalidResponse(
          "微信 Relay 版本过旧，不支持图片消息（newspic）草稿，请升级 Relay 后重试",
        );
      }
      throw error;
    }
    if (
      !Array.isArray(result.imageMediaIds) ||
      result.imageMediaIds.length !== input.imageMediaIds.length ||
      result.imageMediaIds.some((mediaId, index) => mediaId !== input.imageMediaIds[index])
    ) {
      throw relayReceiptMismatch(
        "微信 Relay 未确认草稿使用了本次上传的图片素材，请升级 Relay 后重试",
      );
    }
    const mediaId = result.mediaId ?? result.publishId;
    if (!mediaId) throw invalidResponse("微信 Relay 未返回草稿 ID");
    return { mediaId, raw: result as JsonObject };
  }

  async getDraft(mediaId: string, callContext: CallContext = {}): Promise<WeixinDraftReadback> {
    try {
      const result = await this.request<{
        mediaId?: string;
        titles?: string[];
        items?: JsonValue[];
      }>("/api/weixin/draft", { mediaId }, callContext);
      const titles = Array.isArray(result.titles)
        ? result.titles.filter((title): title is string => typeof title === "string")
        : [];
      return {
        mediaId: result.mediaId ?? mediaId,
        titles,
        items: Array.isArray(result.items) ? result.items : [],
      };
    } catch (error) {
      if (isRelayRouteMissing(error)) {
        throw invalidResponse("微信 Relay 版本过旧，不支持草稿回读校验，请升级 Relay 后重试");
      }
      throw error;
    }
  }

  private async request<T>(
    path: string,
    payload: unknown,
    callContext: CallContext,
    options: { sideEffect?: boolean } = {},
  ): Promise<T> {
    let response: HttpResponse;
    try {
      response = await this.context.execute(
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
    } catch (error) {
      throw reconstructRelayHttpError(error) ?? error;
    }
    let result: RelayEnvelope<T>;
    try {
      result = response.json<RelayEnvelope<T>>();
    } catch (cause) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "微信 Relay 返回了无法解析的响应内容",
        outcome: options.sideEffect ? ConnectorOutcome.Unknown : ConnectorOutcome.Known,
        cause,
      });
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "微信 Relay 返回了空响应或非对象响应",
        outcome: options.sideEffect ? ConnectorOutcome.Unknown : ConnectorOutcome.Known,
      });
    }
    if (!result.success || result.data === undefined) {
      throw relayEnvelopeError(result);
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

function readWeixinJson<T extends { errcode?: number; errmsg?: string }>(
  response: HttpResponse,
  options: { sideEffect?: boolean } = {},
): T {
  let value: unknown;
  try {
    value = response.json();
  } catch (cause) {
    throw new ConnectorError({
      kind: "invalid_response",
      message: "微信返回了无法解析的响应内容",
      outcome: options.sideEffect ? ConnectorOutcome.Unknown : ConnectorOutcome.Known,
      cause,
    });
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new ConnectorError({
      kind: "invalid_response",
      message: "微信返回了空响应或非对象响应内容",
      outcome: options.sideEffect ? ConnectorOutcome.Unknown : ConnectorOutcome.Known,
    });
  }
  return value as T;
}

function assertWeixinResponse<T>(
  value: T & { errcode?: number; errmsg?: string },
  options: { sideEffect?: boolean } = {},
): T {
  if (value.errcode && value.errcode !== 0) {
    // -1（系统繁忙）发生在带副作用的操作上时，无法确认副作用是否已经发生，必须按 Unknown 处理，
    // 交由人工核销，避免自动重试产生重复草稿/素材。
    const ambiguousBusy = value.errcode === -1 && options.sideEffect === true;
    throw new ConnectorError({
      kind: classifyWeixinError(value.errcode),
      message: `微信 API 错误 ${value.errcode}: ${value.errmsg ?? "unknown error"}`,
      providerCode: String(value.errcode),
      retryable: value.errcode === -1,
      outcome: ambiguousBusy ? ConnectorOutcome.Unknown : ConnectorOutcome.Known,
    });
  }
  return value;
}

function classifyWeixinError(code: number): ConnectorError["kind"] {
  // 42001（access_token 过期）/40014（access_token 无效）属于可刷新凭证错误，
  // 与 40001 等一起归为 authentication，触发缓存失效并重取令牌。
  if ([40001, 40013, 40014, 40125, 40164, 42001, 48001].includes(code)) return "authentication";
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

interface RelayEnvelope<T> {
  success?: boolean;
  data?: T;
  error?: string;
  message?: string;
  kind?: string;
  providerCode?: string;
  retryable?: boolean;
  outcome?: string;
}

const CONNECTOR_ERROR_KINDS = new Set([
  "configuration",
  "authentication",
  "permission",
  "rate_limit",
  "quota",
  "timeout",
  "network",
  "invalid_request",
  "invalid_response",
  "provider",
]);

function reconstructRelayHttpError(error: unknown): ConnectorError | undefined {
  if (!(error instanceof ConnectorError)) return undefined;
  const marker = "响应：";
  const index = error.message.lastIndexOf(marker);
  if (index >= 0) {
    const raw = error.message.slice(index + marker.length).trim();
    try {
      const parsed = parseLeadingJsonObject(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const envelope = parsed as RelayEnvelope<unknown>;
        if (
          typeof envelope.error === "string" ||
          typeof envelope.message === "string" ||
          envelope.outcome !== undefined
        ) {
          return relayEnvelopeError(envelope, error.statusCode);
        }
      }
    } catch {
      // Fall through to the original transport error when the relay body is not JSON.
    }
  }
  return undefined;
}

/** Parses the first JSON object from a message that may have connector context appended. */
function parseLeadingJsonObject(value: string): unknown {
  const start = value.indexOf("{");
  if (start < 0) return undefined;
  let depth = 0;
  let quote: string | undefined;
  let escaped = false;
  for (let index = start; index < value.length; index += 1) {
    const character = value[index]!;
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = undefined;
      continue;
    }
    if (character === '"') {
      quote = character;
      continue;
    }
    if (character === "{") depth += 1;
    if (character === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(value.slice(start, index + 1)) as unknown;
    }
  }
  return undefined;
}

function relayEnvelopeError(envelope: RelayEnvelope<unknown>, statusCode?: number): ConnectorError {
  const outcome =
    envelope.outcome === "unknown"
      ? ConnectorOutcome.Unknown
      : envelope.outcome === "known"
        ? ConnectorOutcome.Known
        : statusCode !== undefined && statusCode >= 500
          ? ConnectorOutcome.Unknown
          : ConnectorOutcome.Known;
  const kind =
    typeof envelope.kind === "string" && CONNECTOR_ERROR_KINDS.has(envelope.kind)
      ? (envelope.kind as ConnectorError["kind"])
      : relayKindFromStatus(statusCode);
  const message =
    typeof envelope.error === "string" && typeof envelope.message === "string"
      ? `${envelope.error}: ${envelope.message}`
      : typeof envelope.error === "string"
        ? envelope.error
        : typeof envelope.message === "string"
          ? envelope.message
          : "微信 Relay 返回失败";
  return new ConnectorError({
    kind,
    message,
    ...(statusCode !== undefined ? { statusCode } : {}),
    ...(typeof envelope.providerCode === "string" ? { providerCode: envelope.providerCode } : {}),
    ...(typeof envelope.retryable === "boolean" ? { retryable: envelope.retryable } : {}),
    outcome,
  });
}

function relayKindFromStatus(statusCode: number | undefined): ConnectorError["kind"] {
  if (statusCode === 401) return "authentication";
  if (statusCode === 403) return "permission";
  if (statusCode === 402) return "quota";
  if (statusCode === 429) return "rate_limit";
  if (statusCode !== undefined && statusCode >= 500) return "provider";
  return "invalid_request";
}

function isRelayRouteMissing(error: unknown): boolean {
  if (!(error instanceof ConnectorError)) return false;
  if (error.statusCode === 404) return true;
  return /HTTP 404|\bNot Found\b/i.test(error.message);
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

function invalidRequest(message: string): ConnectorError {
  return new ConnectorError({ kind: "invalid_request", message });
}
