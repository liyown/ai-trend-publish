import { z } from "zod";
import { ChannelId } from "@trendpublish/contracts";
import { ConnectorError, ConnectorOutcome } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { defineCapability, type CallContext, type JsonObject } from "../types.ts";
import type { PublishingBinaryAsset } from "./publishing-core.ts";

// ── 1. Telegram Channel ──────────────────────────────────────────────────────

export interface TelegramMessageResult {
  messageId: number;
  url?: string;
}

export interface TelegramPublishClient {
  readonly settings: TelegramSettings;
  sendPhoto(
    input: { photo: PublishingBinaryAsset; captionHtml: string },
    context?: CallContext,
  ): Promise<TelegramMessageResult>;
  sendMessage(
    input: { html: string; replyToMessageId?: number },
    context?: CallContext,
  ): Promise<TelegramMessageResult>;
}

export const TelegramPublishCapability =
  defineCapability<TelegramPublishClient>("telegram-publish");

const telegramSettingsSchema = z.object({
  apiBaseUrl: z.string().url().default("https://api.telegram.org"),
  chatId: z.string().min(1),
  disableWebPagePreview: z.boolean().default(false),
  disableNotification: z.boolean().default(false),
});

const telegramCredentialsSchema = z.object({
  botToken: z.string().min(1),
});

export type TelegramSettings = z.infer<typeof telegramSettingsSchema>;
type TelegramCredentials = z.infer<typeof telegramCredentialsSchema>;

const telegramOperation = (name: string) => ({
  name,
  capability: "telegram-publish",
});

export const telegramChannelConnector = defineConnector({
  id: ChannelId.TelegramChannel,
  version: 1,
  displayName: "Telegram 频道",
  description: "通过 Telegram Bot API 向频道或群组推送图文与 HTML 分段消息。",
  category: ConnectorCategory.Channel,
  capabilities: ["telegram-publish"],
  settingsSchema: telegramSettingsSchema,
  credentialsSchema: telegramCredentialsSchema,
  fields: [
    {
      key: "chatId",
      location: "settings",
      label: "频道 / 群组 Chat ID",
      input: "text",
      required: true,
      placeholder: "@my_channel 或 -1001234567890",
      description: "Bot 需要被添加为该频道的管理员并具备发文权限。",
      order: 10,
    },
    {
      key: "disableWebPagePreview",
      location: "settings",
      label: "关闭链接预览卡片",
      input: "boolean",
      required: false,
      defaultValue: false,
      order: 20,
    },
    {
      key: "disableNotification",
      location: "settings",
      label: "静默发送（不触发通知音）",
      input: "boolean",
      required: false,
      defaultValue: false,
      order: 30,
    },
    {
      key: "apiBaseUrl",
      location: "settings",
      label: "Bot API 地址",
      input: "url",
      required: true,
      defaultValue: "https://api.telegram.org",
      order: 40,
    },
    {
      key: "botToken",
      location: "credentials",
      label: "Bot Token",
      input: "password",
      required: true,
      description: "由 @BotFather 创建 Bot 后获得的 Token。",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "telegram-publish": new TelegramClientImpl(context) };
  },
  async check(context, signal) {
    const client = new TelegramClientImpl(context);
    return await client.check({ signal });
  },
});

