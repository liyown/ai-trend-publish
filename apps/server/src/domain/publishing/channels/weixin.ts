import {
  decodeContentDataUri,
  verifyContentAssetChecksum,
  type ContentAsset,
  type ContentPackage,
} from "#article";
import {
  ConnectorError,
  ConnectorOutcome,
  environmentAwareFetch,
  safePublicFetch,
  type HostLookup,
  type WeixinAssetInput,
  type WeixinClient,
  type ChatClient,
} from "#connectors";
import {
  ChannelId,
  ChannelVariantSchemaVersion,
  PublicationTargetStatus,
  type ChannelPublicationTemplate,
} from "@trendpublish/contracts";
import { describeUnknown, fingerprint, TaskEffect, UnknownTaskOutcomeError } from "#runtime";
import { Logger } from "#shared/logging";
import { parseObjectStorageUri, type ObjectStorage, type ObjectStorageReader } from "#storage";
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
import { normalizeWeixinHtml } from "./weixin-layout/html-compat.ts";
import { resolvePublicationLayout } from "../layout-policy.ts";
import { WeixinArticlePreparationAgent } from "./weixin-preparation-agent.ts";
import type { WeixinLayoutRender } from "./weixin-layout/index.ts";
import { WEIXIN_ARTICLE_PROFILE, type WeixinArticleVariantPayload } from "./weixin-profile.ts";
import { prepareImageForDelivery, type ImageDeliverySpec } from "../image-delivery.ts";

const logger = new Logger("weixin");

/**
 * WeChat Official Account media delivery specs:
 * - Cover (`material/add_material?type=image`): <= 10 MiB, target 500 KiB, opaque JPEG preferred.
 * - Body (`media/uploadimg`): strictly < 1 MiB, JPG/PNG only, target 800 KiB, preserve true alpha.
 */
export const WEIXIN_COVER_IMAGE_SPEC: ImageDeliverySpec = {
  maxBytes: 10 * 1024 * 1024,
  targetBytes: 500 * 1024,
  allowedFormats: ["jpeg", "png"],
  allowTransparency: false,
  maxDimension: 2048,
  minDimension: 320,
};

export const WEIXIN_CONTENT_IMAGE_SPEC: ImageDeliverySpec = {
  maxBytes: 1024 * 1024 - 1,
  targetBytes: 800 * 1024,
  allowedFormats: ["jpeg", "png"],
  allowTransparency: true,
  maxDimension: 2048,
  minDimension: 320,
};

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
  /** DNS resolver override for safe public asset fetches (tests). */
  lookup?: HostLookup;
}

export class WeixinChannelAdapter implements ChannelAdapter {
  readonly id = ChannelId.WeixinOfficialAccount;
  readonly version = "4";
  readonly channel = ChannelId.WeixinOfficialAccount;
  readonly publicationType = WEIXIN_ARTICLE_PROFILE.definition.type;

  constructor(private readonly options: WeixinChannelAdapterOptions) {}

