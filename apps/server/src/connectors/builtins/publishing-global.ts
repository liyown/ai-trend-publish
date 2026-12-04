import { z } from "zod";
import { ChannelId } from "@trendpublish/contracts";
import { ConnectorError } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { defineCapability, type CallContext, type JsonObject } from "../types.ts";
import type { PublishingBinaryAsset } from "./publishing-core.ts";

// ── 1. Bluesky (AT Protocol) ─────────────────────────────────────────────────

export interface BlueskyBlobRef {
  $type: "blob";
  ref: { $link: string };
  mimeType: string;
  size: number;
}

export interface BlueskyPostResult {
  uri: string;
  cid: string;
  url: string;
}

export interface BlueskyPublishClient {
  readonly settings: BlueskySettings;
  createSession(context?: CallContext): Promise<{ accessJwt: string; did: string; handle: string }>;
  uploadBlob(
    accessJwt: string,
    asset: PublishingBinaryAsset,
    context?: CallContext,
  ): Promise<BlueskyBlobRef>;
  createPost(
    input: {
      accessJwt: string;
      did: string;
      handle: string;
      text: string;
      reply?: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } };
      image?: { blob: BlueskyBlobRef; alt: string };
    },
    context?: CallContext,
  ): Promise<BlueskyPostResult>;
}

export const BlueskyPublishCapability = defineCapability<BlueskyPublishClient>("bluesky-publish");

const blueskySettingsSchema = z.object({
  serviceUrl: z.string().url().default("https://bsky.social"),
  identifier: z.string().min(1),
  language: z.string().default("zh"),
});

const blueskyCredentialsSchema = z.object({
  appPassword: z.string().min(1),
});

export type BlueskySettings = z.infer<typeof blueskySettingsSchema>;
type BlueskyCredentials = z.infer<typeof blueskyCredentialsSchema>;

const blueskyOp = (name: string) => ({ name, capability: "bluesky-publish" });

export const blueskyPublishConnector = defineConnector({
  id: ChannelId.Bluesky,
  version: 1,
  displayName: "Bluesky",
  description: "通过官方 AT Protocol + App Password 发布动态、封面图与自动拆条 Thread。",
  category: ConnectorCategory.Channel,
  capabilities: ["bluesky-publish"],
  settingsSchema: blueskySettingsSchema,
  credentialsSchema: blueskyCredentialsSchema,
  fields: [
    {
      key: "identifier",
      location: "settings",
      label: "Handle 或邮箱",
      input: "text",
      required: true,
      placeholder: "yourname.bsky.social",
      order: 10,
    },
    {
      key: "appPassword",
      location: "credentials",
      label: "App Password",
      input: "password",
      required: true,
      description: "在 Bluesky 设置 → Privacy and Security → App Passwords 创建专用密码。",
      order: 20,
    },
    {
      key: "language",
      location: "settings",
      label: "默认语言代码",
      input: "text",
      required: false,
      defaultValue: "zh",
      placeholder: "zh 或 en",
      order: 30,
    },
    {
      key: "serviceUrl",
      location: "settings",
      label: "PDS 服务地址",
      input: "url",
      required: true,
      defaultValue: "https://bsky.social",
      order: 40,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "bluesky-publish": new BlueskyClientImpl(context) };
  },
  async check(context, signal) {
    const client = new BlueskyClientImpl(context);
    const session = await client.createSession({ signal });
    return `已连接 Bluesky 账号：@${session.handle} (${session.did})`;
  },
});

