import { HomeLayout } from "fumadocs-ui/layouts/home";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  GitBranch,
  Globe,
  KeyRound,
  Layers,
  Lock,
  Minus,
  Puzzle,
  ShieldCheck,
  Sparkles,
  Terminal,
  Users,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { baseOptions } from "~/lib/layout.shared";

export function meta() {
  return [
    { title: "TrendPublish — 一次深度查证写作，一键分发到 34 个内容平台（22 稳定 + 12 实验性）" },
    {
      name: "description",
      content:
        "开源自托管 AI 内容生产与多平台分发工作台：22 个稳定渠道（14 官方 API + 8 扩展专用驱动）+ 12 个实验性扩展通用注入渠道，内置本地 AES-GCM 多账号加密隔离与防串号校验。",
    },
  ];
}

interface EvidenceSample {
  id: string;
  label: string;
  source: string;
  quote: string;
  digest: string;
}

const EVIDENCE_SAMPLES: EvidenceSample[] = [
  {
    id: "ev_01",
    label: "1",
    source: "vite.dev/blog/announcing-vite8",
    quote:
      "Vite 8 replaces both esbuild (dependency pre-bundling) and Rollup (production build) with Rolldown.",
    digest: "原文核验通过 · 来源已锁定",
  },
  {
    id: "ev_02",
    label: "2",
    source: "vite.dev/guide/migration",
    quote:
      "CommonJS default interop and parallel transform hook ordering may surface subtle edge cases.",
    digest: "原文核验通过 · 来源已锁定",
  },
  {
    id: "ev_03",
    label: "3",
    source: "rolldown.rs/roadmap",
    quote:
      "Full Bundle Mode for dev server remains opt-in experimental; 1.0 stabilizes API before output bytes.",
    digest: "原文核验通过 · 来源已锁定",
  },
];

type InstallMode = "script" | "brew" | "cli" | "docker" | "source";

const INSTALL_MODES: ReadonlyArray<{
  id: InstallMode;
  label: string;
  badge?: string;
  command: string;
  hint: string;
}> = [
  {
    id: "script",
    label: "一行命令安装",
    badge: "主推",
    command: "curl -fsSL https://becomeopc.com/trendpublish/install.sh | sh",
    hint: "macOS / Linux 一行安装（Windows PowerShell 用 irm https://becomeopc.com/trendpublish/install.ps1 | iex），自动处理 Node 22、国内镜像与开机自启",
  },
  {
    id: "brew",
    label: "Homebrew",
    badge: "偏好补充",
    command:
      "brew install becomeopc/tap/trendpublish && trendpublish init && trendpublish daemon start && trendpublish open",
    hint: "macOS / Linux Homebrew 偏好补充，安装后自动初始化、后台常驻并打开可视化工作台（默认端口 53683）",
  },
  {
    id: "cli",
    label: "npm CLI",
    badge: "补充",
    command:
      "npm install -g @becomeopc/trendpublish && trendpublish init && trendpublish daemon start && trendpublish open",
    hint: "已有 Node.js 20.11+ 环境补充，3 条命令自动初始化、后台常驻并打开可视化工作台（默认端口 53683）",
  },
  {
    id: "docker",
    label: "Docker 单容器",
    badge: "补充",
    command: "mkdir -p config data && cp .env.example config/.env && docker compose up -d",
    hint: "适合服务器与 NAS 24/7 定时运行，官方多架构镜像（amd64 / arm64）开箱即用",
  },
  {
    id: "source",
    label: "源码开发",
    command: "pnpm install && cp .env.example .env && pnpm run dev",
    hint: "适合二次开发与自定义渠道扩展（Node.js 24+ 与 pnpm 10）",
  },
];

const HERO_METRICS = [
  {
    value: "22 稳定",
    label: "+ 12 实验性渠道",
    detail: "14 官方 API + 8 扩展专用驱动稳定可用，12 通用注入实验性支持",
    icon: Globe,
  },
  {
    value: "0 上传",
    label: "本地加密多账号",
    detail: "Cookie 仅以 AES-GCM 存在本机，发前强制校验账号防串号",
    icon: ShieldCheck,
  },
  {
    value: "1 稿多号",
    label: "独立风格与排版",
    detail: "公众号长文、小红书卡片、知乎分析自动差异化适配",
    icon: Sparkles,
  },
  {
    value: "100%",
    label: "原文溯源防幻觉",
    detail: "抓取原文逐句核验引用，绝不胡编数据与假链接",
    icon: FileCheck2,
  },
];

type ChannelCategory = "all" | "cn-major" | "tech-blog" | "vertical-kb" | "global-auto";
type ChannelDeliveryMode = "api" | "ext-dedicated" | "ext-generic";
type ChannelTier = "stable" | "experimental";

interface ChannelShowcaseItem {
  name: string;
  category: Exclude<ChannelCategory, "all">;
  mode: ChannelDeliveryMode;
  tier: ChannelTier;
  highlight: string;
}

const CHANNEL_CATEGORIES: ReadonlyArray<{ id: ChannelCategory; label: string; count: number }> = [
  { id: "all", label: "全部渠道", count: 34 },
  { id: "cn-major", label: "国内内容大站", count: 10 },
  { id: "tech-blog", label: "技术社区与博客", count: 12 },
  { id: "vertical-kb", label: "知识库与垂类", count: 6 },
  { id: "global-auto", label: "海外与自动化", count: 6 },
];

