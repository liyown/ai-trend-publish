import { z } from "zod";
import { ChannelId } from "@trendpublish/contracts";
import { ConnectorError } from "../errors.ts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { defineCapability, type CallContext, type JsonObject, type JsonValue } from "../types.ts";

export interface PublishingBinaryAsset {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
  sourceUrl?: string;
}

// ── Webhook Publish ──────────────────────────────────────────────────────────

export interface WebhookPublishInput {
  event?: string;
  payload: JsonObject;
}

export interface WebhookPublishResult {
  externalId?: string;
  url?: string;
  raw?: JsonValue;
}

export interface WebhookPublishClient {
  publish(input: WebhookPublishInput, context?: CallContext): Promise<WebhookPublishResult>;
}

export const WebhookPublishCapability = defineCapability<WebhookPublishClient>("webhook-publish");

const webhookSettingsSchema = z.object({
  url: z.string().url(),
  method: z.enum(["POST", "PUT"]).default("POST"),
  eventName: z.string().min(1).default("publication.published"),
  includeHtml: z.boolean().default(true),
});

const webhookCredentialsSchema = z.object({
  signingSecret: z.string().min(1).optional(),
  bearerToken: z.string().min(1).optional(),
});

type WebhookSettings = z.infer<typeof webhookSettingsSchema>;
type WebhookCredentials = z.infer<typeof webhookCredentialsSchema>;

const webhookPublishOperation = {
  name: "webhook.publish",
  capability: "webhook-publish",
} as const;
const webhookCheckOperation = {
  name: "webhook.check",
  capability: "webhook-publish",
} as const;

export const webhookPublishConnector = defineConnector({
  id: ChannelId.Webhook,
  version: 1,
  displayName: "通用 Webhook",
  description: "以标准 JSON、幂等键与可选 HMAC-SHA256 签名推送到自建站点、n8n 或 Make。",
  category: ConnectorCategory.Channel,
  capabilities: ["webhook-publish"],
  settingsSchema: webhookSettingsSchema,
  credentialsSchema: webhookCredentialsSchema,
  fields: [
    {
      key: "url",
      location: "settings",
      label: "目标 Webhook 地址",
      input: "url",
      required: true,
      placeholder: "https://example.com/webhooks/trendpublish",
      order: 10,
    },
    {
      key: "method",
      location: "settings",
      label: "请求方法",
      input: "select",
      required: true,
      defaultValue: "POST",
      options: [
        { value: "POST", label: "POST" },
        { value: "PUT", label: "PUT" },
      ],
      order: 20,
    },
    {
      key: "eventName",
      location: "settings",
      label: "事件名称",
      input: "text",
      required: true,
      defaultValue: "publication.published",
      order: 30,
    },
    {
      key: "includeHtml",
      location: "settings",
      label: "附带渲染 HTML",
      input: "boolean",
      required: false,
      defaultValue: true,
      order: 40,
    },
    {
      key: "signingSecret",
      location: "credentials",
      label: "签名密钥（HMAC-SHA256）",
      input: "password",
      required: false,
      description: "可选；填写后将在 X-TrendPublish-Signature 中附带 sha256 签名。",
      order: 50,
    },
    {
      key: "bearerToken",
      location: "credentials",
      label: "Bearer Token",
      input: "password",
      required: false,
      description: "可选；填写后将作为 Authorization: Bearer 凭证发送。",
      order: 60,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "webhook-publish": new WebhookClientImpl(context) };
  },
  async check(context, signal) {
    const client = new WebhookClientImpl(context);
    await client.check({ signal });
    return "Webhook 测试推送成功";
  },
});