class TelegramClientImpl implements TelegramPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<TelegramSettings, TelegramCredentials>,
  ) {}

  get settings(): TelegramSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const response = await this.context.execute(
      telegramOperation("telegram.get-chat"),
      {
        url: `${this.botBaseUrl()}/getChat?chat_id=${encodeURIComponent(this.context.settings.chatId)}`,
        method: "GET",
      },
      callContext,
    );
    const data = response.json<{
      ok?: boolean;
      description?: string;
      result?: { title?: string; username?: string };
    }>();
    if (!data.ok) {
      throw new ConnectorError({
        kind: "provider",
        message: data.description || "Telegram 无法访问目标频道",
      });
    }
    const label = data.result?.title ?? data.result?.username ?? this.context.settings.chatId;
    return `已连接 Telegram 目标：${label}`;
  }

  async sendPhoto(
    input: { photo: PublishingBinaryAsset; captionHtml: string },
    callContext: CallContext = {},
  ): Promise<TelegramMessageResult> {
    const form = new FormData();
    form.append("chat_id", this.context.settings.chatId);
    form.append("parse_mode", "HTML");
    form.append("caption", input.captionHtml);
    if (this.context.settings.disableNotification) {
      form.append("disable_notification", "true");
    }
    form.append(
      "photo",
      new Blob([new Uint8Array(input.photo.bytes)], { type: input.photo.mimeType }),
      input.photo.filename,
    );
    const response = await this.context.execute(
      telegramOperation("telegram.send-photo"),
      {
        url: `${this.botBaseUrl()}/sendPhoto`,
        method: "POST",
        body: form,
      },
      callContext,
    );
    return this.parseMessageResponse(response.json());
  }

  async sendMessage(
    input: { html: string; replyToMessageId?: number },
    callContext: CallContext = {},
  ): Promise<TelegramMessageResult> {
    const response = await this.context.execute(
      telegramOperation("telegram.send-message"),
      {
        url: `${this.botBaseUrl()}/sendMessage`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: this.context.settings.chatId,
          text: input.html,
          parse_mode: "HTML",
          disable_web_page_preview: this.context.settings.disableWebPagePreview,
          disable_notification: this.context.settings.disableNotification,
          ...(input.replyToMessageId ? { reply_to_message_id: input.replyToMessageId } : {}),
        }),
      },
      callContext,
    );
    return this.parseMessageResponse(response.json());
  }

  private parseMessageResponse(data: unknown): TelegramMessageResult {
    const parsed = data as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number; chat?: { username?: string } };
    };
    if (!parsed.ok || !parsed.result?.message_id) {
      throw new ConnectorError({
        kind: "provider",
        message: parsed.description || "Telegram 未返回有效的消息 ID",
      });
    }
    const username =
      parsed.result.chat?.username ??
      (this.context.settings.chatId.startsWith("@")
        ? this.context.settings.chatId.slice(1)
        : undefined);
    return {
      messageId: parsed.result.message_id,
      ...(username ? { url: `https://t.me/${username}/${parsed.result.message_id}` } : {}),
    };
  }

  private botBaseUrl(): string {
    return `${this.context.settings.apiBaseUrl.replace(/\/+$/, "")}/bot${this.context.credentials.botToken}`;
  }
}

// ── 2. Discord Channel ───────────────────────────────────────────────────────

export interface DiscordPublishInput {
  content?: string;
  embedTitle?: string;
  embedDescription?: string;
  threadName?: string;
  threadId?: string;
  attachment?: PublishingBinaryAsset;
}

export interface DiscordPublishResult {
  messageId: string;
  channelId?: string;
}

export interface DiscordPublishClient {
  readonly settings: DiscordSettings;
  post(input: DiscordPublishInput, context?: CallContext): Promise<DiscordPublishResult>;
}

export const DiscordPublishCapability = defineCapability<DiscordPublishClient>("discord-publish");

const discordSettingsSchema = z.object({
  threadMode: z.enum(["channel", "forum"]).default("channel"),
  username: z.string().default(""),
});

const discordCredentialsSchema = z.object({
  webhookUrl: z.string().url(),
});

export type DiscordSettings = z.infer<typeof discordSettingsSchema>;
type DiscordCredentials = z.infer<typeof discordCredentialsSchema>;

const discordOperation = (name: string) => ({
  name,
  capability: "discord-publish",
});

export const discordPublishConnector = defineConnector({
  id: ChannelId.Discord,
  version: 1,
  displayName: "Discord",
  description: "通过 Discord Webhook 向文字频道或论坛（Forum）发布趋势帖子。",
  category: ConnectorCategory.Channel,
  capabilities: ["discord-publish"],
  settingsSchema: discordSettingsSchema,
  credentialsSchema: discordCredentialsSchema,
  fields: [
    {
      key: "webhookUrl",
      location: "credentials",
      label: "Discord Webhook URL",
      input: "password",
      required: true,
      placeholder: "https://discord.com/api/webhooks/...",
      order: 10,
    },
    {
      key: "threadMode",
      location: "settings",
      label: "目标频道类型",
      input: "select",
      required: true,
      defaultValue: "channel",
      options: [
        { value: "channel", label: "普通文字频道" },
        { value: "forum", label: "论坛频道（自动以标题创建帖子）" },
      ],
      order: 20,
    },
    {
      key: "username",
      location: "settings",
      label: "发送者显示名（可选）",
      input: "text",
      required: false,
      order: 30,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "discord-publish": new DiscordClientImpl(context) };
  },
  async check(context, signal) {
    const client = new DiscordClientImpl(context);
    return await client.check({ signal });
  },
});

