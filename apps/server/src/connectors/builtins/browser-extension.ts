import { z } from "zod";
import { ChannelId } from "@trendpublish/contracts";
import { ConnectorCategory, defineConnector, type ConnectorCreateContext } from "../definition.ts";
import { defineCapability } from "../types.ts";

export interface BrowserExtensionExecutorConfig {
  nodeName: string;
  autoDispatch: boolean;
  draftOnly: boolean;
}

export interface BrowserExtensionClient {
  readonly settings: BrowserExtensionExecutorConfig;
}

export const BrowserExtensionCapability =
  defineCapability<BrowserExtensionClient>("browser-extension");

const executorSettingsSchema = z.object({
  nodeName: z.string().min(1).default("本机浏览器扩展"),
  autoDispatch: z.boolean().default(true),
  draftOnly: z.boolean().default(true),
});

const executorCredentialsSchema = z.object({
  pairingToken: z.string().min(8, "配对令牌至少需要 8 个字符"),
});

type ExecutorSettings = z.infer<typeof executorSettingsSchema>;
type ExecutorCredentials = z.infer<typeof executorCredentialsSchema>;

export const browserExtensionConnector = defineConnector({
  id: "browser-extension",
  version: 1,
  displayName: "官方浏览器扩展（Chrome / Edge）",
  description:
    "与本机 TrendPublish Companion 扩展配对，支持本地加密 Session Vault 多账号隔离与 20+ 主流内容平台草稿同步。",
  category: ConnectorCategory.Delivery,
  group: "本地浏览器扩展",
  capabilities: ["browser-extension"],
  settingsSchema: executorSettingsSchema,
  credentialsSchema: executorCredentialsSchema,
  fields: [
    {
      key: "nodeName",
      location: "settings",
      label: "节点名称",
      input: "text",
      required: true,
      defaultValue: "本机浏览器扩展",
      placeholder: "例如：MacBook Chrome 主号 / 矩阵 Profile-A",
      order: 10,
    },
    {
      key: "pairingToken",
      location: "credentials",
      label: "配对令牌（Pairing Token）",
      input: "password",
      required: true,
      placeholder: "输入自定义随机令牌（至少 8 位）",
      description:
        "在 TrendPublish Companion 扩展「设置」页填入当前服务地址与同一配对令牌即可配对。",
      order: 20,
    },
    {
      key: "autoDispatch",
      location: "settings",
      label: "扩展上线自动拉取同步",
      input: "boolean",
      required: false,
      defaultValue: true,
      description: "开启后，扩展在检测到新待发任务时自动推送到草稿箱。",
      order: 30,
    },
    {
      key: "draftOnly",
      location: "settings",
      label: "默认草稿优先（Draft-First）",
      input: "boolean",
      required: false,
      defaultValue: true,
      description: "强烈建议开启：所有无官方 API 平台仅推入草稿箱，由你在编辑器复核后发布。",
      order: 40,
    },
  ],
  requestOverrides: false,
  create(context: ConnectorCreateContext<ExecutorSettings, ExecutorCredentials>) {
    return {
      "browser-extension": {
        settings: context.settings,
      } satisfies BrowserExtensionClient,
    };
  },
  async check(context) {
    return `配对配置有效（节点：${context.settings.nodeName}）。请在浏览器扩展中填入服务地址与配对令牌完成连接。`;
  },
});

// ── Extension-backed Channel Connectors (20 Platforms) ───────────────────────

export interface ExtensionChannelConfig {
  draftOnly: boolean;
  defaultTags: string;
  targetAccountSlotId: string;
  targetPlatformUserId: string;
  targetUsername: string;
}

export interface ExtensionChannelClient {
  readonly platform: string;
  readonly settings: ExtensionChannelConfig;
}

export const ExtensionPublishCapability =
  defineCapability<ExtensionChannelClient>("extension-publish");

const extensionChannelSettingsSchema = z.object({
  draftOnly: z.boolean().default(true),
  defaultTags: z.string().default(""),
  targetAccountSlotId: z.string().default(""),
  targetPlatformUserId: z.string().default(""),
  targetUsername: z.string().default(""),
});

