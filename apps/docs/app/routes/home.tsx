import { HomeLayout } from "fumadocs-ui/layouts/home";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  FileCheck2,
  GitBranch,
  Globe,
  ImageIcon,
  KeyRound,
  Lock,
  Puzzle,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Terminal,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { baseOptions } from "~/lib/layout.shared";

export function meta() {
  return [
    { title: "TrendPublish — 写一篇有出处的稿子，一键分发 34 个平台" },
    {
      name: "description",
      content:
        "以 ReAct Agent 为核心的自托管内容生产与多渠道发布工作台：14 个稳定官方 API 渠道 + 官方 MV3 浏览器插件覆盖 20 个国内外平台，内置本地 AES-GCM 多账号加密隔离。",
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
    digest: "sha256:9f4c…81e2 · 原句定位命中",
  },
  {
    id: "ev_02",
    label: "2",
    source: "vite.dev/guide/migration",
    quote:
      "CommonJS default interop and parallel transform hook ordering may surface subtle edge cases.",
    digest: "sha256:4a1b…3c09 · 原句定位命中",
  },
  {
    id: "ev_03",
    label: "3",
    source: "rolldown.rs/roadmap",
    quote:
      "Full Bundle Mode for dev server remains opt-in experimental; 1.0 stabilizes API before output bytes.",
    digest: "sha256:e7d0…52aa · 原句定位命中",
  },
];

type InstallMode = "cli" | "docker" | "source";

const INSTALL_MODES: ReadonlyArray<{
  id: InstallMode;
  label: string;
  badge?: string;
  command: string;
  hint: string;
}> = [
  {
    id: "cli",
    label: "npm CLI",
    badge: "推荐",
    command:
      "npm install -g @becomeopc/trendpublish && trendpublish init && trendpublish daemon start && trendpublish open",
    hint: "Node.js 20.11+ 开箱即用，自动初始化 ~/.trendpublish、常驻后台并打开工作台",
  },
  {
    id: "docker",
    label: "Docker 单容器",
    command: "mkdir -p config data && cp .env.example config/.env && docker compose up -d",
    hint: "适合服务器 / NAS，官方多架构镜像（amd64 / arm64）同步发布于 GHCR 与 Docker Hub",
  },
  {
    id: "source",
    label: "源码开发",
    command: "pnpm install && cp .env.example .env && pnpm run dev",
    hint: "Node.js 24+ 与 pnpm 10，支持本地同时调试 Server、Dashboard、Docs 与浏览器插件",
  },
];

const API_CHANNELS = [
  "微信公众号（直连 / Relay）",
  "GitHub Markdown（直推 / PR）",
  "Ghost",
  "WordPress",
  "Dev.to",
  "Hashnode",
  "Telegram 频道",
  "Discord",
  "Bluesky",
  "Mastodon",
  "语雀",
  "Notion",
  "通用 Webhook",
  "Postiz 网关",
];

const EXTENSION_CHANNELS = [
  "知乎专栏",
  "稀土掘金",
  "小红书",
  "今日头条",
  "CSDN",
  "哔哩哔哩专栏",
  "微信公众号（网页版）",
  "微博头条文章",
  "抖音图文",
  "百家号",
  "搜狐号",
  "简书",
  "博客园",
  "思否 SegmentFault",
  "开源中国",
  "豆瓣日记",
  "雪球专栏",
  "微信视频号图文",
  "Medium",
  "Substack",
];

const EXTENSION_STEPS = [
  {
    step: "01",
    title: "下载并加载 Chrome / Edge 扩展",
    detail:
      "在 GitHub Releases 下载 trendpublish-extension-*-chrome.zip 解压到本地固定目录，打开 chrome://extensions/ 开启「开发者模式」并选择「加载已解压的扩展程序」。",
  },
  {
    step: "02",
    title: "在 Dashboard 新建配对节点",
    detail:
      "进入工作台「设置 → 连接 → 发布扩展与网关」，新建「官方浏览器扩展」连接并设置高强度配对令牌（Pairing Token）。",
  },
  {
    step: "03",
    title: "侧边栏配对并加密入库多账号",
    detail:
      "点击浏览器工具栏图标打开侧边栏，填入服务地址与配对令牌；在「平台」页点击「导入当前」或「+ 添加账号」引导扫码，Cookie 仅以 AES-GCM 加密存在本机。",
  },
  {
    step: "04",
    title: "发布账号一键下拉绑定槽位",
    detail:
      "在「发布 → 发布账号」新增知乎、小红书、掘金等平台账号时，下拉即可绑定对应隔离槽位；发布前强制校验实时 platformUserId，彻底防止串号。",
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
    styleName: "preset:weixin-editorial",
    templateLabel: "动态 HTML / DSL v2",
    badge: "封面 21:9 + 内联 HTML",
  },
  {
    key: "xiaohongshu",
    tab: "小红书",
    styleName: "preset:xiaohongshu-card",
    templateLabel: "短句卡片结构",
    badge: "3 张信息卡 · 扩展草稿同步",
  },
  {
    key: "zhihu",
    tab: "知乎",
    styleName: "preset:zhihu-analysis",
    templateLabel: "结论前置结构",
    badge: "论点 → 证据 · Web API 直写",
  },
  {
    key: "social",
    tab: "Bluesky / 社媒",
    styleName: "preset:social-brief",
    templateLabel: "高密度短帖 / Thread",
    badge: "< 220 字 · 官方 API 直发",
  },
];

const CHECKPOINTS = [
  {
    step: "01",
    name: "自主查证",
    detail: "先搜后抓，摘要裁剪防上下文爆窗，原句定位核验每条 evidence://",
    icon: Radio,
  },
  {
    step: "02",
    name: "编译冻结",
    detail: "过 ArticleCompiler 确定性校验，锁进不可变的 ContentPackage v5",
    icon: FileCheck2,
  },
  {
    step: "03",
    name: "按号改写",
    detail: "套目标账号的 WritingStyle，换语气不改事实，再跑一遍引用校验",
    icon: Sparkles,
  },
  {
    step: "04",
    name: "生图与排版",
    detail: "动态 HTML 或 DSL v2 渲染，异步生图拆 submit / poll 断点续跑",
    icon: ImageIcon,
  },
  {
    step: "05",
    name: "防重投递",
    detail: "14 官方 API 直发 + 20 扩展渠道带防串号校验投递，断网转人工核销不重发",
    icon: ShieldCheck,
  },
];

const DESIGN_STANCES = [
  {
    tag: "安全边界",
    title: "为什么不把「发草稿」做成 Agent Tool？",
    body: "大模型遇到网络抖动最喜欢顺手重试一次——放到外部发布接口上，就是草稿箱里凭空多出两篇重复文章。TrendPublish 把所有真实写操作隔离在 PublicationRunner 里，外部副作用标记为 Unsafe；一旦断连导致状态不明，直接进入 needs_attention，等人工核对完再放行。",
    href: "/docs/architecture",
    linkLabel: "看发布安全边界",
  },
  {
    tag: "本地零上传",
    title: "为什么浏览器扩展的 Cookie 绝不上传服务端？",
    body: "很多云端多平台工具要求上传平台 Cookie 到服务器托管，既容易触发异地风控又存在凭证泄露风险。TrendPublish 扩展把多账号快照以 WebCrypto AES-GCM-256 加密锁死在本机 chrome.storage.local，按平台串行切号并在发前强制核验实时 platformUserId，发完立刻还原主浏览器会话。",
    href: "/docs/browser-extension",
    linkLabel: "看多账号隔离原理",
  },
  {
    tag: "崩溃可恢复",
    title: "为什么把异步生图拆成 submit 和 poll？",
    body: "通义万相这类异步生图接口动辄跑 30 到 90 秒。如果把提交和轮询揉死在同一个函数里，服务中途重启就会重复下单、扣两份钱。把 submit 记成检查点后，重启会直接拿着已落盘的 taskId 继续 poll，同时保持 Connector 只有「一调用」语义。",
    href: "/docs/connectors",
    linkLabel: "看 Connector 契约",
  },
];

export default function Home() {
  const [installMode, setInstallMode] = useState<InstallMode>("cli");
  const [selectedEvidence, setSelectedEvidence] = useState<string>("ev_01");
  const [activeChannel, setActiveChannel] = useState<ChannelKey>("weixin");
  const [copied, setCopied] = useState(false);

  const currentInstall = INSTALL_MODES.find((item) => item.id === installMode) ?? INSTALL_MODES[0]!;
  const activeEv =
    EVIDENCE_SAMPLES.find((item) => item.id === selectedEvidence) ?? EVIDENCE_SAMPLES[0]!;
  const currentChannel = CHANNELS.find((item) => item.key === activeChannel) ?? CHANNELS[0]!;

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
        {/* Editorial hero with subtle dot paper */}
        <section className="tp-paper-grid relative border-b border-fd-border">
          <div className="mx-auto max-w-6xl px-5 pb-16 pt-12 sm:px-8 sm:pt-20">
            <div className="max-w-3xl space-y-6">
              <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-fd-border bg-fd-background/90 px-3 py-1 text-xs text-fd-muted-foreground shadow-2xs backdrop-blur-xs">
                <span className="size-1.5 rounded-full bg-fd-primary" />
                <span className="font-mono font-medium text-fd-foreground">v4.0</span>
                <span>34 个发布渠道 · 官方 MV3 浏览器插件 · 本地加密多账号隔离</span>
              </div>

              <h1 className="text-3xl font-bold leading-[1.15] tracking-tight text-fd-foreground sm:text-5xl">
                写一篇有出处的稿子，
                <br />
                <span className="text-fd-primary">按每个平台的脾气安全发出去。</span>
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-fd-muted-foreground sm:text-lg">
                大多数自动化内容工具卡在两件事上：要么胡编来源、满篇「总而言之」的 AI
                腔，要么换个平台就得把研究和排版重做一遍。TrendPublish
                先把查证过的母稿编译冻结，再通过 14 个官方 API 与 20 个官方浏览器插件渠道独立发出——
                <span className="text-fd-foreground">不丢出处，不串号，不发重，重启能接着跑。</span>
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
                  安装与接入浏览器插件
                </Link>
                <Link
                  to="/docs/architecture"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  看架构与设计取舍
                </Link>
              </div>

              {/* Multi-mode copyable quickstart switcher */}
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

            {/* Interactive Workbench: One Frozen Package -> Multiple Channel Voices */}
            <div className="mt-12 rounded-2xl border border-fd-border bg-fd-background shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fd-border bg-fd-card/60 px-4 py-3 sm:px-6">
                <div className="flex items-center gap-2 text-xs font-medium text-fd-foreground">
                  <GitBranch className="size-4 text-fd-primary" />
                  <span>交互演示：一份冻结母稿，如何按账号独立适配</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-fd-muted-foreground">
                  <Lock className="size-3 text-emerald-600 dark:text-emerald-400" />
                  <span>evidence:// 引用校验由 ArticleCompiler 强制执行</span>
                </div>
              </div>

              <div className="grid divide-y divide-fd-border lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                {/* Left: Frozen ContentPackage v5 */}
                <div className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-5">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-fd-accent px-2 py-0.5 font-mono text-[11px] font-semibold text-fd-foreground">
                        ContentPackage v5 · 只读母稿
                      </span>
                      <span className="font-mono text-[11px] text-fd-muted-foreground">
                        3 条冻结证据
                      </span>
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
                      <span className="font-mono font-semibold text-fd-primary">
                        evidence://{activeEv.id}
                      </span>
                      <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                        {activeEv.digest}
                      </span>
                    </div>
                    <p className="leading-relaxed text-fd-foreground">“{activeEv.quote}”</p>
                    <p className="mt-1.5 font-mono text-[11px] text-fd-muted-foreground">
                      来源：{activeEv.source}（点正文角标可切换核对）
                    </p>
                  </div>
                </div>

                {/* Right: Live Channel Switcher + Preview */}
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

                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                      <Check className="size-3" />
                      证据 3/3 保留
                    </span>
                  </div>

                  {/* Metadata bar */}
                  <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-fd-muted-foreground">
                    <span>
                      风格：
                      <strong className="text-fd-foreground">{currentChannel.styleName}</strong>
                    </span>
                    <span>
                      版式：
                      <strong className="text-fd-foreground">{currentChannel.templateLabel}</strong>
                    </span>
                    <span className="text-fd-primary">{currentChannel.badge}</span>
                  </div>

                  {/* Live Rendered Output Card */}
                  <div className="flex-1 rounded-xl border border-fd-border bg-fd-card/50 p-4 sm:p-5">
                    {activeChannel === "weixin" ? (
                      <div className="space-y-3.5">
                        {/* Stylized WeChat Cover */}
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
                          <span className="absolute bottom-2 right-2.5 rounded bg-black/50 px-1.5 py-0.5 font-mono text-[10px] text-white/80">
                            MiniMax image-01 · 21:9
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
                          Vite 8 升级避坑：别只看速度翻倍，这 3 个语义变化先核对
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
                        <p className="font-mono text-[11px] text-fd-primary">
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
                          准备升级的团队先看两处：老 CJS 依赖的 default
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

        {/* 34 Channels & Official Browser Extension Section */}
        <section className="border-b border-fd-border bg-fd-card/30">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2">
                <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
                  34 Channels · Hybrid Publishing
                </p>
                <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                  14 个稳定官方 API + 20 个官方浏览器插件渠道
                </h2>
                <p className="text-sm leading-relaxed text-fd-muted-foreground">
                  有开放 API 的平台走服务端直发（24/7 定时无人值守）；无官方 API
                  的国内与海外平台，通过官方 Chrome / Edge MV3 发布伴侣复用本机登录态，并内置本地
                  AES-GCM 多账号加密隔离保险库。
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Link
                  to="/docs/browser-extension"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-fd-primary px-4 py-2 text-xs font-semibold text-fd-primary-foreground transition hover:opacity-90"
                >
                  <Puzzle className="size-3.5" />
                  查看浏览器插件安装与接入指南
                </Link>
                <a
                  href="https://github.com/liyown/ai-trend-publish/releases/latest"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-xs font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <Download className="size-3.5" />
                  下载扩展包 (.zip)
                </a>
              </div>
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              {/* 14 Official API Channels */}
              <div className="flex flex-col justify-between rounded-2xl border border-fd-border bg-fd-background p-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Globe className="size-4 text-fd-primary" />
                      <h3 className="text-base font-bold text-fd-foreground">
                        14 个官方 API 渠道（服务端直发）
                      </h3>
                    </div>
                    <span className="rounded-full bg-fd-accent px-2.5 py-0.5 font-mono text-[11px] font-medium text-fd-muted-foreground">
                      24/7 无人值守
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-fd-muted-foreground">
                    全部接入统一幂等回执台账与断点恢复：封面与正文插图自动上传、长文按平台规则分段或拆
                    Thread，支持 GitHub 自动提 PR 与 Webhook HMAC-SHA256 签名。
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {API_CHANNELS.map((name) => (
                      <span
                        key={name}
                        className="rounded-md border border-fd-border bg-fd-card px-2.5 py-1 text-xs text-fd-foreground"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
                <Link
                  to="/docs/connectors"
                  className="mt-6 inline-flex items-center gap-1 text-xs font-medium text-fd-primary hover:underline"
                >
                  查看全部 58 个内置连接器与分类说明
                  <ArrowUpRight className="size-3.5" />
                </Link>
              </div>

              {/* 20 Official Browser Extension Channels */}
              <div className="flex flex-col justify-between rounded-2xl border border-fd-border bg-fd-background p-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Puzzle className="size-4 text-fd-primary" />
                      <h3 className="text-base font-bold text-fd-foreground">
                        20 个浏览器插件渠道（MV3 发布伴侣）
                      </h3>
                    </div>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      Cookie 仅本地加密
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-fd-muted-foreground">
                    基于 WXT + React 19 + MV3 DNR 构建：知乎、掘金、B 站、简书、博客园走原生 Web API
                    直写，小红书、抖音、公众号网页版、Medium 等走创作者编辑器注入，默认写入草稿箱。
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {EXTENSION_CHANNELS.map((name) => (
                      <span
                        key={name}
                        className="rounded-md border border-fd-border bg-fd-card px-2.5 py-1 text-xs text-fd-foreground"
                      >
                        {name}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-fd-border pt-4 text-xs text-fd-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <KeyRound className="size-3.5 text-fd-primary" />
                    支持单浏览器 AES-GCM 多账号保险库 + 多 Chrome Profile 矩阵隔离
                  </span>
                </div>
              </div>
            </div>

            {/* 4-Step Extension Onboarding Strip */}
            <div className="mt-6 rounded-2xl border border-fd-border bg-fd-background p-5 sm:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-fd-foreground">
                  4 步完成浏览器插件安装、配对与多账号绑定
                </h3>
                <Link
                  to="/docs/browser-extension"
                  className="inline-flex items-center gap-1 text-xs font-medium text-fd-primary hover:underline"
                >
                  查看完整图文与排错指南
                  <ArrowRight className="size-3.5" />
                </Link>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {EXTENSION_STEPS.map((item) => (
                  <div
                    key={item.step}
                    className="space-y-1.5 rounded-xl border border-fd-border bg-fd-card/50 p-3.5"
                  >
                    <span className="font-mono text-xs font-bold text-fd-primary">{item.step}</span>
                    <h4 className="text-xs font-semibold text-fd-foreground">{item.title}</h4>
                    <p className="text-[11px] leading-relaxed text-fd-muted-foreground">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 5 Real Runtime Checkpoints */}
        <section className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-2">
              <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
                Execution Model
              </p>
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                跑一次任务，系统落盘的 5 个检查点
              </h2>
            </div>
            <p className="max-w-md text-sm text-fd-muted-foreground">
              每一步都写进 SQLite，并实时通过 SSE
              推到工作台。任何环节断电或报错，恢复时只重跑失败的那一段。
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {CHECKPOINTS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.step}
                  className="flex flex-col justify-between rounded-xl border border-fd-border bg-fd-card/40 p-4 transition hover:border-fd-primary/50"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-fd-primary">
                        {item.step}
                      </span>
                      <Icon className="size-4 text-fd-muted-foreground" />
                    </div>
                    <h3 className="text-sm font-semibold text-fd-foreground">{item.name}</h3>
                    <p className="text-xs leading-relaxed text-fd-muted-foreground">
                      {item.detail}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Honest Design Stances */}
        <section className="border-t border-fd-border bg-fd-card/35">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
            <div className="mb-10 max-w-2xl space-y-2">
              <p className="font-mono text-xs font-semibold tracking-wider text-fd-primary uppercase">
                Opinionated By Design
              </p>
              <h2 className="text-2xl font-bold tracking-tight sm:text-3xl">
                比起堆功能，我们更在意这三条底线
              </h2>
            </div>

            <div className="grid gap-5 lg:grid-cols-3">
              {DESIGN_STANCES.map((stance) => (
                <article
                  key={stance.title}
                  className="flex flex-col justify-between rounded-2xl border border-fd-border bg-fd-background p-6 shadow-2xs"
                >
                  <div className="space-y-3">
                    <span className="inline-block rounded-md bg-fd-accent px-2 py-0.5 font-mono text-[11px] font-medium text-fd-muted-foreground">
                      {stance.tag}
                    </span>
                    <h3 className="text-base font-bold leading-snug text-fd-foreground">
                      {stance.title}
                    </h3>
                    <p className="text-sm leading-relaxed text-fd-muted-foreground">
                      {stance.body}
                    </p>
                  </div>

                  <Link
                    to={stance.href}
                    className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-fd-primary transition hover:underline"
                  >
                    {stance.linkLabel}
                    <ArrowUpRight className="size-4" />
                  </Link>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* Bottom quick-jump dock */}
        <section className="border-t border-fd-border">
          <div className="mx-auto max-w-6xl px-5 py-14 sm:px-8">
            <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-fd-border bg-fd-card/60 p-6 sm:flex-row sm:items-center sm:p-8">
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-fd-foreground sm:text-xl">
                  一条命令启动工作台，5 分钟打通 34 个发布渠道
                </h2>
                <p className="text-sm text-fd-muted-foreground">
                  支持 npm CLI 本地常驻、单容器 Docker 部署与官方 Chrome / Edge
                  发布伴侣，凭证永不回显到浏览器。
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Link
                  to="/docs/getting-started"
                  className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground transition hover:opacity-90"
                >
                  快速开始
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
                  to="/docs/api/rest-api"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <RefreshCw className="size-3.5" />
                  REST API
                </Link>
              </div>
            </div>
          </div>
        </section>
      </div>
    </HomeLayout>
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
      title={`核对证据 ${sample.id}`}
    >
      [{sample.label}]
    </button>
  );
}
