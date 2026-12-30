import {
  ChannelGroup,
  ChannelId,
  ChannelSupportTier,
  ChannelTransport,
  type ChannelDefinition,
  type JsonObject,
} from "@trendpublish/contracts";
import { requiredText } from "#shared/validation";
import type { PublicationTypeProfile } from "../profile.ts";
import {
  WEIXIN_LAYOUT_COMPILER_VERSION,
  WEIXIN_LAYOUT_TEMPLATE_KIND,
} from "./weixin-layout/index.ts";

export interface WeixinArticleVariantPayload extends JsonObject {
  title: string;
  digest: string;
  renderId: string;
  coverAssetId: string;
}

export const WEIXIN_CHANNEL_DEFINITION: ChannelDefinition = {
  id: ChannelId.WeixinOfficialAccount,
  name: "微信公众号",
  description: "通过公众号 API 创建 HTML 图文草稿。",
  group: ChannelGroup.Blog,
  transports: [ChannelTransport.Api],
  tier: ChannelSupportTier.Stable,
  connectorIds: [ChannelId.WeixinOfficialAccount, "weixin-relay"],
  defaultPublicationType: "article",
};

export const WEIXIN_ARTICLE_PROFILE: PublicationTypeProfile<WeixinArticleVariantPayload> = {
  definition: {
    channel: ChannelId.WeixinOfficialAccount,
    type: "article",
    version: "3",
    name: "微信公众号图文",
    description: "微信公众号 HTML 图文草稿，包含标题、摘要、封面和正文图片。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["html", "cover"],
    optionalArtifacts: ["content-images"],
    publisherTools: [
      {
        id: "cover-image",
        name: "封面图片生成（可选）",
        description:
          "可选配置 MiniMax / DashScope 图片生成连接以生成 AI 定制封面；未配置时自动使用内置默认封面兜底。",
        capability: "image",
        required: false,
      },
    ],
    layout: {
      templateKind: WEIXIN_LAYOUT_TEMPLATE_KIND,
      modes: ["inherit", "adaptive", "template"],
      compilerVersion: WEIXIN_LAYOUT_COMPILER_VERSION,
      authoringCapabilities: [],
      chatbotProfileId: "channel-template-authoring/weixin/article",
    },
  },
  instructions:
    "生成微信公众号图文。动态 HTML 模式直接冻结完整 HTML；固定 DSL 模式生成递归布局树并严格保持正文完整、唯一和原序。两种模式最终都只提交 renderId、标题、摘要和已确认封面资源。",
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "digest", "renderId", "coverAssetId"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: 64 },
      digest: { type: "string", minLength: 1, maxLength: 120 },
      renderId: { type: "string", pattern: "^render_[a-f0-9]{32}$" },
      coverAssetId: { type: "string", minLength: 1 },
    },
  },
  parse(value) {
    const title = requiredText(value.title, "微信标题");
    const digest = requiredText(value.digest, "微信摘要");
    const renderId = requiredText(value.renderId, "微信渲染结果");
    const coverAssetId = requiredText(value.coverAssetId, "微信封面资源");
    if (title.length > 64) throw new Error("微信标题不能超过 64 个字符");
    if (digest.length > 120) throw new Error("微信摘要不能超过 120 个字符");
    if (!/^render_[a-f0-9]{32}$/.test(renderId)) throw new Error("微信 renderId 不合法");
    return { title, digest, renderId, coverAssetId };
  },
};

export interface WeixinNewspicVariantPayload extends JsonObject {
  title: string;
  content: string;
  imageAssetIds: string[];
}

export const WEIXIN_NEWSPIC_MAX_TITLE_LENGTH = 32;
export const WEIXIN_NEWSPIC_MAX_IMAGES = 20;
export const WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH = 18_000;

/** WeChat image message (newspic / 贴图) profile: plain text plus 1-20 permanent image assets. */
export const WEIXIN_NEWSPIC_PROFILE: PublicationTypeProfile<WeixinNewspicVariantPayload> = {
  definition: {
    channel: ChannelId.WeixinOfficialAccount,
    type: "newspic",
    version: "1",
    name: "微信公众号图片消息（贴图）",
    description:
      "微信公众号图片消息（newspic / 贴图）草稿：不超过 32 字的短标题、纯文本正文与 1-20 张图片，首张图片即封面。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["images"],
    optionalArtifacts: ["cover"],
    publisherTools: [
      {
        id: "newspic-image",
        name: "图片消息配图生成（可选）",
        description:
          "可选配置 MiniMax / DashScope 图片生成连接：内容包没有图片资产时生成一张 3:4 图片消息封面；未配置时使用内置默认 3:4 封面兜底。",
        capability: "image",
        required: false,
      },
    ],
  },
  instructions:
    "生成微信公众号图片消息（贴图）。标题不超过 32 字；正文为纯文本；使用 1-20 张图片作为图集，首图作为封面。",
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "content", "imageAssetIds"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: WEIXIN_NEWSPIC_MAX_TITLE_LENGTH },
      content: { type: "string", minLength: 1, maxLength: WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH },
      imageAssetIds: {
        type: "array",
        minItems: 1,
        maxItems: WEIXIN_NEWSPIC_MAX_IMAGES,
        items: { type: "string", minLength: 1 },
      },
    },
  },
  parse(value) {
    const title = requiredText(value.title, "微信图片消息标题");
    const content = requiredText(value.content, "微信图片消息正文");
    if (title.length > WEIXIN_NEWSPIC_MAX_TITLE_LENGTH) {
      throw new Error(`微信图片消息标题不能超过 ${WEIXIN_NEWSPIC_MAX_TITLE_LENGTH} 个字符`);
    }
    if (content.length > WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH) {
      throw new Error(`微信图片消息正文不能超过 ${WEIXIN_NEWSPIC_MAX_CONTENT_LENGTH} 个字符`);
    }
    const imageAssetIds = value.imageAssetIds;
    if (!Array.isArray(imageAssetIds) || !imageAssetIds.length) {
      throw new Error("微信图片消息至少需要 1 张图片");
    }
    if (imageAssetIds.length > WEIXIN_NEWSPIC_MAX_IMAGES) {
      throw new Error(`微信图片消息最多支持 ${WEIXIN_NEWSPIC_MAX_IMAGES} 张图片`);
    }
    const ids = imageAssetIds.map((item, index) => requiredText(item, `图片资源 ${index + 1}`));
    return { title, content, imageAssetIds: ids };
  },
};