const emptyCredentialsSchema = z.object({});

interface ExtensionChannelConnectorSpec {
  id: string;
  displayName: string;
  description: string;
  tagsPlaceholder?: string;
}

const EXTENSION_CHANNEL_CONNECTOR_SPECS: readonly ExtensionChannelConnectorSpec[] = [
  {
    id: ChannelId.Zhihu,
    displayName: "知乎专栏",
    description: "通过本机浏览器扩展复用知乎登录态，将图文自动写入知乎专栏草稿箱。",
    tagsPlaceholder: "人工智能, 科技前沿",
  },
  {
    id: ChannelId.Juejin,
    displayName: "稀土掘金",
    description: "通过本机浏览器扩展复用掘金登录态，将 Markdown 原生写入掘金草稿箱。",
    tagsPlaceholder: "AI, 前端, 后端",
  },
  {
    id: ChannelId.Xiaohongshu,
    displayName: "小红书",
    description:
      "通过本机浏览器扩展自动适配短标题、分段笔记、标签与配图，写入小红书创作服务平台草稿。",
    tagsPlaceholder: "AI工具, 效率神器, 科技分享",
  },
  {
    id: ChannelId.Toutiao,
    displayName: "今日头条",
    description: "通过本机浏览器扩展复用头条号登录态，自动填充图文并保存至头条号草稿箱。",
    tagsPlaceholder: "科技, AI热点",
  },
  {
    id: ChannelId.Csdn,
    displayName: "CSDN",
    description:
      "通过本机浏览器扩展复用 CSDN 登录态，将 Markdown 自动填充至 CSDN 编辑器并保存草稿。",
    tagsPlaceholder: "人工智能, 架构设计",
  },
  {
    id: ChannelId.Bilibili,
    displayName: "B站专栏",
    description: "通过本机浏览器扩展调用 B 站创作中心专栏接口，自动写入专栏草稿箱。",
    tagsPlaceholder: "科技, AI, 编程",
  },
  {
    id: ChannelId.WeixinWeb,
    displayName: "微信公众号网页版",
    description: "免 AppSecret 与固定 IP 白名单：直接复用 mp.weixin.qq.com 网页登录态写入草稿。",
    tagsPlaceholder: "AI趋势, 深度观察",
  },
  {
    id: ChannelId.Weibo,
    displayName: "微博",
    description: "通过本机浏览器扩展写入微博头条文章或长图文动态草稿。",
    tagsPlaceholder: "AI, 科技资讯",
  },
  {
    id: ChannelId.Douyin,
    displayName: "抖音图文",
    description: "通过本机浏览器扩展向抖音创作者平台上传图文卡片、短标题与话题并暂存草稿。",
    tagsPlaceholder: "AI科普, 科技趋势",
  },
  {
    id: ChannelId.Baijiahao,
    displayName: "百家号",
    description: "通过本机浏览器扩展复用百家号登录态，将图文自动填充并保存至草稿箱。",
    tagsPlaceholder: "科技, 人工智能",
  },
  {
    id: ChannelId.Sohu,
    displayName: "搜狐号",
    description: "通过本机浏览器扩展将图文填充至搜狐号创作者编辑器并保存草稿。",
    tagsPlaceholder: "科技, 行业观察",
  },
  {
    id: ChannelId.Jianshu,
    displayName: "简书",
    description: "通过本机浏览器扩展复用简书登录态，将 Markdown 原生写入简书文集草稿。",
    tagsPlaceholder: "技术, 思考",
  },
  {
    id: ChannelId.Cnblogs,
    displayName: "博客园",
    description: "通过本机浏览器扩展复用博客园登录态，将 Markdown 文章写入博客园草稿箱。",
    tagsPlaceholder: "架构, AI, 开发",
  },
  {
    id: ChannelId.Segmentfault,
    displayName: "思否 SegmentFault",
    description: "通过本机浏览器扩展将技术文章 Markdown 自动写入思否草稿箱。",
    tagsPlaceholder: "AI, TypeScript",
  },
  {
    id: ChannelId.Oschina,
    displayName: "开源中国 OSChina",
    description: "通过本机浏览器扩展将技术博客 Markdown 自动写入开源中国草稿箱。",
    tagsPlaceholder: "开源, AI",
  },
  {
    id: ChannelId.Douban,
    displayName: "豆瓣日记",
    description: "通过本机浏览器扩展将长文填充至豆瓣日记编辑器并保存草稿。",
    tagsPlaceholder: "科技, 阅读笔记",
  },
  {
    id: ChannelId.Xueqiu,
    displayName: "雪球专栏",
    description: "通过本机浏览器扩展将产业分析长文填充至雪球专栏编辑器并保存草稿。",
    tagsPlaceholder: "AI产业链, 科技股",
  },
  {
    id: ChannelId.WeixinChannels,
    displayName: "微信视频号图文",
    description: "通过本机浏览器扩展向视频号助手图文页上传配图、标题与文案并保存草稿。",
    tagsPlaceholder: "AI趋势, 效率工具",
  },
  {
    id: ChannelId.Medium,
    displayName: "Medium",
    description: "通过本机浏览器扩展复用 Medium 网页登录态，自动将长文注入 Medium Story 草稿。",
    tagsPlaceholder: "AI, Technology, Engineering",
  },
  {
    id: ChannelId.Substack,
    displayName: "Substack",
    description: "通过本机浏览器扩展复用 Substack 创作者登录态，将 Newsletter 写入 Substack 草稿。",
    tagsPlaceholder: "AI, Newsletter",
  },
];