class DiscordClientImpl implements DiscordPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<DiscordSettings, DiscordCredentials>,
  ) {}

  get settings(): DiscordSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const response = await this.context.execute(
      discordOperation("discord.check"),
      {
        url: this.context.credentials.webhookUrl,
        method: "GET",
      },
      callContext,
    );
    const data = response.json<{ name?: string; channel_id?: string }>();
    return `已连接 Discord Webhook（${data.name ?? data.channel_id ?? "有效"}）`;
  }

  async post(
    input: DiscordPublishInput,
    callContext: CallContext = {},
  ): Promise<DiscordPublishResult> {
    const url = new URL(this.context.credentials.webhookUrl);
    url.searchParams.set("wait", "true");
    if (input.threadId) url.searchParams.set("thread_id", input.threadId);

    const payload: JsonObject = {
      ...(this.context.settings.username.trim()
        ? { username: this.context.settings.username.trim() }
        : {}),
      ...(input.content ? { content: input.content } : {}),
      ...(input.threadName ? { thread_name: input.threadName.slice(0, 100) } : {}),
      ...(input.embedTitle || input.embedDescription
        ? {
            embeds: [
              {
                ...(input.embedTitle ? { title: input.embedTitle.slice(0, 256) } : {}),
                ...(input.embedDescription
                  ? { description: input.embedDescription.slice(0, 4096) }
                  : {}),
                ...(input.attachment
                  ? { image: { url: `attachment://${input.attachment.filename}` } }
                  : {}),
              },
            ],
          }
        : {}),
    };

    const request = input.attachment
      ? (() => {
          const form = new FormData();
          form.append("payload_json", JSON.stringify(payload));
          form.append(
            "files[0]",
            new Blob([new Uint8Array(input.attachment.bytes)], { type: input.attachment.mimeType }),
            input.attachment.filename,
          );
          return { url: url.toString(), method: "POST" as const, body: form };
        })()
      : {
          url: url.toString(),
          method: "POST" as const,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        };

    const response = await this.context.execute(
      discordOperation("discord.post"),
      request,
      callContext,
    );
    const data = response.json<{ id?: string; channel_id?: string }>();
    if (!data.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Discord Webhook 未返回消息 ID",
      });
    }
    return { messageId: data.id, channelId: data.channel_id };
  }
}

// ── 3. Yuque (语雀) ──────────────────────────────────────────────────────────

export interface YuqueDocInput {
  title: string;
  slug: string;
  bodyMarkdown: string;
  publicLevel?: number;
}

export interface YuqueDocResult {
  id: string;
  slug: string;
  url: string;
}

export interface YuquePublishClient {
  readonly settings: YuqueSettings;
  createDoc(input: YuqueDocInput, context?: CallContext): Promise<YuqueDocResult>;
}

export const YuquePublishCapability = defineCapability<YuquePublishClient>("yuque-publish");

const yuqueSettingsSchema = z.object({
  baseUrl: z.string().url().default("https://www.yuque.com"),
  groupLogin: z.string().min(1),
  bookSlug: z.string().min(1),
  publicLevel: z.enum(["0", "1", "2"]).default("0"),
});

const yuqueCredentialsSchema = z.object({
  token: z.string().min(1),
});

export type YuqueSettings = z.infer<typeof yuqueSettingsSchema>;
type YuqueCredentials = z.infer<typeof yuqueCredentialsSchema>;

const yuqueOperation = (name: string) => ({
  name,
  capability: "yuque-publish",
});