const ALL_CHANNELS: ReadonlyArray<ChannelShowcaseItem> = [
  // 国内内容大站 (10: 5 稳定 / 5 实验性)
  {
    name: "微信公众号（API）",
    category: "cn-major",
    mode: "api",
    tier: "stable",
    highlight:
      "AI 动态排版 / 固定模板、内置默认封面兜底（可选 AI 生图）、支持托管 Relay 与住宅代理",
  },
  {
    name: "知乎专栏",
    category: "cn-major",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：自动转存图片到知乎图床，原生 Web API 高速直写草稿箱",
  },
  {
    name: "小红书",
    category: "cn-major",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：自动适配 20 字短标题、卡片分段、话题标签与最多 9 张配图",
  },
  {
    name: "哔哩哔哩专栏",
    category: "cn-major",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：自动上传封面与正图，原生直写 B 站专栏草稿箱",
  },
  {
    name: "今日头条",
    category: "cn-major",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：富文本图文填充并自动触发头条号保存草稿",
  },
  {
    name: "微信公众号（网页版）",
    category: "cn-major",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：免 AppSecret 与白名单，但平台改版可能失效",
  },
  {
    name: "抖音图文",
    category: "cn-major",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：短标题 + 多图上传暂存草稿，依赖页面选择器",
  },
  {
    name: "微博头条文章",
    category: "cn-major",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：长文与配图同步填入微博头条草稿箱，平台改版可能失效",
  },
  {
    name: "百家号",
    category: "cn-major",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：复用百度登录态填入草稿，平台改版可能失效",
  },
  {
    name: "搜狐号",
    category: "cn-major",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：富文本图文同步至搜狐号草稿箱，平台改版可能失效",
  },
  // 技术社区与博客 (12: 9 稳定 / 3 实验性)
  {
    name: "稀土掘金",
    category: "tech-blog",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：自动传图到掘金图床，原生 Markdown 直写草稿箱",
  },
  {
    name: "GitHub Markdown",
    category: "tech-blog",
    mode: "api",
    tier: "stable",
    highlight: "直推分支或自动创建 PR，完美适配 Astro / Hexo / Hugo 博客",
  },
  {
    name: "Ghost",
    category: "tech-blog",
    mode: "api",
    tier: "stable",
    highlight: "Admin API JWT 认证、自动传图，支持 Newsletter 邮件推送",
  },
  {
    name: "WordPress",
    category: "tech-blog",
    mode: "api",
    tier: "stable",
    highlight: "官方 REST API 自动上传特色图、正文图并设置分类标签",
  },
  {
    name: "Dev.to",
    category: "tech-blog",
    mode: "api",
    tier: "stable",
    highlight: "Forem 官方 API 原生提交英文技术 Markdown 与系列文章",
  },
  {
    name: "Hashnode",
    category: "tech-blog",
    mode: "api",
    tier: "stable",
    highlight: "GraphQL v2 自动创建英文技术博客草稿或正式发布",
  },
  {
    name: "CSDN",
    category: "tech-blog",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：标准 Markdown 注入编辑器并触发保存草稿",
  },
  {
    name: "简书",
    category: "tech-blog",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：自动定位默认文集并直写 Markdown 草稿",
  },
  {
    name: "博客园",
    category: "tech-blog",
    mode: "ext-dedicated",
    tier: "stable",
    highlight: "专用驱动：原生后台接口直写 Markdown 随笔草稿",
  },
  {
    name: "思否 SegmentFault",
    category: "tech-blog",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：Markdown 注入思否写作页，平台改版可能失效",
  },
  {
    name: "开源中国 OSChina",
    category: "tech-blog",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：Markdown 注入 OSChina 草稿，平台改版可能失效",
  },
  {
    name: "豆瓣日记",
    category: "tech-blog",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：长文与配图注入豆瓣日记草稿箱，平台改版可能失效",
  },
  // 知识库与垂类 (6: 4 稳定 / 2 实验性)
  {
    name: "语雀",
    category: "vertical-kb",
    mode: "api",
    tier: "stable",
    highlight: "Open API 自动写入团队或个人知识库文档",
  },
  {
    name: "Notion",
    category: "vertical-kb",
    mode: "api",
    tier: "stable",
    highlight: "文章自动转为原生 Notion Blocks 写入指定 Database",
  },
  {
    name: "Telegram 频道",
    category: "vertical-kb",
    mode: "api",
    tier: "stable",
    highlight: "Bot API 图文播报，长文自动智能分段发送",
  },
  {
    name: "Discord",
    category: "vertical-kb",
    mode: "api",
    tier: "stable",
    highlight: "支持普通频道 Embed 与 Forum 社区论坛自动开帖",
  },
  {
    name: "雪球专栏",
    category: "vertical-kb",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：长文注入雪球专栏草稿箱，平台改版可能失效",
  },
  {
    name: "微信视频号图文",
    category: "vertical-kb",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：图文短文案与多图上传，高风控且平台改版可能失效",
  },
  // 海外与自动化 (6: 4 稳定 / 2 实验性)
  {
    name: "Bluesky",
    category: "global-auto",
    mode: "api",
    tier: "stable",
    highlight: "AT Protocol 官方直发，长文自动拆条连续 Thread",
  },
  {
    name: "Mastodon",
    category: "global-auto",
    mode: "api",
    tier: "stable",
    highlight: "支持任意实例，图片直传与长文串推",
  },
  {
    name: "Postiz 网关",
    category: "global-auto",
    mode: "api",
    tier: "stable",
    highlight: "复用一套网关扩展对接 X / LinkedIn / Threads 等海外社媒",
  },
  {
    name: "通用 Webhook",
    category: "global-auto",
    mode: "api",
    tier: "stable",
    highlight: "带幂等键与 HMAC-SHA256 签名，轻松串联 n8n / 自研 CMS",
  },
  {
    name: "Medium",
    category: "global-auto",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：复用浏览器直写草稿，平台改版可能失效",
  },
  {
    name: "Substack",
    category: "global-auto",
    mode: "ext-generic",
    tier: "experimental",
    highlight: "实验性通用注入：Newsletter 富文本草稿同步，平台改版可能失效",
  },
];

