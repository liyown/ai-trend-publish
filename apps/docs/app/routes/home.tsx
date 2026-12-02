import { HomeLayout } from "fumadocs-ui/layouts/home";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Copy,
  FileCheck2,
  GitBranch,
  ImageIcon,
  Lock,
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
    { title: "TrendPublish — 写一篇有出处的稿子，按每个平台的脾气发出去" },
    {
      name: "description",
      content:
        "把资料抓取、引用核验、多风格改写、异步配图与微信排版交给本地可恢复的 Agent 运行时。一次研究，多渠道独立投递。",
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
    badge: "3 张信息卡 · 去长段",
  },
  {
    key: "zhihu",
    tab: "知乎",
    styleName: "preset:zhihu-analysis",
    templateLabel: "结论前置结构",
    badge: "论点 → 证据 → 边界",
  },
  {
    key: "social",
    tab: "社媒快讯",
    styleName: "preset:social-brief",
    templateLabel: "高密度短帖",
    badge: "< 220 字 · 单刀直入",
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
    detail: "按 (packageId, destinationId) 记回执台账，断网转人工核销不重发",
    icon: ShieldCheck,
  },
];

const DESIGN_STANCES = [
  {
    tag: "安全边界",
    title: "为什么不把「发草稿」做成 Agent Tool？",
    body: "大模型遇到网络抖动最喜欢顺手重试一次——放到外部发布接口上，就是公众号草稿箱里凭空多出两篇重复文章。TrendPublish 把所有真实写操作隔离在 PublicationRunner 里，外部副作用标记为 Unsafe；一旦断连导致状态不明，直接进入 needs_attention，等人工核对完再放行。",
    href: "/docs/architecture",
    linkLabel: "看发布安全边界",
  },
  {
    tag: "内容复用",
    title: "为什么拆出「身份 × 风格 × 模板」三层？",
    body: "换一套公众号排版，不该重新跑一遍全网检索；同一个选题多发一个小红书账号，也不该让内容身份跑偏。把「你是谁」「怎么说话」「长什么样」拆开之后，母稿只写一次，风格与版式都能按账号独立替换、回滚和预览。",
    href: "/docs/configuration",
    linkLabel: "看三层配置方式",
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
  const [selectedEvidence, setSelectedEvidence] = useState<string>("ev_01");
  const [activeChannel, setActiveChannel] = useState<ChannelKey>("weixin");
  const [copied, setCopied] = useState(false);

  const activeEv =
    EVIDENCE_SAMPLES.find((item) => item.id === selectedEvidence) ?? EVIDENCE_SAMPLES[0]!;
  const currentChannel = CHANNELS.find((item) => item.key === activeChannel) ?? CHANNELS[0]!;

  function handleCopy() {
    const command = "pnpm install && cp .env.example .env && pnpm run dev";
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(command);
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
                <span>本地优先 · SQLite 检查点 · 原生 Tool Calling</span>
              </div>

              <h1 className="text-3xl font-bold leading-[1.15] tracking-tight text-fd-foreground sm:text-5xl">
                写一篇有出处的稿子，
                <br />
                <span className="text-fd-primary">按每个平台的脾气发出去。</span>
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-fd-muted-foreground sm:text-lg">
                大多数自动化内容工具卡在两件事上：要么胡编来源、满篇「总而言之」的 AI
                腔，要么换个平台就得把研究和排版重做一遍。 TrendPublish
                先把查证过的母稿编译冻结，再按各个账号的写作风格与排版模板独立发出——
                <span className="text-fd-foreground">不丢出处，不发重，重启能接着跑。</span>
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  to="/docs/getting-started"
                  className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-5 py-2.5 text-sm font-semibold text-fd-primary-foreground shadow-xs transition hover:opacity-90"
                >
                  10 分钟跑起来
                  <ArrowRight className="size-4" />
                </Link>
                <Link
                  to="/docs/architecture"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-5 py-2.5 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  看架构与设计取舍
                </Link>
              </div>

              {/* Copyable one-liner */}
              <div className="pt-2">
                <div className="inline-flex max-w-full items-center gap-3 rounded-lg border border-fd-border bg-fd-background/95 px-3.5 py-2 font-mono text-xs text-fd-muted-foreground shadow-2xs">
                  <Terminal className="size-3.5 shrink-0 text-fd-primary" />
                  <code className="truncate text-fd-foreground">
                    pnpm install && cp .env.example .env && pnpm run dev
                  </code>
                  <button
                    type="button"
                    onClick={handleCopy}
                    aria-label="复制启动命令"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-fd-border bg-fd-card px-2 py-1 text-[11px] font-sans text-fd-foreground transition hover:bg-fd-accent"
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
                  准备好接入你自己的模型和公众号了吗？
                </h2>
                <p className="text-sm text-fd-muted-foreground">
                  单容器即可运行；支持直连微信住宅代理或独立固定 IP Relay，凭证永不回显到浏览器。
                </p>
              </div>
              <div className="flex flex-wrap gap-2.5">
                <Link
                  to="/docs/getting-started"
                  className="inline-flex items-center gap-2 rounded-lg bg-fd-primary px-4 py-2 text-sm font-semibold text-fd-primary-foreground transition hover:opacity-90"
                >
                  开始部署
                  <ArrowRight className="size-4" />
                </Link>
                <Link
                  to="/docs/api/rest-api"
                  className="inline-flex items-center gap-2 rounded-lg border border-fd-border bg-fd-background px-4 py-2 text-sm font-medium text-fd-foreground transition hover:bg-fd-accent"
                >
                  <RefreshCw className="size-3.5" />
                  REST API 与 SSE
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