export const yuquePublishConnector = defineConnector({
  id: ChannelId.Yuque,
  version: 1,
  displayName: "语雀",
  description: "通过语雀 Open API 将 Markdown 文章写入指定知识库。",
  category: ConnectorCategory.Channel,
  capabilities: ["yuque-publish"],
  settingsSchema: yuqueSettingsSchema,
  credentialsSchema: yuqueCredentialsSchema,
  fields: [
    {
      key: "groupLogin",
      location: "settings",
      label: "团队或个人路径（Login）",
      input: "text",
      required: true,
      placeholder: "my-team",
      order: 10,
    },
    {
      key: "bookSlug",
      location: "settings",
      label: "知识库路径（Slug）",
      input: "text",
      required: true,
      placeholder: "ai-daily",
      order: 20,
    },
    {
      key: "publicLevel",
      location: "settings",
      label: "文档可见性",
      input: "select",
      required: true,
      defaultValue: "0",
      options: [
        { value: "0", label: "私密（仅知识库成员可见）" },
        { value: "1", label: "互联网公开" },
        { value: "2", label: "空间/企业内公开" },
      ],
      order: 30,
    },
    {
      key: "baseUrl",
      location: "settings",
      label: "语雀服务地址",
      input: "url",
      required: true,
      defaultValue: "https://www.yuque.com",
      order: 40,
    },
    {
      key: "token",
      location: "credentials",
      label: "X-Auth-Token",
      input: "password",
      required: true,
      description: "在语雀「账户设置 → Token」中生成具备文档写入权限的令牌。",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "yuque-publish": new YuqueClientImpl(context) };
  },
  async check(context, signal) {
    const client = new YuqueClientImpl(context);
    return await client.check({ signal });
  },
});

class YuqueClientImpl implements YuquePublishClient {
  constructor(private readonly context: ConnectorCreateContext<YuqueSettings, YuqueCredentials>) {}

  get settings(): YuqueSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const { groupLogin, bookSlug } = this.context.settings;
    const response = await this.context.execute(
      yuqueOperation("yuque.check"),
      {
        url: `${this.baseUrl()}/api/v2/repos/${encodeURIComponent(groupLogin)}/${encodeURIComponent(bookSlug)}`,
        method: "GET",
        headers: { "User-Agent": "TrendPublish/4" },
      },
      callContext,
      { "X-Auth-Token": this.context.credentials.token },
    );
    const data = response.json<{ data?: { name?: string } }>();
    return `已连接语雀知识库：${data.data?.name ?? `${groupLogin}/${bookSlug}`}`;
  }

  async createDoc(input: YuqueDocInput, callContext: CallContext = {}): Promise<YuqueDocResult> {
    const { groupLogin, bookSlug } = this.context.settings;
    const publicLevel = input.publicLevel ?? Number.parseInt(this.context.settings.publicLevel, 10);
    const response = await this.context.execute(
      yuqueOperation("yuque.create-doc"),
      {
        url: `${this.baseUrl()}/api/v2/repos/${encodeURIComponent(groupLogin)}/${encodeURIComponent(bookSlug)}/docs`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "TrendPublish/4",
        },
        body: JSON.stringify({
          title: input.title,
          slug: input.slug,
          format: "markdown",
          body: input.bodyMarkdown,
          public: publicLevel,
        }),
      },
      callContext,
      { "X-Auth-Token": this.context.credentials.token },
    );
    const doc = response.json<{ data?: { id?: number | string; slug?: string } }>().data;
    if (!doc?.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "语雀未返回已创建文档的 ID",
      });
    }
    const slug = doc.slug ?? input.slug;
    return {
      id: String(doc.id),
      slug,
      url: `${this.baseUrl()}/${encodeURIComponent(groupLogin)}/${encodeURIComponent(bookSlug)}/${encodeURIComponent(slug)}`,
    };
  }

  private baseUrl(): string {
    return this.context.settings.baseUrl.replace(/\/+$/, "");
  }
}

// ── 4. Notion ────────────────────────────────────────────────────────────────

export interface NotionPageInput {
  title: string;
  summary?: string;
  coverUrl?: string;
  blocks: JsonObject[];
}

export interface NotionPageResult {
  id: string;
  url?: string;
}

export interface NotionPublishClient {
  readonly settings: NotionSettings;
  createPage(input: NotionPageInput, context?: CallContext): Promise<NotionPageResult>;
}

export const NotionPublishCapability = defineCapability<NotionPublishClient>("notion-publish");

const notionSettingsSchema = z.object({
  apiBaseUrl: z.string().url().default("https://api.notion.com"),
  databaseId: z.string().min(1),
  titleProperty: z.string().min(1).default("Name"),
  summaryProperty: z.string().default(""),
});