const COMPARISON_ROWS = [
  {
    dimension: "内容真实度与质感",
    others: "拿搜索摘要直接拼，常编造数据和假链接，满篇「总而言之」AI 腔",
    ours: "抓取原文精读并逐句核验引用，查无实据绝不胡编，内置反 AI 味规范",
  },
  {
    dimension: "一稿多平台体验",
    others: "同一篇原文生硬复制到各平台，小红书像论文、知乎像通稿",
    ours: "母稿冻结复用，按每个账号的写作风格与排版模板自动差异化改写",
  },
  {
    dimension: "覆盖平台广度",
    others: "只支持公众号或少数国外平台，国内大站接不进来",
    ours: "34 个渠道明确分级：22 个稳定渠道（14 官方 API + 8 扩展专用驱动）+ 12 个实验性通用注入渠道",
  },
  {
    dimension: "多账号与 Cookie 安全",
    others: "要求把平台 Cookie 上传到第三方云端，容易异地风控或串号发错",
    ours: "Cookie 仅以 AES-GCM 加密存在本机，发前强制核验账号 ID，并支持多 Chrome Profile 隔离",
  },
  {
    dimension: "失败重试与成本",
    others: "网络一抖就得从头重跑，配图重复扣费、草稿箱发重两篇",
    ours: "每步状态落盘，失败只重跑失败环节；绝不重复生图、绝不盲目重发草稿",
  },
  {
    dimension: "费用与数据掌控",
    others: "按月高额订阅、限制账号数，历史文章和提示词锁在别人后台",
    ours: "MIT 开源免费自托管，自带任意模型 Key，无限账号与扩展节点",
  },
];

const PERSONAS = [
  {
    title: "独立开发者 & 技术博主",
    summary: "写完一篇技术复盘，不再花 2 小时逐个平台贴图改格式。",
    channels: "公众号 + 知乎 + 掘金 + CSDN + 博客园 + GitHub + Dev.to + Hashnode",
    icon: Terminal,
  },
  {
    title: "自媒体 & 内容工作室",
    summary: "一份深度研究自动分装成公众号长文、小红书卡片、抖音图文与 B 站专栏。",
    channels: "公众号 + 小红书 + 抖音图文 + 今日头条 + B 站专栏 + 微博",
    icon: Sparkles,
  },
  {
    title: "多账号矩阵运营团队",
    summary: "单浏览器多账号加密切换 + 多 Chrome Profile 物理隔离，发前硬校验绝不串号。",
    channels: "无限隔离账号槽位 + 多扩展节点协同 + 统一发布台账",
    icon: Users,
  },
  {
    title: "出海 & 双语创作者",
    summary: "一套工作台同时管齐中文渠道与海外专栏、Newsletter 和社媒矩阵。",
    channels: "Ghost + Medium + Substack + Bluesky + Mastodon + Telegram + Discord",
    icon: Globe,
  },
];

const JOURNEY_STEPS = [
  {
    step: "01",
    title: "一条命令启动工作台",
    detail:
      "执行 curl -fsSL https://becomeopc.com/trendpublish/install.sh | sh（或 Homebrew / npm / Docker 补充方式），30 秒打开本地可视化管理界面。",
    href: "/docs/getting-started",
    cta: "看安装步骤",
  },
  {
    step: "02",
    title: "配置模型与关注主题",
    detail: "填入你的 OpenAI 兼容或 Gemini 密钥，设置「内容身份」和想跟踪的资讯源或关键词。",
    href: "/docs/configuration",
    cta: "看配置手册",
  },
  {
    step: "03",
    title: "装好插件并入库多账号",
    detail:
      "从 Chrome 商店一键安装官方扩展（或加载离线 ZIP），工作台点击一键配对并导入已登录平台多账号。",
    href: "/docs/browser-extension",
    cta: "看插件教程",
  },
  {
    step: "04",
    title: "定时或一键发满 34 渠道",
    detail: "自动产出带出处母稿并按账号分装，API 渠道定时直发、插件渠道安全送达草稿箱验收。",
    href: "/docs/channels",
    cta: "看全部渠道",
  },
];