class WebhookClientImpl implements WebhookPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<WebhookSettings, WebhookCredentials>,
  ) {}

  async check(callContext: CallContext = {}): Promise<void> {
    await this.send(
      webhookCheckOperation,
      {
        event: "connection.check",
        sentAt: new Date().toISOString(),
        source: "trendpublish",
      },
      callContext,
    );
  }

  async publish(
    input: WebhookPublishInput,
    callContext: CallContext = {},
  ): Promise<WebhookPublishResult> {
    const body: JsonObject = {
      event: input.event ?? this.context.settings.eventName,
      sentAt: new Date().toISOString(),
      data: input.payload,
    };
    const response = await this.send(webhookPublishOperation, body, callContext);
    const parsed = tryJsonObject(response.text());
    const externalId = firstNonEmptyString(
      parsed?.id,
      parsed?.externalId,
      parsed?.postId,
      parsed?.requestId,
    );
    const url = firstNonEmptyString(parsed?.url, parsed?.link, parsed?.permalink);
    return {
      ...(externalId ? { externalId } : {}),
      ...(url ? { url } : {}),
      ...(parsed ? { raw: parsed } : {}),
    };
  }

  private async send(
    operation: typeof webhookPublishOperation | typeof webhookCheckOperation,
    payload: JsonObject,
    callContext: CallContext,
  ) {
    const serialized = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const headers: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
      "X-TrendPublish-Timestamp": timestamp,
      ...(callContext.idempotencyKey ? { "X-Idempotency-Key": callContext.idempotencyKey } : {}),
    };
    const credentialHeaders: Record<string, string> = {};
    if (this.context.credentials.bearerToken) {
      credentialHeaders["Authorization"] = `Bearer ${this.context.credentials.bearerToken}`;
    }
    if (this.context.credentials.signingSecret) {
      const signature = await signHmacSha256Hex(
        this.context.credentials.signingSecret,
        `${timestamp}.${serialized}`,
      );
      credentialHeaders["X-TrendPublish-Signature"] = `sha256=${signature}`;
    }
    return await this.context.execute(
      operation,
      {
        url: this.context.settings.url,
        method: this.context.settings.method,
        headers,
        body: serialized,
      },
      callContext,
      credentialHeaders,
    );
  }
}

// ── GitHub Markdown Publish ──────────────────────────────────────────────────

export interface GitHubFileCommitInput {
  path: string;
  contentBase64: string;
  message: string;
  branch?: string;
}

export interface GitHubFileCommitResult {
  commitSha?: string;
  htmlUrl?: string;
  path: string;
}

export interface GitHubPullRequestInput {
  title: string;
  head: string;
  base: string;
  body: string;
}

export interface GitHubPullRequestResult {
  number: number;
  htmlUrl: string;
}

export interface GitHubMarkdownClient {
  readonly settings: GitHubSettings;
  ensureBranch(branchName: string, baseBranch: string, context?: CallContext): Promise<void>;
  upsertFile(input: GitHubFileCommitInput, context?: CallContext): Promise<GitHubFileCommitResult>;
  createPullRequest(
    input: GitHubPullRequestInput,
    context?: CallContext,
  ): Promise<GitHubPullRequestResult>;
}

export const GitHubMarkdownCapability =
  defineCapability<GitHubMarkdownClient>("github-markdown-publish");

const githubSettingsSchema = z.object({
  apiBaseUrl: z.string().url().default("https://api.github.com"),
  owner: z.string().min(1),
  repo: z.string().min(1),
  branch: z.string().min(1).default("main"),
  contentDir: z.string().min(1).default("src/content/posts"),
  assetDir: z.string().default("public/images/posts"),
  assetPublicPrefix: z.string().default("/images/posts"),
  commitMode: z.enum(["direct", "pull-request"]).default("direct"),
  frontmatterPreset: z.enum(["standard", "astro", "hugo"]).default("standard"),
});

const githubCredentialsSchema = z.object({
  token: z.string().min(1),
});

export type GitHubSettings = z.infer<typeof githubSettingsSchema>;
type GitHubCredentials = z.infer<typeof githubCredentialsSchema>;

const githubOperation = (name: string) => ({
  name,
  capability: "github-markdown-publish",
});