const notionCredentialsSchema = z.object({
  token: z.string().min(1),
});

export type NotionSettings = z.infer<typeof notionSettingsSchema>;
type NotionCredentials = z.infer<typeof notionCredentialsSchema>;

const notionOperation = (name: string) => ({
  name,
  capability: "notion-publish",
});

const NOTION_VERSION = "2022-06-28";

export const notionPublishConnector = defineConnector({
  id: ChannelId.Notion,
  version: 1,
  displayName: "Notion",
  description: "通过 Notion Open API 在指定 Database 中创建结构化页面与正文块。",
  category: ConnectorCategory.Channel,
  capabilities: ["notion-publish"],
  settingsSchema: notionSettingsSchema,
  credentialsSchema: notionCredentialsSchema,
  fields: [
    {
      key: "databaseId",
      location: "settings",
      label: "Database ID",
      input: "text",
      required: true,
      description: "请确保已在 Notion 中将该 Database 授权给对应的 Internal Integration。",
      order: 10,
    },
    {
      key: "titleProperty",
      location: "settings",
      label: "标题字段名",
      input: "text",
      required: true,
      defaultValue: "Name",
      order: 20,
    },
    {
      key: "summaryProperty",
      location: "settings",
      label: "摘要字段名（可选，Rich Text）",
      input: "text",
      required: false,
      placeholder: "Summary",
      order: 30,
    },
    {
      key: "apiBaseUrl",
      location: "settings",
      label: "Notion API 地址",
      input: "url",
      required: true,
      defaultValue: "https://api.notion.com",
      order: 40,
    },
    {
      key: "token",
      location: "credentials",
      label: "Integration Token",
      input: "password",
      required: true,
      placeholder: "ntn_... 或 secret_...",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "notion-publish": new NotionClientImpl(context) };
  },
  async check(context, signal) {
    const client = new NotionClientImpl(context);
    return await client.check({ signal });
  },
});

class NotionClientImpl implements NotionPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<NotionSettings, NotionCredentials>,
  ) {}

  get settings(): NotionSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const response = await this.context.execute(
      notionOperation("notion.check"),
      {
        url: `${this.baseUrl()}/v1/databases/${encodeURIComponent(this.context.settings.databaseId)}`,
        method: "GET",
        headers: { "Notion-Version": NOTION_VERSION },
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.token}` },
    );
    const data = response.json<{ title?: Array<{ plain_text?: string }> }>();
    const title = data.title
      ?.map((item) => item.plain_text ?? "")
      .join("")
      .trim();
    return `已连接 Notion 数据库${title ? `：${title}` : ""}`;
  }

  async createPage(
    input: NotionPageInput,
    callContext: CallContext = {},
  ): Promise<NotionPageResult> {
    const properties: JsonObject = {
      [this.context.settings.titleProperty]: {
        title: [{ type: "text", text: { content: input.title.slice(0, 1900) } }],
      },
    };
    const summaryProp = this.context.settings.summaryProperty.trim();
    if (summaryProp && input.summary?.trim()) {
      properties[summaryProp] = {
        rich_text: [{ type: "text", text: { content: input.summary.trim().slice(0, 1900) } }],
      };
    }

    const firstBatch = input.blocks.slice(0, 100);
    const response = await this.context.execute(
      notionOperation("notion.create-page"),
      {
        url: `${this.baseUrl()}/v1/pages`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Notion-Version": NOTION_VERSION,
        },
        body: JSON.stringify({
          parent: { database_id: this.context.settings.databaseId },
          properties,
          ...(input.coverUrl?.startsWith("https://")
            ? { cover: { type: "external", external: { url: input.coverUrl } } }
            : {}),
          children: firstBatch,
        }),
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.token}` },
    );
    const page = response.json<{ id?: string; url?: string }>();
    if (!page.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Notion 未返回已创建页面的 ID，无法确认页面是否已创建",
        outcome: ConnectorOutcome.Unknown,
      });
    }

    for (let offset = 100; offset < input.blocks.length; offset += 100) {
      const batch = input.blocks.slice(offset, offset + 100);
      try {
        await this.context.execute(
          notionOperation("notion.append-blocks"),
          {
            url: `${this.baseUrl()}/v1/blocks/${encodeURIComponent(page.id)}/children`,
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "Notion-Version": NOTION_VERSION,
            },
            body: JSON.stringify({ children: batch }),
          },
          callContext,
          { Authorization: `Bearer ${this.context.credentials.token}` },
        );
      } catch (error) {
        // The page already exists, so a failed block append is not a safe-to-retry deterministic
        // failure: retrying createPage would create a duplicate Notion page.
        const message = `Notion 页面已创建（id=${page.id}），但追加正文块失败，结果未知：${
          error instanceof Error ? error.message : String(error)
        }`;
        if (error instanceof ConnectorError) {
          throw error.withContext({ outcome: ConnectorOutcome.Unknown, message });
        }
        throw new ConnectorError({
          kind: "provider",
          message,
          outcome: ConnectorOutcome.Unknown,
          cause: error,
        });
      }
    }

    return { id: page.id, url: page.url };
  }

  private baseUrl(): string {
    return this.context.settings.apiBaseUrl.replace(/\/+$/, "");
  }
}

