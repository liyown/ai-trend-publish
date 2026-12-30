import { verifyContentAssetChecksum, type ContentAsset, type ContentPackage } from "#article";
import {
  environmentAwareFetch,
  type HostLookup,
  type WeixinAssetInput,
  type WeixinClient,
} from "#connectors";
import { fingerprint, TaskEffect } from "#runtime";
import {
  ChannelId,
  ChannelVariantSchemaVersion,
  ContentAssetMediaType,
  PublicationTargetStatus,
  type PublicationMetadataValue,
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
import { Logger } from "#shared/logging";
import { callExternalEffect, renderPackagePlainText } from "./standard-channel.ts";
import { createDefaultWeixinNewspicCoverAsset } from "./weixin-default-cover.ts";
import { createWeixinGeneratedAsset } from "./weixin-preparation-agent.ts";
import {
  WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH,
  WEIXIN_NEWSPIC_MAX_IMAGES,
  WEIXIN_NEWSPIC_MAX_TITLE_LENGTH,
  WEIXIN_NEWSPIC_PROFILE,
  type WeixinNewspicVariantPayload,
} from "./weixin-profile.ts";
import { WEIXIN_COVER_IMAGE_SPEC, type PublicationAssetLoader } from "./weixin.ts";

const logger = new Logger("weixin-newspic");

export interface WeixinNewspicAdapterOptions {
  resolveClient(connectionId: string): Promise<WeixinClient>;
  assetLoader: PublicationAssetLoader;
  objectStorage?: ObjectStorage;
  fetcher?: typeof fetch;
  lookup?: HostLookup;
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

/**
 * WeChat image-message (newspic / 贴图) adapter. Uses content-package images when present;
 * otherwise generates a 3:4 cover with the configured image connector, falling back to the
 * built-in deterministic 3:4 editorial cover.
 */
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
      const title = shortenWeixinNewspicTitle(contentPackage.document.title);
      const useGeneratedImage = Boolean(context.image);
      const generated = await context.task.run(
        {
          id: "create-newspic-cover",
          version: "1",
          input: {
            title,
            digest: contentPackage.document.digest,
            generator: useGeneratedImage ? "image-connector" : "default-cover",
          },
          effect: useGeneratedImage ? TaskEffect.Unsafe : TaskEffect.Pure,
        },
        async (signal, task) => {
          if (context.image) {
            return await createWeixinGeneratedAsset({
              image: context.image,
              prompt: `为微信公众号图片消息（贴图）生成一张 3:4 封面插画，主题：「${title}」。摘要：${contentPackage.document.digest}。风格干净克制、有编辑设计感，避免任何文字、字母与伪文字。`,
              alt: `${title}图片消息封面`,
              aspectRatio: "3:4",
              signal,
              traceId: task.jobId,
              taskId: task.taskId,
              task,
              fetcher: this.options.fetcher ?? environmentAwareFetch,
              objectStorage: this.options.objectStorage,
              lookup: this.options.lookup,
              source: "newspic-generated-cover",
            });
          }
          return await createDefaultWeixinNewspicCoverAsset({
            title: contentPackage.document.title,
            digest: contentPackage.document.digest,
            alt: `${title}图片消息默认封面`,
            objectStorage: this.options.objectStorage,
            signal,
          });
        },
      );
      assets.push(generated);
      imageAssets.push(generated);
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
        "当前微信连接不支持图片消息（newspic）草稿，请升级客户端或改用公众号直连账号",
      );
    }
    const imageAssetIds = stringArrayMetadata(prepared.metadata, "imageAssetIds");
    const assetById = new Map(prepared.assets.map((asset) => [asset.id, asset]));
    const images = imageAssetIds
      .map((assetId) => assetById.get(assetId))
      .filter((asset): asset is ContentAsset => Boolean(asset));
    if (!images.length || images.length !== imageAssetIds.length) {
      throw new Error("图片消息准备稿缺少图片资源");
    }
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
        draftVerified = false;
        logger.warn("微信图片消息草稿回读校验失败", {
          mediaId: draft.mediaId,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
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
        ...(draftVerified !== undefined ? { draftVerified } : {}),
        ...(draftTitle && draftTitle !== prepared.title ? { draftTitle } : {}),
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
  metadata: Record<string, PublicationMetadataValue> | undefined,
  key: string,
): string[] {
  const value = metadata?.[key];
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}