export const githubMarkdownConnector = defineConnector({
  id: ChannelId.GitHubMarkdown,
  version: 1,
  displayName: "GitHub Markdown",
  description: "通过 GitHub API 提交 Markdown 与静态图片到仓库（支持直推分支或自动创建 PR）。",
  category: ConnectorCategory.Channel,
  capabilities: ["github-markdown-publish"],
  settingsSchema: githubSettingsSchema,
  credentialsSchema: githubCredentialsSchema,
  fields: [
    {
      key: "owner",
      location: "settings",
      label: "仓库所有者（Owner / Org）",
      input: "text",
      required: true,
      placeholder: "octocat",
      order: 10,
    },
    {
      key: "repo",
      location: "settings",
      label: "仓库名称（Repo）",
      input: "text",
      required: true,
      placeholder: "my-blog",
      order: 20,
    },
    {
      key: "branch",
      location: "settings",
      label: "目标分支",
      input: "text",
      required: true,
      defaultValue: "main",
      order: 30,
    },
    {
      key: "commitMode",
      location: "settings",
      label: "提交方式",
      input: "select",
      required: true,
      defaultValue: "direct",
      options: [
        { value: "direct", label: "直接提交到目标分支" },
        { value: "pull-request", label: "新建分支并提交 Pull Request" },
      ],
      order: 40,
    },
    {
      key: "contentDir",
      location: "settings",
      label: "文章目录",
      input: "text",
      required: true,
      defaultValue: "src/content/posts",
      order: 50,
    },
    {
      key: "assetDir",
      location: "settings",
      label: "图片仓库目录",
      input: "text",
      required: false,
      defaultValue: "public/images/posts",
      order: 60,
    },
    {
      key: "assetPublicPrefix",
      location: "settings",
      label: "图片公开访问前缀",
      input: "text",
      required: false,
      defaultValue: "/images/posts",
      order: 70,
    },
    {
      key: "frontmatterPreset",
      location: "settings",
      label: "Frontmatter 预设",
      input: "select",
      required: true,
      defaultValue: "standard",
      options: [
        { value: "standard", label: "标准（title / description / date / cover）" },
        { value: "astro", label: "Astro（title / description / pubDate / heroImage）" },
        { value: "hugo", label: "Hugo（title / summary / date / draft）" },
      ],
      order: 80,
    },
    {
      key: "apiBaseUrl",
      location: "settings",
      label: "GitHub API 地址",
      input: "url",
      required: true,
      defaultValue: "https://api.github.com",
      order: 90,
    },
    {
      key: "token",
      location: "credentials",
      label: "Personal Access Token",
      input: "password",
      required: true,
      description: "需要目标仓库的 Contents 读写权限（PR 模式还需 Pull requests 权限）。",
      order: 100,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "github-markdown-publish": new GitHubMarkdownClientImpl(context) };
  },
  async check(context, signal) {
    const client = new GitHubMarkdownClientImpl(context);
    return await client.check({ signal });
  },
});

class GitHubMarkdownClientImpl implements GitHubMarkdownClient {
  constructor(
    private readonly context: ConnectorCreateContext<GitHubSettings, GitHubCredentials>,
  ) {}

