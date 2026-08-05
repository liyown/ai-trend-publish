import {
  computeContentAssetChecksum,
  decodeContentDataUri,
  encodeContentDataUri,
  verifyContentAssetChecksum,
  type ContentAsset,
  type ContentPackage,
} from "@trendpublish/article";
import { ReactAgent, type AgentTool } from "@trendpublish/agent";
import {
  ConnectorError,
  ConnectorOutcome,
  describeConnectorError,
  type WeixinAssetInput,
  type WeixinClient,
  type ChatClient,
  type ImageClient,
} from "@trendpublish/connectors";
import {
  ChannelId,
  ChannelVariantSchemaVersion,
  ContentAssetMediaType,
  PublicationTargetStatus,
  type ChannelPublicationTemplate,
  type JsonObject,
  type JsonValue,
} from "@trendpublish/contracts";
import { fingerprint, TaskEffect, UnknownTaskOutcomeError } from "@trendpublish/runtime";
import {
  objectStorageUri,
  parseObjectStorageUri,
  type ObjectStorage,
  type ObjectStorageReader,
} from "@trendpublish/storage";
import type { ChannelAdapter } from "../adapter.ts";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublicationMetadataValue,
  PublishReceipt,
  PublicationDestination,
} from "../domain.ts";
import { articleAssetUri, escapeHtmlAttribute } from "../rendering/article-html-renderer.ts";
import { resolvePublicationLayout } from "../layout-policy.ts";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  compileWeixinLayout,
  createAdaptiveWeixinLayoutPlan,
  type WeixinLayoutPlan,
  type WeixinLayoutRender,
} from "./weixin-layout.ts";
import { WEIXIN_ARTICLE_PROFILE, type WeixinArticleVariantPayload } from "./weixin-profile.ts";

export interface LoadedAsset {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
}

export interface PublicationAssetLoader {
  load(asset: ContentAsset, signal: AbortSignal): Promise<LoadedAsset>;
}

export interface WeixinChannelAdapterOptions {
  resolveClient(connectionId: string): Promise<WeixinClient>;
  assetLoader: PublicationAssetLoader;
  resolveTemplate?(id: string): Promise<ChannelPublicationTemplate | null>;
  /** Test-only fallback; production resolves the content plan model per publication run. */
  model?: ChatClient;
  fetcher?: typeof fetch;
  objectStorage?: ObjectStorage;
}

