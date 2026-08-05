import { ChannelId, type ChannelDefinition, type JsonObject } from "@trendpublish/contracts";
import type { PublicationTypeProfile } from "../profile.ts";
import { WEIXIN_LAYOUT_COMPILER_VERSION, WEIXIN_LAYOUT_TEMPLATE_KIND } from "./weixin-layout.ts";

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
  connectorIds: [ChannelId.WeixinOfficialAccount, "weixin-relay"],
  defaultPublicationType: "article",
};

export const WEIXIN_ARTICLE_PROFILE: PublicationTypeProfile<WeixinArticleVariantPayload> = {
  definition: {
    channel: ChannelId.WeixinOfficialAccount,
    type: "article",
    version: "2",
    name: "微信公众号图文",
    description: "微信公众号 HTML 图文草稿，包含标题、摘要、封面和正文图片。",
    supportedModalities: ["article", "image"],
    requiredArtifacts: ["html", "cover"],
    optionalArtifacts: ["content-images"],
    publisherTools: [
      {
        id: "cover-image",
        name: "封面图片生成",
        description: "为本次微信图文生成发布所需的封面图片。",
        capability: "image",
        required: true,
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
    "生成微信公众号图文。先根据真实文章节点和已解析的排版策略调用 render_weixin_layout；不得改写、遗漏或重复正文节点。最终只提交渲染结果 renderId、标题、摘要和已确认封面资源，不得直接生成或提交 HTML。",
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
  migrateLegacyOptions(value) {
    return structuredClone(value);
  },
};

function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label}不能为空`);
  return value.trim();
}