// ── 5. Postiz Gateway (Delivery) & Postiz Channel ────────────────────────────

export interface PostizIntegrationInfo {
  id: string;
  name: string;
  identifier?: string;
}

export interface PostizUploadedMedia {
  id: string;
  path: string;
}

export interface PostizCreatePostInput {
  integrationId: string;
  providerType: string;
  postType: "draft" | "now";
  content: string;
  title?: string;
  media?: PostizUploadedMedia[];
}

export interface PostizCreatePostResult {
  id: string;
  url?: string;
}

export interface PostizGatewayClient {
  listIntegrations(context?: CallContext): Promise<PostizIntegrationInfo[]>;
  uploadMedia(asset: PublishingBinaryAsset, context?: CallContext): Promise<PostizUploadedMedia>;
  createPost(input: PostizCreatePostInput, context?: CallContext): Promise<PostizCreatePostResult>;
}

export interface PostizPublishClient {
  readonly settings: PostizChannelSettings;
  readonly hasDirectCredentials: boolean;
  uploadMedia(asset: PublishingBinaryAsset, context?: CallContext): Promise<PostizUploadedMedia>;
  createPost(input: PostizCreatePostInput, context?: CallContext): Promise<PostizCreatePostResult>;
}

export const PostizGatewayCapability = defineCapability<PostizGatewayClient>("postiz-gateway");
export const PostizPublishCapability = defineCapability<PostizPublishClient>("postiz-publish");

const postizGatewaySettingsSchema = z.object({
  baseUrl: z.string().url().default("https://api.postiz.com"),
});

const postizGatewayCredentialsSchema = z.object({
  apiKey: z.string().min(1),
});

type PostizGatewaySettings = z.infer<typeof postizGatewaySettingsSchema>;
type PostizGatewayCredentials = z.infer<typeof postizGatewayCredentialsSchema>;

const postizChannelSettingsSchema = z.object({
  baseUrl: z.string().url().default("https://api.postiz.com"),
  integrationId: z.string().min(1),
  providerType: z
    .enum([
      "x",
      "linkedin",
      "bluesky",
      "threads",
      "mastodon",
      "devto",
      "hashnode",
      "medium",
      "reddit",
      "other",
    ])
    .default("x"),
  postType: z.enum(["draft", "now"]).default("draft"),
});

const postizChannelCredentialsSchema = z.object({
  apiKey: z.string().min(1).optional(),
});

export type PostizChannelSettings = z.infer<typeof postizChannelSettingsSchema>;
type PostizChannelCredentials = z.infer<typeof postizChannelCredentialsSchema>;