class BlueskyClientImpl implements BlueskyPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<BlueskySettings, BlueskyCredentials>,
  ) {}

  get settings(): BlueskySettings {
    return this.context.settings;
  }

  async createSession(callContext: CallContext = {}) {
    const response = await this.context.execute(
      blueskyOp("bluesky.create-session"),
      {
        url: `${this.baseUrl()}/xrpc/com.atproto.server.createSession`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: this.context.settings.identifier,
          password: this.context.credentials.appPassword,
        }),
      },
      callContext,
    );
    const data = response.json<{ accessJwt?: string; did?: string; handle?: string }>();
    if (!data.accessJwt || !data.did) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Bluesky 未返回有效的 accessJwt 或 DID",
      });
    }
    return {
      accessJwt: data.accessJwt,
      did: data.did,
      handle: data.handle ?? this.context.settings.identifier,
    };
  }

  async uploadBlob(
    accessJwt: string,
    asset: PublishingBinaryAsset,
    callContext: CallContext = {},
  ): Promise<BlueskyBlobRef> {
    const response = await this.context.execute(
      blueskyOp("bluesky.upload-blob"),
      {
        url: `${this.baseUrl()}/xrpc/com.atproto.repo.uploadBlob`,
        method: "POST",
        headers: { "Content-Type": asset.mimeType },
        body: new Uint8Array(asset.bytes),
      },
      callContext,
      { Authorization: `Bearer ${accessJwt}` },
    );
    const blob = response.json<{ blob?: BlueskyBlobRef }>().blob;
    if (!blob?.ref?.$link) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Bluesky 未返回有效的图片 Blob 引用",
      });
    }
    return blob;
  }

  async createPost(
    input: {
      accessJwt: string;
      did: string;
      handle: string;
      text: string;
      reply?: { root: { uri: string; cid: string }; parent: { uri: string; cid: string } };
      image?: { blob: BlueskyBlobRef; alt: string };
    },
    callContext: CallContext = {},
  ): Promise<BlueskyPostResult> {
    const lang = this.context.settings.language.trim();
    const record: JsonObject = {
      $type: "app.bsky.feed.post",
      text: input.text,
      createdAt: new Date().toISOString(),
      ...(lang ? { langs: [lang] } : {}),
      ...(input.reply ? { reply: input.reply as unknown as JsonObject } : {}),
      ...(input.image
        ? {
            embed: {
              $type: "app.bsky.embed.images",
              images: [
                {
                  alt: input.image.alt.slice(0, 500),
                  image: input.image.blob as unknown as JsonObject,
                },
              ],
            },
          }
        : {}),
    };
    const response = await this.context.execute(
      blueskyOp("bluesky.create-record"),
      {
        url: `${this.baseUrl()}/xrpc/com.atproto.repo.createRecord`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repo: input.did,
          collection: "app.bsky.feed.post",
          record,
        }),
      },
      callContext,
      { Authorization: `Bearer ${input.accessJwt}` },
    );
    const data = response.json<{ uri?: string; cid?: string }>();
    if (!data.uri || !data.cid) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Bluesky 未返回发布记录 URI/CID",
      });
    }
    const rkey = data.uri.split("/").pop() ?? "";
    return {
      uri: data.uri,
      cid: data.cid,
      url: `https://bsky.app/profile/${encodeURIComponent(input.handle)}/post/${rkey}`,
    };
  }

  private baseUrl(): string {
    return this.context.settings.serviceUrl.replace(/\/+$/, "");
  }
}

// ── 2. Mastodon ──────────────────────────────────────────────────────────────

export interface MastodonStatusResult {
  id: string;
  url?: string;
}

export interface MastodonPublishClient {
  readonly settings: MastodonSettings;
  uploadMedia(asset: PublishingBinaryAsset, alt?: string, context?: CallContext): Promise<string>;
  createStatus(
    input: { status: string; mediaIds?: string[]; inReplyToId?: string },
    context?: CallContext,
  ): Promise<MastodonStatusResult>;
}

export const MastodonPublishCapability =
  defineCapability<MastodonPublishClient>("mastodon-publish");

const mastodonSettingsSchema = z.object({
  instanceUrl: z.string().url().default("https://mastodon.social"),
  visibility: z.enum(["public", "unlisted", "private", "direct"]).default("public"),
  language: z.string().default("zh"),
});

const mastodonCredentialsSchema = z.object({
  accessToken: z.string().min(1),
});

export type MastodonSettings = z.infer<typeof mastodonSettingsSchema>;
type MastodonCredentials = z.infer<typeof mastodonCredentialsSchema>;

const mastodonOp = (name: string) => ({ name, capability: "mastodon-publish" });

export const mastodonPublishConnector = defineConnector({
  id: ChannelId.Mastodon,
  version: 1,
  displayName: "Mastodon",
  description: "通过官方 Mastodon REST API 发布嘟文、图片与自动分段连帖（支持任意实例）。",
  category: ConnectorCategory.Channel,
  capabilities: ["mastodon-publish"],
  settingsSchema: mastodonSettingsSchema,
  credentialsSchema: mastodonCredentialsSchema,
  fields: [
    {
      key: "instanceUrl",
      location: "settings",
      label: "实例地址",
      input: "url",
      required: true,
      defaultValue: "https://mastodon.social",
      order: 10,
    },
    {
      key: "visibility",
      location: "settings",
      label: "可见范围",
      input: "select",
      required: true,
      defaultValue: "public",
      options: [
        { value: "public", label: "公开（Public）" },
        { value: "unlisted", label: "不公开在时间线（Unlisted）" },
        { value: "private", label: "仅关注者可见（Private）" },
        { value: "direct", label: "仅提及对象（Direct）" },
      ],
      order: 20,
    },
    {
      key: "language",
      location: "settings",
      label: "语言代码",
      input: "text",
      required: false,
      defaultValue: "zh",
      order: 30,
    },
    {
      key: "accessToken",
      location: "credentials",
      label: "Access Token",
      input: "password",
      required: true,
      description:
        "在实例「偏好设置 → 开发 → 新建应用」获取具备 write:statuses / write:media 的令牌。",
      order: 40,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "mastodon-publish": new MastodonClientImpl(context) };
  },
  async check(context, signal) {
    const client = new MastodonClientImpl(context);
    return await client.check({ signal });
  },
});

