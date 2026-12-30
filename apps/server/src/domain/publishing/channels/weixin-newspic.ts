import { verifyContentAssetChecksum, type ContentAsset, type ContentPackage } from "#article";
import { fingerprint, TaskEffect } from "#runtime";
import {
  ChannelId,
  ChannelVariantSchemaVersion,
  ContentAssetMediaType,
  PublicationTargetStatus,
  type JsonObject,
} from "@trendpublish/contracts";
import type { ObjectStorage } from "#storage";
import type { ChannelAdapter } from "../adapter.ts";
import type {
  ChannelAccount,
  PreparedPublication,
  PreparedPublicationInput,
  PublicationDestination,
  PublishReceipt,
} from "../domain.ts";
import { prepareImageForDelivery } from "../image-delivery.ts";
import { callExternalEffect, renderPackagePlainText } from "./standard-channel.ts";
import { Logger } from "#shared/logging";
import { createDefaultWeixinCoverAsset } from "./weixin-default-cover.ts";
import {
  WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH,
  WEIXIN_NEWSPIC_MAX_IMAGES,
  WEIXIN_NEWSPIC_MAX_TITLE_LENGTH,
  WEIXIN_NEWSPIC_PROFILE,
  type WeixinNewspicVariantPayload,
} from "./weixin-profile.ts";
import type { WeixinAssetInput, WeixinClient } from "#connectors";
import { WEIXIN_COVER_IMAGE_SPEC, type PublicationAssetLoader } from "./weixin.ts";

const logger = new Logger("weixin-newspic");

export interface WeixinNewspicAdapterOptions {
  resolveClient(connectionId: string): Promise<WeixinClient>;
  assetLoader: PublicationAssetLoader;
  objectStorage?: ObjectStorage;
}

/**
 * Shortens a title to WeChat's 32-character picture-message limit: prefer the first complete
 * clause when it is meaningful, otherwise truncate with an ellipsis.
 */
export function shortenWeixinNewspicTitle(
  title: string,
  maxLength = WEIXIN_NEWSPIC_MAX_TITLE_LENGTH,
): string {
  const normalized = title.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxLength) return normalized;
  const segments = normalized
    .split(/[：:，,。；;|｜—\-]|(?<=\])/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const clause = segments.find((segment) => segment.length >= 8 && segment.length <= maxLength);
  if (clause) return clause;
  return `${normalized.slice(0, Math.max(1, maxLength - 1))}…`;
}

export function buildWeixinNewspicContent(contentPackage: ContentPackage): string {
  const plain = renderPackagePlainText(contentPackage).trim();
  const fallback = (
    plain ||
    contentPackage.document.digest ||
    contentPackage.document.title
  ).trim();
  if (fallback.length <= WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH) return fallback;
  return `${fallback.slice(0, WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH - 1)}…`;
}

/** Deterministic WeChat image-message (newspic / 贴图) adapter. */
export class WeixinNewspicAdapter implements ChannelAdapter {
  readonly id = ChannelId.WeixinOfficialAccount;
  readonly version = "1";
  readonly channel = ChannelId.WeixinOfficialAccount;
  readonly publicationType = WEIXIN_NEWSPIC_PROFILE.definition.type;

  constructor(private readonly options: WeixinNewspicAdapterOptions) {}