  get settings(): GitHubSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const { owner, repo } = this.context.settings;
    const response = await this.request(
      githubOperation("github.check"),
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      "GET",
      undefined,
      callContext,
    );
    const data = response.json<{ full_name?: string; default_branch?: string }>();
    return `已连接 GitHub 仓库 ${data.full_name ?? `${owner}/${repo}`}`;
  }

  async ensureBranch(
    branchName: string,
    baseBranch: string,
    callContext: CallContext = {},
  ): Promise<void> {
    const { owner, repo } = this.context.settings;
    const baseRef = await this.request(
      githubOperation("github.get-ref"),
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodePathSegments(baseBranch)}`,
      "GET",
      undefined,
      callContext,
    );
    const baseSha = baseRef.json<{ object?: { sha?: string } }>().object?.sha;
    if (!baseSha) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: `无法获取基准分支 ${baseBranch} 的最新 commit SHA`,
      });
    }
    try {
      await this.request(
        githubOperation("github.create-ref"),
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs`,
        "POST",
        { ref: `refs/heads/${branchName}`, sha: baseSha },
        callContext,
      );
    } catch (error) {
      if (error instanceof ConnectorError && error.statusCode === 422) {
        return;
      }
      throw error;
    }
  }

  async upsertFile(
    input: GitHubFileCommitInput,
    callContext: CallContext = {},
  ): Promise<GitHubFileCommitResult> {
    const { owner, repo } = this.context.settings;
    const branch = input.branch ?? this.context.settings.branch;
    const encodedPath = encodePathSegments(input.path);
    let existingSha: string | undefined;
    try {
      const existing = await this.request(
        githubOperation("github.get-content"),
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`,
        "GET",
        undefined,
        callContext,
      );
      existingSha = existing.json<{ sha?: string }>().sha;
    } catch (error) {
      if (!(error instanceof ConnectorError && error.statusCode === 404)) throw error;
    }
    const response = await this.request(
      githubOperation("github.upsert-content"),
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodedPath}`,
      "PUT",
      {
        message: input.message,
        content: input.contentBase64,
        branch,
        ...(existingSha ? { sha: existingSha } : {}),
      },
      callContext,
    );
    const data = response.json<{
      commit?: { sha?: string; html_url?: string };
      content?: { html_url?: string; path?: string };
    }>();
    return {
      commitSha: data.commit?.sha,
      htmlUrl: data.content?.html_url ?? data.commit?.html_url,
      path: data.content?.path ?? input.path,
    };
  }

  async createPullRequest(
    input: GitHubPullRequestInput,
    callContext: CallContext = {},
  ): Promise<GitHubPullRequestResult> {
    const { owner, repo } = this.context.settings;
    const response = await this.request(
      githubOperation("github.create-pr"),
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls`,
      "POST",
      {
        title: input.title,
        head: input.head,
        base: input.base,
        body: input.body,
      },
      callContext,
    );
    const data = response.json<{ number?: number; html_url?: string }>();
    if (!data.number || !data.html_url) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "GitHub 未返回有效的 Pull Request 编号与链接",
      });
    }
    return { number: data.number, htmlUrl: data.html_url };
  }

  private async request(
    operation: { name: string; capability: string },
    path: string,
    method: "GET" | "POST" | "PUT",
    body: JsonObject | undefined,
    callContext: CallContext,
  ) {
    const base = this.context.settings.apiBaseUrl.replace(/\/+$/, "");
    return await this.context.execute(
      operation,
      {
        url: `${base}${path}`,
        method,
        headers: {
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "TrendPublish/4",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      callContext,
      { Authorization: `Bearer ${this.context.credentials.token}` },
    );
  }
}

// ── Ghost Admin API Publish ──────────────────────────────────────────────────

export interface GhostPostInput {
  title: string;
  html: string;
  excerpt?: string;
  featureImageUrl?: string;
  status?: "draft" | "published";
  tags?: string[];
  newsletter?: string;
}

export interface GhostPostResult {
  id: string;
  url?: string;
  status: string;
}

export interface GhostPublishClient {
  readonly settings: GhostSettings;
  uploadImage(asset: PublishingBinaryAsset, context?: CallContext): Promise<string>;
  createPost(input: GhostPostInput, context?: CallContext): Promise<GhostPostResult>;
}

export const GhostPublishCapability = defineCapability<GhostPublishClient>("ghost-publish");

const ghostSettingsSchema = z.object({
  siteUrl: z.string().url(),
  status: z.enum(["draft", "published"]).default("draft"),
  tags: z.string().default(""),
  newsletter: z.string().default(""),
});

const ghostCredentialsSchema = z.object({
  adminApiKey: z
    .string()
    .min(1)
    .refine((value) => /^[a-f0-9]+:[a-f0-9]+$/i.test(value.trim()), {
      message: "Ghost Admin API Key 格式应为 {id}:{secret}",
    }),
});

export type GhostSettings = z.infer<typeof ghostSettingsSchema>;
type GhostCredentials = z.infer<typeof ghostCredentialsSchema>;

const ghostOperation = (name: string) => ({
  name,
  capability: "ghost-publish",
});

export const ghostPublishConnector = defineConnector({
  id: ChannelId.Ghost,
  version: 1,
  displayName: "Ghost",
  description: "通过 Ghost Admin API 上传图片并创建草稿或正式文章（支持 Newsletter）。",
  category: ConnectorCategory.Channel,
  capabilities: ["ghost-publish"],
  settingsSchema: ghostSettingsSchema,
  credentialsSchema: ghostCredentialsSchema,
  fields: [
    {
      key: "siteUrl",
      location: "settings",
      label: "Ghost 站点地址",
      input: "url",
      required: true,
      placeholder: "https://blog.example.com",
      order: 10,
    },
    {
      key: "status",
      location: "settings",
      label: "默认发布状态",
      input: "select",
      required: true,
      defaultValue: "draft",
      options: [
        { value: "draft", label: "保存为草稿（推荐）" },
        { value: "published", label: "直接发布" },
      ],
      order: 20,
    },
    {
      key: "tags",
      location: "settings",
      label: "默认标签（逗号分隔）",
      input: "text",
      required: false,
      placeholder: "AI, 趋势观察",
      order: 30,
    },
    {
      key: "newsletter",
      location: "settings",
      label: "Newsletter Slug（可选）",
      input: "text",
      required: false,
      description: "仅在直接发布时生效；留空则仅发布网页文章。",
      order: 40,
    },
    {
      key: "adminApiKey",
      location: "credentials",
      label: "Admin API Key",
      input: "password",
      required: true,
      placeholder: "64位ID:64位Secret",
      description: "在 Ghost Admin → Settings → Integrations 创建自定义集成后获取。",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "ghost-publish": new GhostClientImpl(context) };
  },
  async check(context, signal) {
    const client = new GhostClientImpl(context);
    return await client.check({ signal });
  },
});

class GhostClientImpl implements GhostPublishClient {
  constructor(private readonly context: ConnectorCreateContext<GhostSettings, GhostCredentials>) {}

  get settings(): GhostSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const token = await createGhostAdminJwt(this.context.credentials.adminApiKey);
    const response = await this.context.execute(
      ghostOperation("ghost.check"),
      {
        url: `${this.baseUrl()}/ghost/api/admin/site/`,
        method: "GET",
        headers: { "Accept-Version": "v5.0" },
      },
      callContext,
      { Authorization: `Ghost ${token}` },
    );
    const data = response.json<{ site?: { title?: string } }>();
    return `已连接 Ghost 站点：${data.site?.title ?? this.baseUrl()}`;
  }

  async uploadImage(asset: PublishingBinaryAsset, callContext: CallContext = {}): Promise<string> {
    const token = await createGhostAdminJwt(this.context.credentials.adminApiKey);
    const form = new FormData();
    const copy = new Uint8Array(asset.bytes);
    form.append("file", new Blob([copy], { type: asset.mimeType }), asset.filename);
    form.append("purpose", "image");
    const response = await this.context.execute(
      ghostOperation("ghost.upload-image"),
      {
        url: `${this.baseUrl()}/ghost/api/admin/images/upload/`,
        method: "POST",
        headers: { "Accept-Version": "v5.0" },
        body: form,
      },
      callContext,
      { Authorization: `Ghost ${token}` },
    );
    const url = response.json<{ images?: Array<{ url?: string }> }>().images?.[0]?.url;
    if (!url) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Ghost 未返回已上传图片的地址",
      });
    }
    return url;
  }

  async createPost(input: GhostPostInput, callContext: CallContext = {}): Promise<GhostPostResult> {
    const token = await createGhostAdminJwt(this.context.credentials.adminApiKey);
    const status = input.status ?? this.context.settings.status;
    const tags = (input.tags ?? parseCsvList(this.context.settings.tags)).map((name) => ({ name }));
    const newsletter = (input.newsletter ?? this.context.settings.newsletter).trim();
    const query = new URLSearchParams({ source: "html" });
    if (status === "published" && newsletter) {
      query.set("newsletter", newsletter);
    }
    const response = await this.context.execute(
      ghostOperation("ghost.create-post"),
      {
        url: `${this.baseUrl()}/ghost/api/admin/posts/?${query.toString()}`,
        method: "POST",
        headers: {
          "Accept-Version": "v5.0",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          posts: [
            {
              title: input.title,
              html: input.html,
              status,
              ...(input.excerpt ? { custom_excerpt: input.excerpt.slice(0, 300) } : {}),
              ...(input.featureImageUrl ? { feature_image: input.featureImageUrl } : {}),
              ...(tags.length ? { tags } : {}),
            },
          ],
        }),
      },
      callContext,
      { Authorization: `Ghost ${token}` },
    );
    const post = response.json<{ posts?: Array<{ id?: string; url?: string; status?: string }> }>()
      .posts?.[0];
    if (!post?.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "Ghost 未返回已创建文章的 ID",
      });
    }
    return { id: post.id, url: post.url, status: post.status ?? status };
  }

  private baseUrl(): string {
    return this.context.settings.siteUrl.replace(/\/+$/, "");
  }
}

// ── WordPress REST API Publish ───────────────────────────────────────────────

export interface WordPressMediaResult {
  id: number;
  sourceUrl: string;
}

export interface WordPressPostInput {
  title: string;
  contentHtml: string;
  excerpt?: string;
  featuredMediaId?: number;
  status?: "draft" | "publish";
  categories?: number[];
}

export interface WordPressPostResult {
  id: string;
  url?: string;
  status: string;
}

export interface WordPressPublishClient {
  readonly settings: WordPressSettings;
  uploadMedia(asset: PublishingBinaryAsset, context?: CallContext): Promise<WordPressMediaResult>;
  createPost(input: WordPressPostInput, context?: CallContext): Promise<WordPressPostResult>;
}

export const WordPressPublishCapability =
  defineCapability<WordPressPublishClient>("wordpress-publish");

const wordpressSettingsSchema = z.object({
  siteUrl: z.string().url(),
  username: z.string().min(1),
  status: z.enum(["draft", "publish"]).default("draft"),
  categoryIds: z.string().default(""),
});

const wordpressCredentialsSchema = z.object({
  applicationPassword: z.string().min(1),
});

export type WordPressSettings = z.infer<typeof wordpressSettingsSchema>;
type WordPressCredentials = z.infer<typeof wordpressCredentialsSchema>;

const wordpressOperation = (name: string) => ({
  name,
  capability: "wordpress-publish",
});

export const wordpressPublishConnector = defineConnector({
  id: ChannelId.WordPress,
  version: 1,
  displayName: "WordPress",
  description: "通过 WordPress REST API 与应用程序密码上传媒体并创建文章。",
  category: ConnectorCategory.Channel,
  capabilities: ["wordpress-publish"],
  settingsSchema: wordpressSettingsSchema,
  credentialsSchema: wordpressCredentialsSchema,
  fields: [
    {
      key: "siteUrl",
      location: "settings",
      label: "WordPress 站点地址",
      input: "url",
      required: true,
      placeholder: "https://blog.example.com",
      order: 10,
    },
    {
      key: "username",
      location: "settings",
      label: "用户名",
      input: "text",
      required: true,
      order: 20,
    },
    {
      key: "status",
      location: "settings",
      label: "默认发布状态",
      input: "select",
      required: true,
      defaultValue: "draft",
      options: [
        { value: "draft", label: "保存为草稿（推荐）" },
        { value: "publish", label: "直接发布" },
      ],
      order: 30,
    },
    {
      key: "categoryIds",
      location: "settings",
      label: "分类 ID（逗号分隔，可选）",
      input: "text",
      required: false,
      placeholder: "1, 4",
      order: 40,
    },
    {
      key: "applicationPassword",
      location: "credentials",
      label: "应用程序密码",
      input: "password",
      required: true,
      description: "在 WordPress 后台「用户 → 个人资料 → 应用程序密码」中生成。",
      order: 50,
    },
  ],
  requestOverrides: true,
  create(context) {
    return { "wordpress-publish": new WordPressClientImpl(context) };
  },
  async check(context, signal) {
    const client = new WordPressClientImpl(context);
    return await client.check({ signal });
  },
});

class WordPressClientImpl implements WordPressPublishClient {
  constructor(
    private readonly context: ConnectorCreateContext<WordPressSettings, WordPressCredentials>,
  ) {}

  get settings(): WordPressSettings {
    return this.context.settings;
  }

  async check(callContext: CallContext = {}): Promise<string> {
    const response = await this.context.execute(
      wordpressOperation("wordpress.check"),
      {
        url: `${this.baseUrl()}/wp-json/wp/v2/users/me`,
        method: "GET",
      },
      callContext,
      this.authHeaders(),
    );
    const data = response.json<{ name?: string; slug?: string }>();
    return `已连接 WordPress（账号：${data.name ?? data.slug ?? this.context.settings.username}）`;
  }

  async uploadMedia(
    asset: PublishingBinaryAsset,
    callContext: CallContext = {},
  ): Promise<WordPressMediaResult> {
    const safeName = asset.filename.replace(/["\\\r\n]/g, "_");
    const response = await this.context.execute(
      wordpressOperation("wordpress.upload-media"),
      {
        url: `${this.baseUrl()}/wp-json/wp/v2/media`,
        method: "POST",
        headers: {
          "Content-Type": asset.mimeType,
          "Content-Disposition": `attachment; filename="${safeName}"`,
        },
        body: new Uint8Array(asset.bytes),
      },
      callContext,
      this.authHeaders(),
    );
    const data = response.json<{ id?: number; source_url?: string }>();
    if (!data.id || !data.source_url) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "WordPress 未返回已上传媒体的 ID 与 URL",
      });
    }
    return { id: data.id, sourceUrl: data.source_url };
  }

  async createPost(
    input: WordPressPostInput,
    callContext: CallContext = {},
  ): Promise<WordPressPostResult> {
    const status = input.status ?? this.context.settings.status;
    const categories = input.categories ?? parseNumericCsv(this.context.settings.categoryIds);
    const response = await this.context.execute(
      wordpressOperation("wordpress.create-post"),
      {
        url: `${this.baseUrl()}/wp-json/wp/v2/posts`,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: input.title,
          content: input.contentHtml,
          status,
          ...(input.excerpt ? { excerpt: input.excerpt } : {}),
          ...(input.featuredMediaId ? { featured_media: input.featuredMediaId } : {}),
          ...(categories.length ? { categories } : {}),
        }),
      },
      callContext,
      this.authHeaders(),
    );
    const data = response.json<{ id?: number; link?: string; status?: string }>();
    if (!data.id) {
      throw new ConnectorError({
        kind: "invalid_response",
        message: "WordPress 未返回已创建文章的 ID",
      });
    }
    return { id: String(data.id), url: data.link, status: data.status ?? status };
  }

  private baseUrl(): string {
    return this.context.settings.siteUrl.replace(/\/+$/, "");
  }

  private authHeaders(): Record<string, string> {
    const raw = `${this.context.settings.username}:${this.context.credentials.applicationPassword}`;
    return { Authorization: `Basic ${Buffer.from(raw, "utf8").toString("base64")}` };
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

export async function signHmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)),
  );
  return [...signature].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createGhostAdminJwt(
  adminApiKey: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<string> {
  const [id, secretHex] = adminApiKey.trim().split(":");
  if (!id || !secretHex || secretHex.length % 2 !== 0) {
    throw new ConnectorError({
      kind: "invalid_request",
      message: "Ghost Admin API Key 格式无效，应为 {id}:{hexSecret}",
    });
  }
  const secretBytes = hexToBytes(secretHex);
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT", kid: id }));
  const payload = base64UrlEncode(
    JSON.stringify({ iat: nowSeconds, exp: nowSeconds + 300, aud: "/admin/" }),
  );
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${base64UrlEncodeBytes(signature)}`;
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64UrlEncode(value: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(value));
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function parseCsvList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseNumericCsv(value: string): number[] {
  return parseCsvList(value)
    .map((item) => Number.parseInt(item, 10))
    .filter((item) => Number.isInteger(item) && item > 0);
}

function tryJsonObject(text: string): JsonObject | undefined {
  if (!text.trim()) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : undefined;
  } catch {
    return undefined;
  }
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}