class MastodonClientImpl implements MastodonPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<MastodonSettings, MastodonCredentials>,
  ) {}

  get settings(): MastodonSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const response = await this.context.execute(
      mastodonOp("mastodon.verify"),
      {
        url: `${this.baseUrl()}/api/v1/accounts/verify_credentials`,
        method: "GET",
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.accessToken}` },
    );
    const data = response.json<{ acct?: string; username?: string }>();
    return `已连接 Mastodon：@${data.acct ?? data.username ?? "account"}`;
  }

  async uploadMedia(
    asset: PublishingBinaryAsset,
    alt?: string,
    callContext: CallContext = {},
  ): Promise<string> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(asset.bytes)], { type: asset.mimeType }),
      asset.filename,
    );
    if (alt) form.append("description", alt.slice(0, 420));
    const response = await this.context.execute(
      mastodonOp("mastodon.upload-media"),
      {
        url: `${this.baseUrl()}/api/v2/media`,
        method: "POST",
        body: form,
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.accessToken}` },
    );
    const data = response.json<{ id?: string }>();
    if (!data.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Mastodon 未返回上传媒体 ID",
      });
    }
    return data.id;
  }

  async createStatus(
    input: { status: string; mediaIds?: string[]; inReplyToId?: string },
    callContext: CallContext = {},
  ): Promise<MastodonStatusResult> {
    const lang = this.context.settings.language.trim();
    const response = await this.context.execute(
      mastodonOp("mastodon.create-status"),
      {
        url: `${this.baseUrl()}/api/v1/statuses`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(callContext.idempotencyKey ? { "Idempotency-Key": callContext.idempotencyKey } : {}),
        },
        body: JSON.stringify({
          status: input.status,
          visibility: this.context.settings.visibility,
          ...(lang ? { language: lang } : {}),
          ...(input.mediaIds?.length ? { media_ids: input.mediaIds } : {}),
          ...(input.inReplyToId ? { in_reply_to_id: input.inReplyToId } : {}),
        }),
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.accessToken}` },
    );
    const data = response.json<{ id?: string; url?: string }>();
    if (!data.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Mastodon 未返回嘟文 ID",
      });
    }
    return { id: data.id, url: data.url };
  }

  private baseUrl(): string {
    return this.context.settings.instanceUrl.replace(/\/+$/, "");
  }
}

// ── 3. Dev.to (Forem REST API) ───────────────────────────────────────────────

export interface DevtoArticleResult {
  id: string;
  url?: string;
  published: boolean;
}

export interface DevtoPublishClient {
  readonly settings: DevtoSettings;
  createArticle(
    input: {
      title: string;
      description?: string;
      bodyMarkdown: string;
      mainImage?: string;
      tags?: string[];
    },
    context?: CallContext,
  ): Promise<DevtoArticleResult>;
}

export const DevtoPublishCapability = defineCapability<DevtoPublishClient>("devto-publish");

const devtoSettingsSchema = z.object({
  apiBaseUrl: z.string().url().default("https://dev.to/api"),
  published: z.boolean().default(false),
  tags: z.string().default(""),
  series: z.string().default(""),
});

const devtoCredentialsSchema = z.object({
  apiKey: z.string().min(1),
});

export type DevtoSettings = z.infer<typeof devtoSettingsSchema>;
type DevtoCredentials = z.infer<typeof devtoCredentialsSchema>;

const devtoOp = (name: string) => ({ name, capability: "devto-publish" });

export const devtoPublishConnector = defineConnector({
  id: ChannelId.Devto,
  version: 1,
  displayName: "Dev.to",
  description: "通过 Dev.to（Forem）官方 REST API 原生提交 Markdown 技术文章草稿或正式发布。",
  category: ConnectorCategory.Channel,
  capabilities: ["devto-publish"],
  settingsSchema: devtoSettingsSchema,
  credentialsSchema: devtoCredentialsSchema,
  fields: [
    {
      key: "apiKey",
      location: "credentials",
      label: "DEV API Key",
      input: "password",
      required: true,
      description: "在 Dev.to Settings → Extensions → DEV Community API Keys 生成。",
      order: 10,
    },
    {
      key: "published",
      location: "settings",
      label: "直接发布（关闭则保存为草稿）",
      input: "boolean",
      required: false,
      defaultValue: false,
      order: 20,
    },
    {
      key: "tags",
      location: "settings",
      label: "标签（逗号分隔，最多 4 个英文词）",
      input: "text",
      required: false,
      placeholder: "ai, webdev, typescript",
      order: 30,
    },
    {
      key: "series",
      location: "settings",
      label: "系列名称（Series，可选）",
      input: "text",
      required: false,
      order: 40,
    },
    {
      key: "apiBaseUrl",
      location: "settings",
      label: "Forem API 地址",
      input: "url",
      required: true,
      defaultValue: "https://dev.to/api",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "devto-publish": new DevtoClientImpl(context) };
  },
  async check(context, signal) {
    const client = new DevtoClientImpl(context);
    return await client.check({ signal });
  },
});

class DevtoClientImpl implements DevtoPublishClient {
  constructor(private readonly context: ConnectorCreateContext<DevtoSettings, DevtoCredentials>) {}

  get settings(): DevtoSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const response = await this.context.execute(
      devtoOp("devto.me"),
      {
        url: `${this.baseUrl()}/users/me`,
        method: "GET",
        headers: { Accept: "application/vnd.forem.api-v1+json" },
      },
      callContext,
      { "api-key": this.context.credentials.apiKey },
    );
    const data = response.json<{ username?: string; name?: string }>();
    return `已连接 Dev.to：${data.name ?? data.username ?? "account"}`;
  }

  async createArticle(
    input: {
      title: string;
      description?: string;
      bodyMarkdown: string;
      mainImage?: string;
      tags?: string[];
    },
    callContext: CallContext = {},
  ): Promise<DevtoArticleResult> {
    const tags = (
      input.tags ??
      this.context.settings.tags
        .split(",")
        .map((item) =>
          item
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9]/g, ""),
        )
        .filter(Boolean)
    ).slice(0, 4);
    const series = this.context.settings.series.trim();
    const response = await this.context.execute(
      devtoOp("devto.create-article"),
      {
        url: `${this.baseUrl()}/articles`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/vnd.forem.api-v1+json",
        },
        body: JSON.stringify({
          article: {
            title: input.title,
            published: this.context.settings.published,
            body_markdown: input.bodyMarkdown,
            ...(input.description ? { description: input.description } : {}),
            ...(input.mainImage ? { main_image: input.mainImage } : {}),
            ...(tags.length ? { tags } : {}),
            ...(series ? { series } : {}),
          },
        }),
      },
      callContext,
      { "api-key": this.context.credentials.apiKey },
    );
    const data = response.json<{ id?: number | string; url?: string; published?: boolean }>();
    if (!data.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Dev.to 未返回文章 ID",
      });
    }
    return {
      id: String(data.id),
      url: data.url,
      published: Boolean(data.published ?? this.context.settings.published),
    };
  }

  private baseUrl(): string {
    return this.context.settings.apiBaseUrl.replace(/\/+$/, "");
  }
}

// ── 4. Hashnode (GraphQL API v2) ─────────────────────────────────────────────

export interface HashnodePublishResult {
  id: string;
  url?: string;
  stage: "draft" | "published";
}

export interface HashnodePublishClient {
  readonly settings: HashnodeSettings;
  publishArticle(
    input: {
      title: string;
      subtitle?: string;
      contentMarkdown: string;
      coverImageUrl?: string;
    },
    context?: CallContext,
  ): Promise<HashnodePublishResult>;
}

export const HashnodePublishCapability =
  defineCapability<HashnodePublishClient>("hashnode-publish");

const hashnodeSettingsSchema = z.object({
  apiUrl: z.string().url().default("https://gql.hashnode.com"),
  publicationId: z.string().min(1),
  mode: z.enum(["draft", "publish"]).default("draft"),
});

const hashnodeCredentialsSchema = z.object({
  token: z.string().min(1),
});

export type HashnodeSettings = z.infer<typeof hashnodeSettingsSchema>;
type HashnodeCredentials = z.infer<typeof hashnodeCredentialsSchema>;

const hashnodeOp = (name: string) => ({ name, capability: "hashnode-publish" });

export const hashnodePublishConnector = defineConnector({
  id: ChannelId.Hashnode,
  version: 1,
  displayName: "Hashnode",
  description: "通过 Hashnode 官方 GraphQL API v2 创建技术博客草稿或正式文章。",
  category: ConnectorCategory.Channel,
  capabilities: ["hashnode-publish"],
  settingsSchema: hashnodeSettingsSchema,
  credentialsSchema: hashnodeCredentialsSchema,
  fields: [
    {
      key: "publicationId",
      location: "settings",
      label: "Publication ID",
      input: "text",
      required: true,
      description: "在 Hashnode 博客后台 URL 中可查看 Publication ID。",
      order: 10,
    },
    {
      key: "mode",
      location: "settings",
      label: "默认发布状态",
      input: "select",
      required: true,
      defaultValue: "draft",
      options: [
        { value: "draft", label: "保存为草稿（推荐）" },
        { value: "publish", label: "直接发布" },
      ],
      order: 20,
    },
    {
      key: "apiUrl",
      location: "settings",
      label: "GraphQL API 地址",
      input: "url",
      required: true,
      defaultValue: "https://gql.hashnode.com",
      order: 30,
    },
    {
      key: "token",
      location: "credentials",
      label: "Personal Access Token",
      input: "password",
      required: true,
      description: "在 Hashnode Account Settings → Developer 生成。",
      order: 40,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "hashnode-publish": new HashnodeClientImpl(context) };
  },
  async check(context, signal) {
    const client = new HashnodeClientImpl(context);
    return await client.check({ signal });
  },
});

class HashnodeClientImpl implements HashnodePublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<HashnodeSettings, HashnodeCredentials>,
  ) {}

  get settings(): HashnodeSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const data = await this.graphql<{ me?: { username?: string; name?: string } }>(
      "hashnode.check",
      "query { me { username name } }",
      {},
      callContext,
    );
    return `已连接 Hashnode：${data.me?.name ?? data.me?.username ?? "account"}`;
  }

  async publishArticle(
    input: {
      title: string;
      subtitle?: string;
      contentMarkdown: string;
      coverImageUrl?: string;
    },
    callContext: CallContext = {},
  ): Promise<HashnodePublishResult> {
    if (this.context.settings.mode === "publish") {
      const data = await this.graphql<{ publishPost?: { post?: { id?: string; url?: string } } }>(
        "hashnode.publish-post",
        `mutation PublishPost($input: PublishPostInput!) {
          publishPost(input: $input) { post { id url } }
        }`,
        {
          input: {
            publicationId: this.context.settings.publicationId,
            title: input.title,
            ...(input.subtitle ? { subtitle: input.subtitle } : {}),
            contentMarkdown: input.contentMarkdown,
            ...(input.coverImageUrl
              ? { coverImageOptions: { coverImageURL: input.coverImageUrl } }
              : {}),
          },
        },
        callContext,
      );
      const post = data.publishPost?.post;
      if (!post?.id) {
        throw new ConnectorError({ kind: "invalid_response", message: "Hashnode 未返回文章 ID" });
      }
      return { id: post.id, url: post.url, stage: "published" };
    }

    const data = await this.graphql<{ createDraft?: { draft?: { id?: string } } }>(
      "hashnode.create-draft",
      `mutation CreateDraft($input: CreateDraftInput!) {
        createDraft(input: $input) { draft { id } }
      }`,
      {
        input: {
          publicationId: this.context.settings.publicationId,
          title: input.title,
          ...(input.subtitle ? { subtitle: input.subtitle } : {}),
          contentMarkdown: input.contentMarkdown,
          ...(input.coverImageUrl
            ? { coverImageOptions: { coverImageURL: input.coverImageUrl } }
            : {}),
        },
      },
      callContext,
    );
    const draft = data.createDraft?.draft;
    if (!draft?.id) {
      throw new ConnectorError({ kind: "invalid_response", message: "Hashnode 未返回草稿 ID" });
    }
    return {
      id: draft.id,
      url: `https://hashnode.com/draft/${draft.id}`,
      stage: "draft",
    };
  }

  private async graphql<T>(
    opName: string,
    query: string,
    variables: Record<string, unknown>,
    callContext: CallContext,
  ): Promise<T> {
    const response = await this.context.execute(
      hashnodeOp(opName),
      {
        url: this.context.settings.apiUrl,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, variables }),
      },
      callContext,
      { Authorization: this.context.credentials.token },
    );
    const json = response.json<{ data?: T; errors?: Array<{ message?: string }> }>();
    if (json.errors?.length) {
      throw new ConnectorError({
        kind: "provider",
        message:
          json.errors
            .map((err) => err.message)
            .filter(Boolean)
            .join("；") || "Hashnode GraphQL 调用失败",
      });
    }
    if (!json.data) {
      throw new ConnectorError({ kind: "invalid_response", message: "Hashnode 未返回 data 字段" });
    }
    return json.data;
  }
}