function defineExtensionChannelConnector(input: ExtensionChannelConnectorSpec) {
  return defineConnector({
    id: input.id,
    version: 1,
    displayName: `${input.displayName}（浏览器扩展）`,
    description: input.description,
    category: ConnectorCategory.Channel,
    capabilities: ["extension-publish"],
    settingsSchema: extensionChannelSettingsSchema,
    credentialsSchema: emptyCredentialsSchema,
    fields: [
      {
        key: "draftOnly",
        location: "settings",
        label: "仅保存到草稿箱（推荐）",
        input: "boolean",
        required: false,
        defaultValue: true,
        description: "复用本机浏览器登录态创建草稿，避免触发平台自动发文风控。",
        order: 10,
      },
      {
        key: "defaultTags",
        location: "settings",
        label: "默认标签 / 话题（逗号分隔，可选）",
        input: "text",
        required: false,
        defaultValue: "",
        placeholder: input.tagsPlaceholder ?? "AI, 技术趋势",
        order: 20,
      },
      {
        key: "targetAccountSlotId",
        location: "settings",
        label: "绑定扩展账号槽位 ID（多账号隔离，可选）",
        input: "text",
        required: false,
        defaultValue: "",
        description:
          "留空则使用浏览器当前活跃登录态；多账号运营时绑定扩展 Session Vault 的具体槽位，执行前将自动切换并做防串号校验。",
        order: 30,
      },
      {
        key: "targetPlatformUserId",
        location: "settings",
        label: "预期平台用户 ID（防串号守卫，可选）",
        input: "text",
        required: false,
        defaultValue: "",
        description: "填写后，扩展发稿前会强校验当前会话用户 ID 与此处一致，否则中止防止发错号。",
        order: 40,
      },
      {
        key: "targetUsername",
        location: "settings",
        label: "绑定账号昵称备注（可选）",
        input: "text",
        required: false,
        defaultValue: "",
        order: 50,
      },
    ],
    requestOverrides: false,
    create(context) {
      return {
        "extension-publish": {
          platform: input.id,
          settings: context.settings,
        } satisfies ExtensionChannelClient,
      };
    },
    async check(context) {
      const bound = context.settings.targetUsername || context.settings.targetPlatformUserId;
      return bound
        ? `${input.displayName}已绑定隔离账号「${bound}」，发布时将自动切换并强校验身份。`
        : `${input.displayName}已就绪；发布时将派发至本机 TrendPublish Companion 浏览器扩展。`;
    },
  });
}

export const extensionChannelConnectors = EXTENSION_CHANNEL_CONNECTOR_SPECS.map(
  defineExtensionChannelConnector,
);