export const postizGatewayConnector = defineConnector({
  id: "postiz-gateway",
  version: 1,
  displayName: "Postiz 社媒网关",
  description: "统一对接自托管或云端 Postiz 实例，作为 X / LinkedIn / Bluesky 等社媒发布底座。",
  category: ConnectorCategory.Delivery,
  group: "社媒发布网关",
  capabilities: ["postiz-gateway"],
  settingsSchema: postizGatewaySettingsSchema,
  credentialsSchema: postizGatewayCredentialsSchema,
  fields: [
    {
      key: "baseUrl",
      location: "settings",
      label: "Postiz API 地址",
      input: "url",
      required: true,
      defaultValue: "https://api.postiz.com",
      placeholder: "https://api.postiz.com 或自建实例地址",
      order: 10,
    },
    {
      key: "apiKey",
      location: "credentials",
      label: "Postiz Public API Key",
      input: "password",
      required: true,
      description: "测试连接时将列出已绑定的社媒 Integration ID，方便在发布账号中复用。",
      order: 20,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "postiz-gateway": new PostizGatewayClientImpl(context) };
  },
  async check(context, signal) {
    const client = new PostizGatewayClientImpl(context);
    const integrations = await client.listIntegrations({ signal });
    const preview = integrations
      .slice(0, 5)
      .map((item) => `${item.name}(${item.id})`)
      .join("、");
    return integrations.length
      ? `已连接 Postiz，共 ${integrations.length} 个集成账号：${preview}`
      : "已连接 Postiz，但当前尚未绑定任何社媒集成账号";
  },
});

export const postizPublishConnector = defineConnector({
  id: ChannelId.Postiz,
  version: 1,
  displayName: "Postiz 社媒账号",
  description: "通过 Postiz Public API 发布到 X / LinkedIn / Bluesky / Threads / Dev.to 等渠道。",
  category: ConnectorCategory.Channel,
  capabilities: ["postiz-publish"],
  settingsSchema: postizChannelSettingsSchema,
  credentialsSchema: postizChannelCredentialsSchema,
  fields: [
    {
      key: "integrationId",
      location: "settings",
      label: "Postiz Integration ID",
      input: "text",
      required: true,
      description: "可在「连接 → 发布扩展与网关 → Postiz 社媒网关」点击测试连接获取。",
      order: 10,
    },
    {
      key: "providerType",
      location: "settings",
      label: "目标社媒类型",
      input: "select",
      required: true,
      defaultValue: "x",
      options: [
        { value: "x", label: "X (Twitter)" },
        { value: "linkedin", label: "LinkedIn" },
        { value: "bluesky", label: "Bluesky" },
        { value: "threads", label: "Threads" },
        { value: "mastodon", label: "Mastodon" },
        { value: "devto", label: "Dev.to" },
        { value: "hashnode", label: "Hashnode" },
        { value: "medium", label: "Medium" },
        { value: "reddit", label: "Reddit" },
        { value: "other", label: "其他 Postiz 渠道" },
      ],
      order: 20,
    },
    {
      key: "postType",
      location: "settings",
      label: "默认发布状态",
      input: "select",
      required: true,
      defaultValue: "draft",
      options: [
        { value: "draft", label: "保存为草稿（推荐）" },
        { value: "now", label: "立即发布" },
      ],
      order: 30,
    },
    {
      key: "baseUrl",
      location: "settings",
      label: "Postiz API 地址",
      input: "url",
      required: true,
      defaultValue: "https://api.postiz.com",
      order: 40,
    },
    {
      key: "apiKey",
      location: "credentials",
      label: "Postiz API Key（可选）",
      input: "password",
      required: false,
      description: "可留空并在下一步「辅助能力」中关联共享的 Postiz 社媒网关连接。",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "postiz-publish": new PostizChannelClientImpl(context) };
  },
  async check(context, signal) {
    if (!context.credentials.apiKey) {
      return "未填写独立 API Key；请确保在下一步「辅助能力」中关联已验证的 Postiz 社媒网关。";
    }
    const gateway = new PostizGatewayClientImpl({
      ...context,
      settings: { baseUrl: context.settings.baseUrl },
      credentials: { apiKey: context.credentials.apiKey },
    });
    const integrations = await gateway.listIntegrations({ signal });
    const matched = integrations.find((item) => item.id === context.settings.integrationId);
    if (!matched) {
      throw new ConnectorError({
        kind: "provider",
        message: `Postiz 中未找到 Integration ID：${context.settings.integrationId}`,
      });
    }
    return `已匹配 Postiz 集成账号：${matched.name} (${matched.id})`;
  },
});

class PostizGatewayClientImpl implements PostizGatewayClient {
  constructor(
    private readonly context: ConnectorCreateContext<
      PostizGatewaySettings,
      PostizGatewayCredentials
    >,
    private readonly capability = "postiz-gateway",
  ) {}