  async prepareFingerprint(
    destination: PublicationDestination,
    account: ChannelAccount,
  ): Promise<Record<string, unknown>> {
    const layout = await resolvePublicationLayout({
      destination,
      account,
      options: { getTemplate: this.options.resolveTemplate ?? (async () => null) },
    });
    return {
      outputMode: layout.outputMode,
      templateChecksum: layout.templateChecksum,
      prompt: layout.prompt,
    };
  }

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
    const assets = [
      ...structuredClone(contentPackage.assets),
      ...adapted.templateAssets,
      ...adapted.generatedAssets,
    ];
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
        layoutOutputMode: render.mode,
        layoutCompilerVersion: render.compilerVersion,
        layoutTemplateChecksum: render.templateChecksum,
        layoutComponentUsage: render.componentUsage,
        ...(render.layoutPlan
          ? { layoutPlan: render.layoutPlan as unknown as PublicationMetadataValue }
          : {}),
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
    templateAssets: ContentAsset[];
  }> {
    const layout = await resolvePublicationLayout({
      destination,
      account,
      options: { getTemplate: this.options.resolveTemplate ?? (async () => null) },
    });
    return await new WeixinArticlePreparationAgent({
      model,
      image: context.image,
      task: context.task,
      fetcher: this.options.fetcher,
      objectStorage: this.options.objectStorage,
      lookup: this.options.lookup,
    }).prepare({ contentPackage, destination, account, layout });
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

    // Re-normalize at publish time too, so prepared content cached before the cross-platform
    // compatibility layer was introduced still renders identically on web and mobile WeChat.
    let contentHtml = normalizeWeixinHtml(prepared.body.content);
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
    let draftVerified: boolean | undefined;
    let draftTitle: string | undefined;
    if (client.getDraft) {
      try {
        const readback = await client.getDraft(draft.mediaId, {
          traceId: context.task.jobId,
          idempotencyKey: context.idempotencyKey,
        });
        draftTitle = readback.titles[0];
        draftVerified = readback.titles.length > 0 && readback.titles[0] === prepared.title;
      } catch (error) {
        // 草稿已创建成功；回读失败只作为诊断信息记录，不把已发生的副作用误报为失败。
        draftVerified = false;
        logger.warn("微信草稿回读校验失败", {
          mediaId: draft.mediaId,
          reason: describeUnknown(error),
        });
      }
    }
    return {
      status: PublicationTargetStatus.Succeeded,
      externalId: draft.mediaId,
      ...(draft.url ? { url: draft.url } : {}),
      publishedAt: context.now().toISOString(),
      // draft/add 只创建草稿，并未群发；如实标注阶段，避免 UI 误报「已发布」与伪造短链。
      message:
        "已创建微信公众号草稿，请在公众号后台完成发布；如内容由 AI 生成，请按平台要求添加 AI 声明",
      metadata: {
        stage: "draft",
        aiDisclosureRequired: true,
        ...(draft.articleId ? { articleId: draft.articleId } : {}),
        ...(draftVerified !== undefined ? { draftVerified } : {}),
        ...(draftTitle && draftTitle !== prepared.title ? { draftTitle } : {}),
      },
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
    const spec = role === "cover" ? WEIXIN_COVER_IMAGE_SPEC : WEIXIN_CONTENT_IMAGE_SPEC;
    try {
      const prepared = await prepareImageForDelivery(loaded, spec, signal);
      logger.info("微信图片预处理完成", {
        assetId: asset.id,
        role,
        result: prepared.transformed ? "reencoded" : "unchanged",
        originalBytes: prepared.originalBytes,
        uploadBytes: prepared.uploadBytes,
        width: prepared.width,
        height: prepared.height,
        mimeType: prepared.asset.mimeType,
      });
      // Omit sourceUrl so Relay always uploads the verified & normalized bytes.
      return prepared.asset;
    } catch (error) {
      const reason = describeUnknown(error);
      logger.warn("微信图片预处理失败", {
        assetId: asset.id,
        role,
        originalBytes: loaded.bytes.byteLength,
        reason,
      });
      throw new Error(
        `微信${role === "cover" ? "封面" : "正文"}图片 ${asset.id} 预处理失败：${reason}`,
        { cause: error },
      );
    }
  }
}

export class FetchPublicationAssetLoader implements PublicationAssetLoader {
  private readonly fetcher: typeof fetch;
  private readonly objects?: ObjectStorageReader;
  private readonly lookup?: HostLookup;
  private readonly maxBytes?: number;
  private readonly timeoutMs?: number;

  constructor(
    options: {
      fetcher?: typeof fetch;
      objects?: ObjectStorageReader;
      lookup?: HostLookup;
      maxBytes?: number;
      timeoutMs?: number;
    } = {},
  ) {
    this.fetcher = options.fetcher ?? environmentAwareFetch;
    this.objects = options.objects;
    this.lookup = options.lookup;
    this.maxBytes = options.maxBytes;
    this.timeoutMs = options.timeoutMs;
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
    const fetched = await safePublicFetch(asset.source.uri, {
      fetcher: this.fetcher,
      signal,
      lookup: this.lookup,
      ...(this.maxBytes !== undefined ? { maxBytes: this.maxBytes } : {}),
      ...(this.timeoutMs !== undefined ? { timeoutMs: this.timeoutMs } : {}),
      resourceLabel: "素材",
    });
    const contentType = fetched.contentType;
    return {
      bytes: fetched.bytes,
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