  async prepare(
    contentPackage: ContentPackage,
    destination: PublicationDestination,
    _account: ChannelAccount,
    context: Parameters<ChannelAdapter["prepare"]>[3],
  ): Promise<PreparedPublicationInput> {
    if (destination.publicationType !== this.publicationType) {
      throw new Error(`微信公众号图片消息不支持发布类型 ${destination.publicationType}`);
    }
    const assets = structuredClone(contentPackage.assets);
    const coverAssetId = contentPackage.document.coverAssetId;
    const imageAssets = assets
      .filter((asset) => asset.mediaType === ContentAssetMediaType.Image)
      .sort((left, right) => {
        if (left.id === coverAssetId) return -1;
        if (right.id === coverAssetId) return 1;
        return 0;
      })
      .slice(0, WEIXIN_NEWSPIC_MAX_IMAGES);
    if (!imageAssets.length) {
      const cover = await createDefaultWeixinCoverAsset({
        title: contentPackage.document.title,
        digest: contentPackage.document.digest,
        alt: "图片消息默认封面",
        objectStorage: this.options.objectStorage,
      });
      assets.push(cover);
      imageAssets.push(cover);
    }
    const payload: WeixinNewspicVariantPayload = {
      title: shortenWeixinNewspicTitle(contentPackage.document.title),
      content: buildWeixinNewspicContent(contentPackage),
      imageAssetIds: imageAssets.map((asset) => asset.id),
    };
    const variantBase = {
      schemaVersion: ChannelVariantSchemaVersion,
      packageId: contentPackage.id,
      packageChecksum: contentPackage.checksum,
      destinationId: destination.id,
      channel: this.channel,
      publicationType: this.publicationType,
      profileVersion: WEIXIN_NEWSPIC_PROFILE.definition.version,
      payload,
      assetIds: payload.imageAssetIds,
      createdAt: context.now().toISOString(),
    };
    const variantChecksum = await fingerprint(variantBase);
    return {
      title: payload.title,
      digest: payload.content.slice(0, 120),
      body: { format: "text", content: payload.content },
      assets,
      metadata: {
        imageAssetIds: payload.imageAssetIds,
        articleType: "newspic",
      },
      variant: {
        ...variantBase,
        id: `variant_${variantChecksum.slice(0, 24)}`,
        checksum: variantChecksum,
      },
    };
  }

  async publish(
    prepared: PreparedPublication,
    account: ChannelAccount,
    context: Parameters<ChannelAdapter["publish"]>[2],
  ): Promise<PublishReceipt> {
    const client = await this.options.resolveClient(account.connectionId);
    if (!client.createNewspicDraft) {
      throw new Error(
        "当前微信连接不支持图片消息（newspic）草稿：请使用公众号直连模式账号，或升级 Relay 后重试",
      );
    }
    const imageAssetIds = stringArrayMetadata(prepared.metadata, "imageAssetIds");
    const images = prepared.assets.filter((asset) => imageAssetIds.includes(asset.id));
    if (!images.length) throw new Error("图片消息准备稿缺少图片资源");
    const mediaIds: string[] = [];
    for (const asset of images) {
      const mediaId = await context.task.run(
        {
          id: `upload-image:${asset.id}:${asset.checksum}`,
          version: this.version,
          input: asset,
          effect: TaskEffect.Unsafe,
        },
        async (signal) =>
          callExternalEffect(async () =>
            client.uploadCover(await this.loadImage(asset, signal), {
              signal,
              traceId: context.task.jobId,
            }),
          ),
      );
      mediaIds.push(mediaId);
    }
    const draft = await context.task.run(
      {
        id: "create-newspic-draft",
        version: this.version,
        input: {
          preparedChecksum: prepared.checksum,
          mediaIds,
          idempotencyKey: context.idempotencyKey,
        },
        effect: TaskEffect.Unsafe,
      },
      async (signal) =>
        callExternalEffect(async () =>
          client.createNewspicDraft!(
            {
              title: prepared.title,
              content: prepared.body.content,
              imageMediaIds: mediaIds,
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
      publishedAt: context.now().toISOString(),
      message:
        "已创建微信公众号图片消息草稿，请在公众号后台完成发布；如内容由 AI 生成，请按平台要求添加 AI 声明",
      metadata: {
        stage: "draft",
        articleType: "newspic",
        imageCount: mediaIds.length,
        aiDisclosureRequired: true,
      },
    };
  }

  private async loadImage(asset: ContentAsset, signal: AbortSignal): Promise<WeixinAssetInput> {
    const loaded = await this.options.assetLoader.load(asset, signal);
    if (!(await verifyContentAssetChecksum(loaded.bytes, asset.checksum))) {
      throw new Error(`资源 ${asset.id} 的 SHA-256 校验失败，已拒绝上传`);
    }
    try {
      const prepared = await prepareImageForDelivery(loaded, WEIXIN_COVER_IMAGE_SPEC, signal);
      return prepared.asset;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      logger.warn("微信图片消息图片预处理失败", {
        assetId: asset.id,
        originalBytes: loaded.bytes.byteLength,
        reason,
      });
      throw new Error(`微信图片消息图片 ${asset.id} 预处理失败：${reason}`, { cause: error });
    }
  }
}

function stringArrayMetadata(
  metadata: Record<string, import("@trendpublish/contracts").PublicationMetadataValue> | undefined,
  key: string,
): string[] {
  const value = metadata?.[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}