  async listIntegrations(callContext: CallContext = {}): Promise<PostizIntegrationInfo[]> {
    const response = await this.context.execute(
      { name: "postiz.integrations", capability: this.capability },
      {
        url: `${this.baseUrl()}/public/v1/integrations`,
        method: "GET",
      },
      callContext,
      { Authorization: this.context.credentials.apiKey },
    );
    const raw = response.json<unknown>();
    const list = Array.isArray(raw) ? raw : [];
    return list
      .map((item) => {
        const record = item as Record<string, unknown>;
        const id = typeof record.id === "string" ? record.id : undefined;
        if (!id) return undefined;
        return {
          id,
          name:
            typeof record.name === "string" && record.name.trim()
              ? record.name
              : typeof record.identifier === "string"
                ? record.identifier
                : id,
          ...(typeof record.identifier === "string" ? { identifier: record.identifier } : {}),
        };
      })
      .filter((item): item is PostizIntegrationInfo => Boolean(item));
  }

  async uploadMedia(
    asset: PublishingBinaryAsset,
    callContext: CallContext = {},
  ): Promise<PostizUploadedMedia> {
    const form = new FormData();
    form.append(
      "file",
      new Blob([new Uint8Array(asset.bytes)], { type: asset.mimeType }),
      asset.filename,
    );
    const response = await this.context.execute(
      { name: "postiz.upload", capability: this.capability },
      {
        url: `${this.baseUrl()}/public/v1/upload`,
        method: "POST",
        body: form,
      },
      callContext,
      { Authorization: this.context.credentials.apiKey },
    );
    const data = response.json<{ id?: string; path?: string }>();
    if (!data.id || !data.path) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Postiz 未返回上传后的媒体 ID 与路径",
      });
    }
    return { id: data.id, path: data.path };
  }

  async createPost(
    input: PostizCreatePostInput,
    callContext: CallContext = {},
  ): Promise<PostizCreatePostResult> {
    const response = await this.context.execute(
      { name: "postiz.create-post", capability: this.capability },
      {
        url: `${this.baseUrl()}/public/v1/posts`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: input.postType,
          date: new Date().toISOString(),
          shortLink: false,
          tags: [],
          posts: [
            {
              integration: { id: input.integrationId },
              value: [
                {
                  content: input.content,
                  image: (input.media ?? []).map((item) => ({ id: item.id, path: item.path })),
                },
              ],
              settings: {
                __type: input.providerType,
                ...(input.title ? { title: input.title } : {}),
              },
            },
          ],
        }),
      },
      callContext,
      { Authorization: this.context.credentials.apiKey },
    );
    const data = response.json<
      | Array<{ postId?: string; id?: string; releaseURL?: string }>
      | { postId?: string; id?: string; releaseURL?: string }
    >();
    const first = Array.isArray(data) ? data[0] : data;
    const id = first?.postId ?? first?.id;
    if (!id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Postiz 未返回创建后的发布记录 ID",
      });
    }
    return { id, ...(first?.releaseURL ? { url: first.releaseURL } : {}) };
  }

  private baseUrl(): string {
    return this.context.settings.baseUrl.replace(/\/+$/, "");
  }
}

class PostizChannelClientImpl implements PostizPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<
      PostizChannelSettings,
      PostizChannelCredentials
    >,
  ) {}

  get settings(): PostizChannelSettings {
    return this.context.settings;
  }

  get hasDirectCredentials(): boolean {
    return Boolean(this.context.credentials.apiKey?.trim());
  }

  async uploadMedia(
    asset: PublishingBinaryAsset,
    callContext: CallContext = {},
  ): Promise<PostizUploadedMedia> {
    return await this.directGateway().uploadMedia(asset, callContext);
  }

  async createPost(
    input: PostizCreatePostInput,
    callContext: CallContext = {},
  ): Promise<PostizCreatePostResult> {
    return await this.directGateway().createPost(input, callContext);
  }

  private directGateway(): PostizGatewayClientImpl {
    const apiKey = this.context.credentials.apiKey?.trim();
    if (!apiKey) {
      throw new ConnectorError({
        kind: "invalid_request",
        message: "Postiz 账号未填写 API Key，且未关联共享 Postiz 社媒网关",
      });
    }
    return new PostizGatewayClientImpl(
      {
        ...this.context,
        settings: { baseUrl: this.context.settings.baseUrl },
        credentials: { apiKey },
      },
      "postiz-publish",
    );
  }
}