export class WeixinChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.WeixinOfficialAccount;
  readonly version = "3";
  readonly channel = ChannelId.WeixinOfficialAccount;
  readonly publicationType = WEIXIN_ARTICLE_PROFILE.definition.type;
  constructor(private readonly options: WeixinChannelAdapterOptions) {}

  async prepare(
    contentPackage: ContentPackage,
    destination: PublicationDestination,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["prepare"]>[3],
  ): Promise<PreparedPublicationInput> {
    const publicationType = destination.publicationType;
    if (publicationType !== WEIXIN_ARTICLE_PROFILE.definition.type) {
      throw new Error(`微信公众号不支持发布类型 ${publicationType}`);
    }
    const model = context.model ?? this.options.model;
    if (!model) throw new Error("微信公众号渠道适配需要支持 Tool Calling 的生成模型");
    const adapted = await this.adaptWithReact(contentPackage, destination, account, model, context);
    const { payload, render } = adapted;
    const assets = [...structuredClone(contentPackage.assets), ...adapted.generatedAssets];
    const assetIds = new Set(assets.map((asset) => asset.id));
    if (!assetIds.has(payload.coverAssetId)) throw new Error("微信渠道稿引用了不存在的封面资源");
    for (const assetId of render.contentAssetIds) {
      if (!assetIds.has(assetId)) throw new Error(`微信渠道稿引用了不存在的正文资源 ${assetId}`);
    }
    const variantBase = {
      schemaVersion: ChannelVariantSchemaVersion,
      packageId: contentPackage.id,
      packageChecksum: contentPackage.checksum,
      destinationId: destination.id,
      channel: this.channel,
      publicationType,
      profileVersion: WEIXIN_ARTICLE_PROFILE.definition.version,
      payload,
      assetIds: [payload.coverAssetId, ...render.contentAssetIds],
      createdAt: context.now().toISOString(),
    };
    const variantChecksum = await fingerprint(variantBase);
    return {
      title: payload.title,
      digest: payload.digest,
      body: { format: "html", content: render.html },
      assets,
      metadata: {
        coverAssetId: payload.coverAssetId,
        contentAssetIds: render.contentAssetIds,
        renderId: render.renderId,
        layoutCompilerVersion: render.compilerVersion,
        layoutTemplateChecksum: render.templateChecksum,
        layoutComponentUsage: render.componentUsage,
      },
      variant: {
        ...variantBase,
        id: `variant_${variantChecksum.slice(0, 24)}`,
        checksum: variantChecksum,
      },
    };
  }

  private async adaptWithReact(
    contentPackage: ContentPackage,
    destination: PublicationDestination,
    account: ChannelAccount,
    model: ChatClient,
    context: Parameters<ChannelAdapter["prepare"]>[3],
  ): Promise<{
    payload: WeixinArticleVariantPayload;
    render: WeixinLayoutRender;
    generatedAssets: ContentAsset[];
  }> {
    const generatedAssets = new Map<string, ContentAsset>();
    const renders = new Map<string, WeixinLayoutRender>();
    const layout = await resolvePublicationLayout({
      destination,
      account,
      options: { getTemplate: this.options.resolveTemplate ?? (async () => null) },
    });
    const renderTool: AgentTool = {
      name: "render_weixin_layout",
      version: WEIXIN_LAYOUT_COMPILER_VERSION,
      description:
        "按模板组件编译微信专用内联 HTML。blocks 必须让每个给定正文节点恰好出现一次；可依据内容语义选择已登记组件。",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["blocks"],
        properties: {
          blocks: {
            type: "array",
            minItems: contentPackage.document.root.children.length,
            maxItems: contentPackage.document.root.children.length,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["nodeId", "componentId"],
              properties: {
                nodeId: { type: "string", minLength: 1 },
                componentId: { type: "string", minLength: 1 },
              },
            },
          },
        },
      },
      execute: async (value) => {
        const plan = parseLayoutPlan(value);
        return (await compileWeixinLayout({
          contentPackage,
          destinationId: destination.id,
          strategy: layout.selection,
          dsl: layout.dsl,
          templateChecksum: layout.templateChecksum,
          layoutPlan: plan,
        })) as unknown as JsonValue;
      },
      observe: (value) => {
        const render = parseStoredRender(value);
        renders.set(render.renderId, render);
      },
      observation: (value) => {
        const render = parseStoredRender(value);
        return {
          renderId: render.renderId,
          diagnostics: render.diagnostics,
          componentUsage: render.componentUsage,
          contentAssetIds: render.contentAssetIds,
        } as unknown as JsonValue;
      },
    };
    const createCoverTool: AgentTool = {
      name: "create_cover_asset",
      version: "1",
      description:
        "为当前微信公众号文章生成并冻结可上传封面；返回的 assetId 必须原样用于最终 coverAssetId。",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["prompt", "alt"],
        properties: {
          prompt: { type: "string", minLength: 1 },
          alt: { type: "string", minLength: 1 },
        },
      },
      execute: async (value, toolContext) => {
        const prompt = toolText(value.prompt, "封面提示词");
        const alt = toolText(value.alt, "封面替代文本");
        const asset = await createCoverAsset({
          image: context.image,
          prompt,
          alt,
          signal: toolContext.signal,
          traceId: toolContext.task.jobId,
          taskId: toolContext.task.taskId,
          fetcher: this.options.fetcher ?? fetch,
          objectStorage: this.options.objectStorage,
        });
        return {
          assetId: asset.id,
          mimeType: asset.mimeType ?? "image/png",
          asset: asset as unknown as JsonValue,
        } as JsonValue;
      },
      observe: (value) => {
        if (!isJsonObject(value) || !isContentAsset(value.asset)) {
          throw new Error("封面生成检查点损坏");
        }
        generatedAssets.set(value.asset.id, value.asset);
      },
      observation: (value) => {
        if (!isJsonObject(value)) return value;
        return {
          assetId: value.assetId ?? null,
          mimeType: value.mimeType ?? null,
        };
      },
    };
    const adaptivePlan = createAdaptiveWeixinLayoutPlan(contentPackage, layout.dsl);
    const payload = await new ReactAgent(model).run({
      system: [
        "你是独立的微信公众号渠道适配 ReAct Agent。只负责当前目标，不执行真实发布。",
        WEIXIN_ARTICLE_PROFILE.instructions,
        "必须先调用 render_weixin_layout。blocks 只能引用给定 nodeId 和 componentId，每个 nodeId 恰好一次；该工具会验证正文完整性并返回 renderId。",
        "排版提示词只能影响组件选择与内容节奏，不能改写正文。普通外链和宽表格由编译器确定性处理。",
        "如果输入资源中没有可用封面，必须调用 create_cover_asset，并把返回的 assetId 原样用于 coverAssetId；最后调用 submit_weixin_article。",
      ].join("\n"),
      user: JSON.stringify({
        master: contentPackage.master ?? null,
        source: contentPackage.source,
        documentTitle: contentPackage.document.title,
        documentDigest: contentPackage.document.digest,
        assets: contentPackage.assets.map((asset) => ({
          id: asset.id,
          mediaType: asset.mediaType,
          alt: asset.alt,
          caption: asset.caption,
        })),
        destination: {
          id: destination.id,
          publicationType: destination.publicationType,
          options: destination.options,
        },
        account: { id: account.id, name: account.name },
        layout: {
          mode: layout.selection.mode,
          prompt: layout.selection.prompt,
          source: layout.source,
          templateName: layout.templateName,
          templateVersion: layout.templateVersion,
          nodes: contentPackage.document.root.children.map((node) => ({
            id: node.id,
            type: node.type,
            textPreview: nodeTextPreview(node),
          })),
          components: Object.entries(layout.dsl.components).map(([id, component]) => ({
            id,
            kind: component.kind,
            variant: component.variant,
          })),
          adaptiveFallback: adaptivePlan,
        },
      }),
      tools: [renderTool, createCoverTool],
      terminal: {
        name: "submit_weixin_article",
        description: "提交微信标题、摘要、已持久化 renderId 和封面资源；不得提交任意 HTML。",
        inputSchema: WEIXIN_ARTICLE_PROFILE.outputSchema,
        parse: (value: JsonObject) => {
          const payload = WEIXIN_ARTICLE_PROFILE.parse(value);
          const render = renders.get(payload.renderId);
          if (!render)
            throw new Error("renderId 不属于当前渠道会话，请先调用 render_weixin_layout");
          const assetIds = new Set([
            ...contentPackage.assets.map((asset) => asset.id),
            ...generatedAssets.keys(),
          ]);
          if (!assetIds.has(payload.coverAssetId)) {
            throw new Error("微信渠道稿引用了不存在的封面资源");
          }
          for (const assetId of render.contentAssetIds) {
            if (!assetIds.has(assetId))
              throw new Error(`微信渠道稿引用了不存在的正文资源 ${assetId}`);
          }
          const htmlAssetIds = [...render.html.matchAll(/asset:\/\/([^"'\s<]+)/g)].map((match) =>
            decodeURIComponent(match[1] ?? ""),
          );
          for (const assetId of htmlAssetIds) {
            if (!render.contentAssetIds.includes(assetId)) {
              throw new Error(`微信 HTML 使用了未声明的正文资源 ${assetId}`);
            }
          }
          return { payload, render };
        },
      },
      task: context.task.scope("channel-agent"),
      budget: { maxTurns: 8 },
    });
    return { ...payload, generatedAssets: [...generatedAssets.values()] };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    const coverAssetId = stringMetadata(prepared.metadata, "coverAssetId");
    const cover = prepared.assets.find((asset) => asset.id === coverAssetId);
    if (!cover) throw new Error("准备稿缺少封面素材");

    const coverMediaId = await context.task.run(
      {
        id: `upload-cover:${cover.checksum}`,
        version: this.version,
        input: cover,
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(async () =>
          client.uploadCover(await this.loadAsset(cover, signal, "cover"), {
            signal,
            traceId: context.task.jobId,
          }),
        ),
    );

    let contentHtml = prepared.body.content;
    const contentAssetIds = stringArrayMetadata(prepared.metadata, "contentAssetIds");
    for (const asset of prepared.assets.filter((item) => contentAssetIds.includes(item.id))) {
      const uploadedUrl = await context.task.run(
        {
          id: `upload-content-image:${asset.checksum}`,
          version: this.version,
          input: asset,
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(async () =>
            client.uploadContentImage(await this.loadAsset(asset, signal, "content"), {
              signal,
              traceId: context.task.jobId,
            }),
          ),
      );
      contentHtml = contentHtml
        .split(articleAssetUri(asset.id))
        .join(escapeHtmlAttribute(uploadedUrl));
    }

    const draft = await context.task.run(
      {
        id: "create-draft",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          coverMediaId,
          contentHtml,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(async () =>
          client.createDraft(
            {
              title: prepared.title,
              digest: prepared.digest,
              contentHtml,
              coverMediaId,
            },
            {
              signal,
              traceId: context.task.jobId,
              idempotencyKey: context.idempotencyKey,
            },
          ),
        ),
    );
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: draft.mediaId,
      url: draft.url,
      publishedAt: context.now().toISOString(),
      metadata: draft.articleId ? { articleId: draft.articleId } : undefined,
    };
  }

  private async loadAsset(
    asset: ContentAsset,
    signal: AbortSignal,
    role: "cover" | "content",
  ): Promise<WeixinAssetInput> {
    const loaded = await this.options.assetLoader.load(asset, signal);
    if (!(await verifyContentAssetChecksum(loaded.bytes, asset.checksum))) {
      throw new Error(`资源 ${asset.id} 的 SHA-256 校验失败，已拒绝上传`);
    }
    const maxBytes = role === "cover" ? 10 * 1024 * 1024 : 1024 * 1024;
    if (loaded.bytes.byteLength > maxBytes) {
      throw new Error(
        role === "cover" ? "封面图片超过微信素材大小限制" : "正文图片超过微信图文图片大小限制",
      );
    }
    return {
      ...loaded,
      sourceUrl: /^https?:\/\//i.test(asset.source.uri) ? asset.source.uri : undefined,
    };
  }
}

export class FetchPublicationAssetLoader implements PublicationAssetLoader {
  private readonly fetcher: typeof fetch;
  private readonly objects?: ObjectStorageReader;

  constructor(options: { fetcher?: typeof fetch; objects?: ObjectStorageReader } = {}) {
    this.fetcher = options.fetcher ?? fetch;
    this.objects = options.objects;
  }

  async load(asset: ContentAsset, signal: AbortSignal): Promise<LoadedAsset> {
    if (asset.source.uri.startsWith("data:")) return loadDataUri(asset.source.uri, asset);
    const objectKey = parseObjectStorageUri(asset.source.uri);
    if (objectKey) {
      if (!this.objects) throw new Error("当前 Runtime 没有配置对象存储读取器");
      signal.throwIfAborted();
      const object = await this.objects.get(objectKey);
      signal.throwIfAborted();
      if (!object) throw new Error(`对象存储中的素材不存在：${asset.id}`);
      const contentType = object.contentType || asset.mimeType || "application/octet-stream";
      return {
        bytes: object.body,
        mimeType: contentType,
        filename: assetFilename(asset, contentType),
      };
    }
    const response = await this.fetcher(asset.source.uri, { signal });
    if (!response.ok) throw new Error(`素材下载失败：HTTP ${response.status}`);
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim();
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      mimeType: contentType || asset.mimeType || "application/octet-stream",
      filename: assetFilename(asset, contentType),
    };
  }
}

function loadDataUri(uri: string, asset: ContentAsset): LoadedAsset {
  const decoded = decodeContentDataUri(uri);
  const mimeType = decoded.mimeType || asset.mimeType || "application/octet-stream";
  const bytes = decoded.bytes;
  return { bytes, mimeType, filename: assetFilename(asset, mimeType) };
}

async function createCoverAsset(input: {
  image?: ImageClient;
  prompt: string;
  alt: string;
  signal: AbortSignal;
  traceId: string;
  taskId?: string;
  fetcher: typeof fetch;
  objectStorage?: ObjectStorage;
}): Promise<ContentAsset> {
  if (!input.image) throw new Error("发布账号未配置可用的图片生成连接");
  let output: Awaited<ReturnType<ImageClient["generate"]>>;
  try {
    output = await input.image.generate(
      { prompt: input.prompt, aspect_ratio: "16:9" },
      {
        signal: input.signal,
        traceId: input.traceId,
        taskId: input.taskId,
      },
    );
  } catch (error) {
    if (input.signal.aborted) throw error;
    throw new Error(`封面图片生成失败：${describeConnectorError(error)}`, { cause: error });
  }

  const first = output.images[0];
  if (!first) throw new Error("图片连接没有返回封面");
  let bytes: Uint8Array;
  let mimeType: string;
  if (first.base64) {
    mimeType = first.mimeType ?? "image/png";
    bytes = decodeContentDataUri(`data:${mimeType};base64,${first.base64}`).bytes;
  } else if (first.url) {
    try {
      const response = await input.fetcher(first.url, { signal: input.signal });
      if (!response.ok) throw new Error(`封面资源下载失败：HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      mimeType =
        response.headers.get("content-type")?.split(";", 1)[0]?.trim() ||
        first.mimeType ||
        "image/jpeg";
    } catch (error) {
      if (input.signal.aborted) throw error;
      throw new Error(`封面资源下载失败：${describeConnectorError(error)}`, { cause: error });
    }
  } else {
    throw new Error("图片连接返回的封面没有 URL 或 Base64 内容");
  }
  if (!bytes.byteLength) throw new Error("图片连接返回了空封面");
  const checksum = await computeContentAssetChecksum(bytes);
  const sourceUri = input.objectStorage
    ? await storeGeneratedAsset(input.objectStorage, bytes, mimeType, checksum)
    : encodeContentDataUri(bytes, mimeType);
  return {
    id: `asset-${checksum.slice(0, 20)}`,
    mediaType: ContentAssetMediaType.Image,
    source: { uri: sourceUri },
    mimeType,
    checksum,
    alt: input.alt,
  };
}

async function storeGeneratedAsset(
  objects: ObjectStorage,
  bytes: Uint8Array,
  mimeType: string,
  checksum: string,
): Promise<string> {
  const key = `assets/${checksum}.${assetExtension(mimeType)}`;
  await objects.put({
    key,
    body: bytes,
    contentType: mimeType,
    metadata: { checksum, source: "weixin-channel-agent" },
  });
  return objectStorageUri(key);
}

function assetExtension(mimeType: string): string {
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/gif") return "gif";
  return "jpg";
}

function toolText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}

async function callExternalEffect<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ConnectorError && error.outcome === ConnectorOutcome.Unknown) {
      throw new UnknownTaskOutcomeError(error.message, { cause: error });
    }
    throw error;
  }
}

function stringMetadata(
  metadata: Record<string, PublicationMetadataValue> | undefined,
  key: string,
): string {
  const value = metadata?.[key];
  return typeof value === "string" ? value : "";
}

function assetFilename(asset: ContentAsset, contentType?: string): string {
  const extension =
    contentType === "image/png"
      ? "png"
      : contentType === "image/webp"
        ? "webp"
        : contentType === "image/gif"
          ? "gif"
          : "jpg";
  return `${asset.id.replace(/[^a-zA-Z0-9_-]/g, "-")}.${extension}`;
}

function stringArrayMetadata(
  metadata: Record<string, PublicationMetadataValue> | undefined,
  key: string,
): string[] {
  const value = metadata?.[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function parseLayoutPlan(value: JsonObject): WeixinLayoutPlan {
  if (!Array.isArray(value.blocks)) throw new Error("微信布局计划必须包含 blocks");
  return {
    blocks: value.blocks.map((entry, index) => {
      if (!isJsonObject(entry)) throw new Error(`微信布局计划 blocks/${index} 必须是对象`);
      return {
        nodeId: toolText(entry.nodeId, `微信布局计划 blocks/${index}/nodeId`),
        componentId: toolText(entry.componentId, `微信布局计划 blocks/${index}/componentId`),
      };
    }),
  };
}

function parseStoredRender(value: JsonValue): WeixinLayoutRender {
  if (
    !isJsonObject(value) ||
    typeof value.renderId !== "string" ||
    typeof value.html !== "string" ||
    !Array.isArray(value.contentAssetIds) ||
    !Array.isArray(value.diagnostics) ||
    !isJsonObject(value.componentUsage) ||
    !isJsonObject(value.layoutPlan) ||
    typeof value.templateChecksum !== "string" ||
    value.compilerVersion !== WEIXIN_LAYOUT_COMPILER_VERSION
  ) {
    throw new Error("微信渲染检查点损坏");
  }
  return structuredClone(value) as unknown as WeixinLayoutRender;
}

function isContentAsset(value: unknown): value is ContentAsset {
  return Boolean(
    isJsonObject(value) &&
    typeof value.id === "string" &&
    typeof value.mediaType === "string" &&
    isJsonObject(value.source) &&
    typeof value.source.uri === "string" &&
    typeof value.checksum === "string",
  );
}

function isJsonObject(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function nodeTextPreview(node: ContentPackage["document"]["root"]["children"][number]): string {
  const collect = (value: unknown): string[] => {
    if (!value || typeof value !== "object") return [];
    if (Array.isArray(value)) return value.flatMap(collect);
    const record = value as Record<string, unknown>;
    return [
      typeof record.text === "string" ? record.text : "",
      typeof record.label === "string" ? record.label : "",
      ...collect(record.children),
      ...collect(record.items),
      ...collect(record.header),
      ...collect(record.rows),
    ];
  };
  return collect(node).join(" ").replace(/\s+/g, " ").trim().slice(0, 160);
}