type ChannelKey = "weixin" | "xiaohongshu" | "zhihu" | "social";

interface ChannelPreview {
  key: ChannelKey;
  tab: string;
  styleName: string;
  templateLabel: string;
  badge: string;
}

const CHANNELS: ChannelPreview[] = [
  {
    key: "weixin",
    tab: "微信公众号",
    styleName: "公众号深度叙事",
    templateLabel: "AI 动态排版 / 固定模板",
    badge: "自动配 21:9 封面 + 精致内联 HTML",
  },
  {
    key: "xiaohongshu",
    tab: "小红书",
    styleName: "小红书图文卡片",
    templateLabel: "20 字短标题 + 分段要点",
    badge: "自动传配图 + 话题标签 · 暂存草稿",
  },
  {
    key: "zhihu",
    tab: "知乎专栏",
    styleName: "知乎深度分析",
    templateLabel: "结论前置 + 证据拆解",
    badge: "自动转存知乎图床 · Web API 直写",
  },
  {
    key: "social",
    tab: "Bluesky / 海外社媒",
    styleName: "高密度社媒短帖",
    templateLabel: "单刀直入 + 自动拆 Thread",
    badge: "官方 API 24/7 定时直发",
  },
];

export default function Home() {
  const [installMode, setInstallMode] = useState<InstallMode>("script");
  const [selectedEvidence, setSelectedEvidence] = useState<string>("ev_01");
  const [activeChannel, setActiveChannel] = useState<ChannelKey>("weixin");
  const [channelCategory, setChannelCategory] = useState<ChannelCategory>("all");
  const [copied, setCopied] = useState(false);

  const currentInstall = INSTALL_MODES.find((item) => item.id === installMode) ?? INSTALL_MODES[0]!;
  const activeEv =
    EVIDENCE_SAMPLES.find((item) => item.id === selectedEvidence) ?? EVIDENCE_SAMPLES[0]!;
  const currentChannel = CHANNELS.find((item) => item.key === activeChannel) ?? CHANNELS[0]!;
  const visibleChannels =
    channelCategory === "all"
      ? ALL_CHANNELS
      : ALL_CHANNELS.filter((item) => item.category === channelCategory);

  function handleCopy() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(currentInstall.command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <HomeLayout {...baseOptions()}>
      <div className="relative overflow-hidden">
        {/* 1. Product Hero */}
        <section className="tp-paper-grid relative border-b border-fd-border">
          <div className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8 sm:pt-18">
            <div className="max-w-3xl space-y-6">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-fd-border bg-fd-background/90 px-3 py-1 text-xs text-fd-muted-foreground shadow-2xs backdrop-blur-xs">
                <span className="size-1.5 rounded-full bg-fd-primary" />
                <span className="font-semibold text-fd-foreground">TrendPublish v4</span>
                <span>开源自托管 · 22 稳定 + 12 实验性发布渠道 · 本地加密多账号插件</span>
              </div>

              <h1 className="text-3xl font-bold leading-[1.15] tracking-tight text-fd-foreground sm:text-5xl">
                一次深度查证写作，
                <br />
                <span className="text-fd-primary">一键分发到 34 个内容平台。</span>
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-fd-muted-foreground sm:text-lg">
                从全网追踪资讯、抓取原文逐句核验出处，到按每个平台的调性自动改写与排版配图，再通过{" "}
                <strong className="font-semibold text-fd-foreground">
                  22 个稳定渠道（14 官方 API + 8 扩展专用驱动）与 12 个实验性通用注入渠道
                </strong>{" "}
                安全送达各平台草稿箱。
                <span className="text-fd-foreground">
                  免费开源、数据留在自己电脑、Cookie 绝不上传云端、绝不串号发重。
                </span>
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/docs/getting-started"
                  className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-5 py-2.5 text-sm font-semibold text-fd-primary-foreground shadow-xs transition hover:opacity-90"
                >
                  5 分钟快速上手
                  <ArrowRight className="size-4" />
                </Link>
                <Link
                  to="/docs/browser-extension"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <Puzzle className="size-4 text-fd-primary" />
                  安装浏览器插件
                </Link>
                <Link
                  to="/docs/channels"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <Layers className="size-4 text-fd-muted-foreground" />
                  查看全部 34 个渠道
                </Link>
              </div>

              {/* Copyable multi-mode installer */}
              <div className="max-w-2xl space-y-2 pt-2">
                <div
                  role="tablist"
                  aria-label="选择启动方式"
                  className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-fd-border bg-fd-card/85 p-1 text-xs"
                >
                  {INSTALL_MODES.map((mode) => {
                    const active = mode.id === installMode;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setInstallMode(mode.id);
                          setCopied(false);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-medium transition ${
                          active
                            ? "bg-fd-background text-fd-foreground shadow-2xs"
                            : "text-fd-muted-foreground hover:text-fd-foreground"
                        }`}
                      >
                        <span>{mode.label}</span>
                        {mode.badge ? (
                          <span className="rounded bg-fd-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-fd-primary">
                            {mode.badge}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-3 rounded-lg border border-fd-border bg-fd-background/95 px-3.5 py-2.5 font-mono text-xs text-fd-muted-foreground shadow-2xs">
                  <Terminal className="size-3.5 shrink-0 text-fd-primary" />
                  <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap text-fd-foreground">
                    {currentInstall.command}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    aria-label="复制启动命令"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-fd-border bg-fd-card px-2 py-1 font-sans text-[11px] text-fd-foreground transition hover:bg-fd-accent"
                  >
                    {copied ? (
                      <>
                        <Check className="size-3 text-emerald-600 dark:text-emerald-400" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="size-3" />
                        复制
                      </>
                    )}
                  </button>
                </div>
                <p className="text-xs text-fd-muted-foreground">{currentInstall.hint}</p>
              </div>
            </div>

            {/* 4 Key Product Advantage Highlights */}
            <div className="mt-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {HERO_METRICS.map((metric) => {
                const Icon = metric.icon;
                return (
                  <div
                    key={metric.label}
                    className="rounded-xl border border-fd-border bg-fd-background/95 p-4 shadow-2xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xl font-bold tracking-tight text-fd-primary">
                        {metric.value}
                      </span>
                      <Icon className="size-4 text-fd-muted-foreground" />
                    </div>
                    <p className="mt-1.5 text-sm font-semibold text-fd-foreground">
                      {metric.label}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-fd-muted-foreground">
                      {metric.detail}
                    </p>
                  </div>
                );
              })}
            </div>

            {/* 2. Interactive Demo: One Research Draft -> Multiple Platform Voices */}
            <div className="mt-10 rounded-2xl border border-fd-border bg-fd-background shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fd-border bg-fd-card/60 px-4 py-3 sm:px-6">
                <div className="flex items-center gap-2 text-xs font-medium text-fd-foreground">
                  <GitBranch className="size-4 text-fd-primary" />
                  <span>效果预览：同一份查证母稿，如何自动变成 4 种平台爆款画风</span>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-fd-muted-foreground">
                  <Lock className="size-3 text-emerald-600 dark:text-emerald-400" />
                  <span>改写语气与版式，绝不丢原始出处、不改核心事实</span>
                </div>
              </div>

              <div className="grid divide-y divide-fd-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                {/* Left: Verified Master Draft */}
                <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-5">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-fd-accent px-2 py-0.5 text-[11px] font-semibold text-fd-foreground">
                        已冻结查证母稿（一稿复用）
                      </span>
                      <span className="text-[11px] text-fd-muted-foreground">3 条原文出处</span>
                    </div>

                    <div className="space-y-2.5 text-sm leading-relaxed text-fd-foreground">
                      <p className="font-semibold">
                        Vite 8 与 Rolldown：单一打包器之后，真正变的是什么
                      </p>
                      <p className="text-fd-muted-foreground">
                        Vite 8.0 把开发期预构建的 esbuild 与生产构建的 Rollup 合并进单一 Rust 打包器
                        Rolldown
                        <EvidenceChip
                          sample={EVIDENCE_SAMPLES[0]!}
                          active={selectedEvidence === "ev_01"}
                          onClick={() => setSelectedEvidence("ev_01")}
                        />
                        。配置兼容层能接住大多数旧参数，但真正的升级摩擦藏在 CJS default
                        判定与并行插件 hook 的执行顺序里
                        <EvidenceChip
                          sample={EVIDENCE_SAMPLES[1]!}
                          active={selectedEvidence === "ev_02"}
                          onClick={() => setSelectedEvidence("ev_02")}
                        />
                        。至于 bundled dev，目前仍是实验开关，Rolldown 1.0 优先锁定的是 API
                        而非字节级产物
                        <EvidenceChip
                          sample={EVIDENCE_SAMPLES[2]!}
                          active={selectedEvidence === "ev_03"}
                          onClick={() => setSelectedEvidence("ev_03")}
                        />
                        。
                      </p>
                    </div>
                  </div>

                  {/* Interactive Evidence Inspector */}
                  <div className="mt-5 rounded-xl border border-fd-border bg-fd-card/80 p-3.5 text-xs">
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <span className="font-semibold text-fd-primary">
                        出处 [{activeEv.label}] 原文对照
                      </span>
                      <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                        {activeEv.digest}
                      </span>
                    </div>
                    <p className="leading-relaxed text-fd-foreground">“{activeEv.quote}”</p>
                    <p className="mt-1.5 font-mono text-[11px] text-fd-muted-foreground">
                      来源：{activeEv.source}（点击正文 [1][2][3] 角标可切换核对）
                    </p>
                  </div>
                </div>

                {/* Right: Platform Output Switcher */}
                <div className="flex flex-col p-5 sm:p-6 lg:col-span-7">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
                    <div
                      role="tablist"
                      aria-label="切换目标渠道预览"
                      className="inline-flex flex-wrap gap-1 rounded-lg border border-fd-border bg-fd-card p-1"
                    >
                      {CHANNELS.map((channel) => {
                        const selected = channel.key === activeChannel;
                        return (
                          <button
                            key={channel.key}
                            type="button"
                            role="tab"
                            aria-selected={selected}
                            onClick={() => setActiveChannel(channel.key)}
                            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                              selected
                                ? "bg-fd-background text-fd-foreground shadow-2xs"
                                : "text-fd-muted-foreground hover:text-fd-foreground"
                            }`}
                          >
                            {channel.tab}
                          </button>
                        );
                      })}
                    </div>

                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      <Check className="size-3" />
                      3/3 出处完整保留
                    </span>
                  </div>

                  {/* Metadata bar */}
                  <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fd-muted-foreground">
                    <span>
                      写作风格：
                      <strong className="text-fd-foreground">{currentChannel.styleName}</strong>
                    </span>
                    <span>
                      版式结构：
                      <strong className="text-fd-foreground">{currentChannel.templateLabel}</strong>
                    </span>
                    <span className="font-medium text-fd-primary">{currentChannel.badge}</span>
                  </div>

                  {/* Live Rendered Output Card */}
                  <div className="flex-1 rounded-xl border border-fd-border bg-fd-card/50 p-4 sm:p-5">
                    {activeChannel === "weixin" ? (
                      <div className="space-y-3.5">
                        <div className="tp-cover-art relative h-28 overflow-hidden rounded-lg px-4 py-3">
                          <svg
                            viewBox="0 0 420 96"
                            aria-hidden="true"
                            className="h-full w-full opacity-90"
                          >
                            <path
                              d="M 10 48 C 90 48, 120 22, 168 22 C 216 22, 210 74, 258 74 C 306 74, 330 48, 410 48"
                              fill="none"
                              stroke="url(#tp-line)"
                              strokeWidth="3"
                              strokeLinecap="round"
                            />
                            <path
                              d="M 10 56 C 100 56, 130 28, 168 28 C 210 28, 216 68, 258 68 C 302 68, 335 56, 410 56"
                              fill="none"
                              stroke="rgba(125,211,252,0.35)"
                              strokeWidth="1.2"
                            />
                            <defs>
                              <linearGradient id="tp-line" x1="0%" y1="0%" x2="100%" y2="0%">
                                <stop offset="0%" stopColor="#fb923c" />
                                <stop offset="50%" stopColor="#38bdf8" />
                                <stop offset="100%" stopColor="#fb923c" />
                              </linearGradient>
                            </defs>
                          </svg>
                          <span className="absolute bottom-2 right-2.5 rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-white/85">
                            自动生成 21:9 公众号封面
                          </span>
                        </div>

                        <div className="space-y-2">
                          <p className="font-mono text-[11px] font-semibold tracking-wider text-fd-primary uppercase">
                            深巷工程观察 · VITE 8 / ROLLDOWN
                          </p>
                          <h3 className="text-base font-bold leading-snug text-fd-foreground">
                            Rolldown 统一了构建链，真正变的是那些没人写在迁移文档里的语义
                          </h3>
                          <blockquote className="border-l-2 border-fd-primary pl-3 text-xs leading-relaxed text-fd-muted-foreground">
                            esbuild 和 Rollup 合二为一后，提速只是表象。升级前真正要盘的，是项目里
                            CJS default 导出和并行 hook 顺序有没有隐式依赖。
                          </blockquote>
                        </div>
                      </div>
                    ) : null}

                    {activeChannel === "xiaohongshu" ? (
                      <div className="space-y-3 text-sm">
                        <p className="font-bold text-fd-foreground">
                          Vite 8 升级避坑：这 3 个语义变化先核对！
                        </p>
                        <ul className="space-y-2 text-xs leading-relaxed text-fd-muted-foreground">
                          <li className="rounded-lg border border-fd-border bg-fd-background px-3 py-2">
                            <strong className="text-fd-foreground">01 双引擎变单引擎</strong> — dev
                            预构建和 prod 打包都收进 Rolldown，开发与上线行为更一致
                          </li>
                          <li className="rounded-lg border border-fd-border bg-fd-background px-3 py-2">
                            <strong className="text-fd-foreground">02 兼容层兜不住语义</strong> —
                            老包的 CJS default 判定、并行插件 hook 顺序最容易踩坑
                          </li>
                          <li className="rounded-lg border border-fd-border bg-fd-background px-3 py-2">
                            <strong className="text-fd-foreground">03 别急着开 bundled dev</strong>{" "}
                            — 目前仍是实验开关，1.0 先锁 API，不锁最终产物字节
                          </li>
                        </ul>
                        <p className="text-xs font-medium text-fd-primary">
                          #前端开发 #Vite8 #工程化避坑
                        </p>
                      </div>
                    ) : null}

                    {activeChannel === "zhihu" ? (
                      <div className="space-y-2.5 text-xs leading-relaxed">
                        <p className="text-sm font-bold text-fd-foreground">
                          先说结论：Vite 8 的核心收益是 dev / build 语义收敛，而非单纯的构建提速。
                        </p>
                        <p className="text-fd-muted-foreground">
                          过去 Vite 一直用 esbuild 做开发预构建、Rollup 做生产打包，两套工具链在边界
                          case 上的差异是很多“本地正常、上线报错”的根源。合并进 Rolldown
                          后，配置兼容层能覆盖大部分旧写法，但 CJS interop 与 hook
                          并行语义仍需回归测试。
                        </p>
                        <p className="text-[11px] font-medium text-fd-primary">
                          适用建议：中大型 Monorepo 可按模块灰度升级，暂不建议在生产默认开启 bundled
                          dev。
                        </p>
                      </div>
                    ) : null}

                    {activeChannel === "social" ? (
                      <div className="space-y-3 text-sm leading-relaxed text-fd-foreground">
                        <p>
                          Vite 8 把 esbuild + Rollup 合并成单一 Rust 打包器 Rolldown。
                          真正省心的地方不是快了几秒，而是 dev 和 build 终于说同一种语言了。
                        </p>
                        <p className="text-xs text-fd-muted-foreground">
                          1/2 准备升级的团队先看两处：老 CJS 依赖的 default
                          导出，以及强依赖串行顺序的自定义 plugin hook。bundled dev
                          先观望，目前还是实验特性。
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Interactive 34-Channel Publishing Matrix */}
        <section className="border-b border-fd-border bg-fd-card/30">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2">
                <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
                  34 Publishing Channels · 22 Stable + 12 Experimental
                </p>
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                  34 个国内外内容平台，稳定与实验性透明分级
                </h2>
                <p className="text-sm leading-relaxed text-fd-muted-foreground">
                  <strong className="text-fd-foreground">22 个稳定渠道</strong>包含 14 个官方 API
                  专用实现与 8 个浏览器扩展专用驱动；其余{" "}
                  <strong className="text-fd-foreground">12 个实验性渠道</strong>
                  采用通用编辑器选择器注入，受目标平台改版影响，建议草稿箱复核。
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  to="/docs/channels"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-fd-primary px-4 py-2 text-xs font-semibold text-fd-primary-foreground transition hover:opacity-90"
                >
                  查看完整渠道对比表
                  <ArrowRight className="size-3.5" />
                </Link>
                <a
                  href="https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-xs font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <Download className="size-3.5" />
                  Chrome 商店安装扩展
                </a>
              </div>
            </div>

            {/* Category Filter Pills */}
            <div
              role="tablist"
              aria-label="按场景筛选发布渠道"
              className="mb-5 flex flex-wrap items-center gap-2"
            >
              {CHANNEL_CATEGORIES.map((cat) => {
                const active = cat.id === channelCategory;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setChannelCategory(cat.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-fd-foreground text-fd-background"
                        : "border border-fd-border bg-fd-background text-fd-muted-foreground hover:text-fd-foreground"
                    }`}
                  >
                    <span>{cat.label}</span>
                    <span className={active ? "opacity-75" : "text-fd-muted-foreground"}>
                      {cat.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Channel Cards Grid */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visibleChannels.map((item) => (
                <div
                  key={item.name}
                  className="flex flex-col justify-between gap-2 rounded-xl border border-fd-border bg-fd-background p-4 transition hover:border-fd-primary/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-fd-foreground">{item.name}</h3>
                    <ChannelModeBadge mode={item.mode} tier={item.tier} />
                  </div>
                  <p className="text-xs leading-relaxed text-fd-muted-foreground">
                    {item.highlight}
                  </p>
                </div>
              ))}
            </div>

            {/* Browser Extension Highlight Strip */}
            <div className="mt-8 rounded-2xl border border-fd-border bg-fd-background p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="max-w-2xl space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-fd-primary">
                    <KeyRound className="size-3.5" />
                    <span>官方浏览器发布伴侣（TrendPublish Companion）</span>
                  </div>
                  <h3 className="text-base font-bold text-fd-foreground">
                    无需开发环境，Chrome Web Store 一键安装即可解锁 20 个平台与本地加密多账号隔离
                  </h3>
                  <p className="text-xs leading-relaxed text-fd-muted-foreground">
                    所有平台登录 Cookie 仅以 AES-GCM-256
                    加密保存在你的电脑本地，绝不上传服务端；支持一键导入当前账号、引导扫码添加副号、发布前强制校验账号
                    ID 防串号，并支持多 Chrome Profile 物理隔离高风控矩阵。
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-fd-primary px-4 py-2 text-xs font-semibold text-fd-primary-foreground transition hover:opacity-90"
                  >
                    <Puzzle className="size-3.5" />
                    Chrome 商店一键安装
                    <ArrowUpRight className="size-3.5" />
                  </a>
                  <Link
                    to="/docs/browser-extension"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-xs font-semibold text-fd-foreground transition hover:bg-fd-accent"
                  >
                    查看安装与接入教程
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4. Competitive Advantages Comparison */}
        <section className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <div className="mb-10 max-w-2xl space-y-2">
            <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
              Why TrendPublish
            </p>
            <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
              对比传统 AI 写作与云端分发工具，我们的 6 大优势
            </h2>
            <p className="text-sm text-fd-muted-foreground">
              不靠云端托管你的账号 Cookie，也不拿泛泛的 AI
              废话凑字数——把真实内容力与工程级稳定性真正交给创作者自己。
            </p>
          </div>

          <div className="overflow-hidden rounded-2xl border border-fd-border bg-fd-background">
            <div className="grid grid-cols-12 border-b border-fd-border bg-fd-card/70 px-5 py-3 text-xs font-semibold text-fd-foreground">
              <div className="col-span-12 sm:col-span-3">核心维度</div>
              <div className="hidden text-fd-muted-foreground sm:col-span-4 sm:block">
                传统脚本 / 云端分发 SaaS
              </div>
              <div className="hidden text-fd-primary sm:col-span-5 sm:block">TrendPublish v4</div>
            </div>
            <div className="divide-y divide-fd-border">
              {COMPARISON_ROWS.map((row) => (
                <div
                  key={row.dimension}
                  className="grid grid-cols-12 items-start gap-2 px-5 py-4 text-xs sm:gap-4"
                >
                  <div className="col-span-12 font-semibold text-fd-foreground sm:col-span-3">
                    {row.dimension}
                  </div>
                  <div className="col-span-12 flex items-start gap-2 leading-relaxed text-fd-muted-foreground sm:col-span-4">
                    <Minus className="mt-0.5 size-3.5 shrink-0 opacity-60" />
                    <span>{row.others}</span>
                  </div>
                  <div className="col-span-12 flex items-start gap-2 font-medium leading-relaxed text-fd-foreground sm:col-span-5">
                    <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span>{row.ours}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* 5. Who Is It For */}
        <section className="border-t border-fd-border bg-fd-card/30">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <div className="mb-8 max-w-2xl space-y-2">
              <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
                Use Cases
              </p>
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                不管你是个人博主还是矩阵团队，都能立刻提效
              </h2>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {PERSONAS.map((persona) => {
                const Icon = persona.icon;
                return (
                  <article
                    key={persona.title}
                    className="flex flex-col justify-between rounded-2xl border border-fd-border bg-fd-background p-5"
                  >
                    <div className="space-y-3">
                      <span className="inline-flex size-8 items-center justify-center rounded-lg bg-fd-primary/10 text-fd-primary">
                        <Icon className="size-4" />
                      </span>
                      <h3 className="text-sm font-bold text-fd-foreground">{persona.title}</h3>
                      <p className="text-xs leading-relaxed text-fd-muted-foreground">
                        {persona.summary}
                      </p>
                    </div>
                    <p className="mt-4 border-t border-fd-border pt-3 text-[11px] leading-relaxed text-fd-foreground/85">
                      常用组合：{persona.channels}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* 6. 4-Step Product Getting-Started Journey */}
        <section className="border-t border-fd-border">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
                  How To Start
                </p>
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                  从零启动到全网发文，只需要 4 步
                </h2>
              </div>
              <Link
                to="/docs/getting-started"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-fd-primary hover:underline"
              >
                打开完整保姆级使用教程
                <ArrowUpRight className="size-4" />
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {JOURNEY_STEPS.map((item) => (
                <div
                  key={item.step}
                  className="flex flex-col justify-between rounded-2xl border border-fd-border bg-fd-card/40 p-5"
                >
                  <div className="space-y-2.5">
                    <span className="inline-flex items-center gap-1 font-mono text-xs font-bold text-fd-primary">
                      <Zap className="size-3" />
                      STEP {item.step}
                    </span>
                    <h3 className="text-sm font-bold text-fd-foreground">{item.title}</h3>
                    <p className="text-xs leading-relaxed text-fd-muted-foreground">
                      {item.detail}
                    </p>
                  </div>
                  <Link
                    to={item.href}
                    className="mt-5 inline-flex items-center gap-1 text-xs font-medium text-fd-primary hover:underline"
                  >
                    {item.cta}
                    <ArrowRight className="size-3" />
                  </Link>
                </div>
              ))}
            </div>

            {/* Bottom CTA */}
            <div className="mt-12 flex flex-col items-start justify-between gap-6 rounded-2xl border border-fd-border bg-fd-card/60 p-6 sm:flex-row sm:items-center sm:p-8">
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-fd-foreground sm:text-xl">
                  现在就部署属于你自己的全渠道内容发布工作台
                </h2>
                <p className="text-sm text-fd-muted-foreground">
                  开源免费、本地运行、自带模型密钥，5 分钟跑出第一篇有出处的深度文章并一键分发。
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Link
                  to="/docs/getting-started"
                  className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground transition hover:opacity-90"
                >
                  开始使用
                  <ArrowRight className="size-4" />
                </Link>
                <Link
                  to="/docs/browser-extension"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <Puzzle className="size-3.5 text-fd-primary" />
                  安装浏览器插件
                </Link>
                <Link
                  to="/docs"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  阅读产品介绍
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    </HomeLayout>
  );
}

function ChannelModeBadge({ mode, tier }: { mode: ChannelDeliveryMode; tier: ChannelTier }) {
  if (mode === "api") {
    return (
      <span className="shrink-0 rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
        稳定 · 官方 API
      </span>
    );
  }
  if (tier === "stable") {
    return (
      <span className="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
        稳定 · 专用驱动
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
      实验性 · 通用注入
    </span>
  );
}

function EvidenceChip({
  sample,
  active,
  onClick,
}: {
  sample: EvidenceSample;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`mx-0.5 inline-flex items-center rounded px-1.5 py-0.5 align-baseline font-mono text-[11px] font-semibold transition ${
        active
          ? "bg-fd-primary text-fd-primary-foreground"
          : "bg-fd-accent text-fd-primary hover:bg-fd-primary/15"
      }`}
      title={`核对出处 [${sample.label}]`}
    >
      [{sample.label}]
    </button>
  );
}
