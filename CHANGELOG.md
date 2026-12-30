# 更新日志

## [4.2.0](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.1.2...ai-trend-publish-v4.2.0) (2026-12-30)


### Features

* implement upgrade roadmap and operational hardening ([#110](https://github.com/liyown/ai-trend-publish/issues/110)) ([a4a90dd](https://github.com/liyown/ai-trend-publish/commit/a4a90dd5c67bc8cd1cf450232fe6c80ec7fcd4f7))

## [4.1.2](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.1.1...ai-trend-publish-v4.1.2) (2026-12-30)


### Bug Fixes

* harden run cancellation, agent recovery and publishing reliability ([#107](https://github.com/liyown/ai-trend-publish/issues/107)) ([e91566b](https://github.com/liyown/ai-trend-publish/commit/e91566b46df7f833a7553d7dee0f8dfb0737d83e))

## [4.1.1](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.1.0...ai-trend-publish-v4.1.1) (2026-12-30)


### Bug Fixes

* checkpoint agent turns and harden quote lookup and fetch fallback ([#105](https://github.com/liyown/ai-trend-publish/issues/105)) ([b7e5fc0](https://github.com/liyown/ai-trend-publish/commit/b7e5fc02f7249ab4ba2be26197af049381b217cc))

## [4.1.0](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.0.0...ai-trend-publish-v4.1.0) (2026-12-30)


### Features

* run diagnostics, outbound proxy, topic fidelity and full audit fixes ([#103](https://github.com/liyown/ai-trend-publish/issues/103)) ([ff55c07](https://github.com/liyown/ai-trend-publish/commit/ff55c07a943ff8bad4d3a8b912392ed13bbcda1b))

## [4.0.0](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.0.0-beta.6...ai-trend-publish-v4.0.0) (2026-12-25)


### Bug Fixes

* **v4:** resolve RiseSheet overlay stacking, pre-release P0/P1 bugs, and graduate v4.0.0 GA ([#99](https://github.com/liyown/ai-trend-publish/issues/99)) ([d527fb2](https://github.com/liyown/ai-trend-publish/commit/d527fb24e793d60a07d5ad395e2521c8d6bb6b72))

## [4.0.0-beta.6](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.0.0-beta.5...ai-trend-publish-v4.0.0-beta.6) (2026-12-13)


### Features

* **publishing:** add WeChat default cover fallback, channel support tiers, and 4-step onboarding ([#97](https://github.com/liyown/ai-trend-publish/issues/97)) ([40d4f8a](https://github.com/liyown/ai-trend-publish/commit/40d4f8ae9452c55609dc8482d0f8929a64ef9f73))


### Bug Fixes

* **connectors:** retry truncated reasoning-only responses in connection probe ([#87](https://github.com/liyown/ai-trend-publish/issues/87)) ([a622190](https://github.com/liyown/ai-trend-publish/commit/a6221900f1d80f315117f3047df1247d5f02df6b))
* **relay:** reset yearly subscription fair-use quota monthly (1,000 issues/month) ([#92](https://github.com/liyown/ai-trend-publish/issues/92)) ([7c3d80a](https://github.com/liyown/ai-trend-publish/commit/7c3d80a6119db8b118840421c5ae5f6d0ab3bb3d))

## [4.0.0-beta.5](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.0.0-beta.4...ai-trend-publish-v4.0.0-beta.5) (2026-12-13)


### Bug Fixes

* **ci:** ignore release-please generated CHANGELOG.md in oxfmt ([#89](https://github.com/liyown/ai-trend-publish/issues/89)) ([c5580db](https://github.com/liyown/ai-trend-publish/commit/c5580db7a18d9a89d0a58b503e4d03a068022ef5))

## [4.0.0-beta.4](https://github.com/liyown/ai-trend-publish/compare/v4.0.0-beta.3...ai-trend-publish-v4.0.0-beta.4) (2026-12-13)

> 注：本版本为首个由 `release-please` 托管生成的预发布版本；已清理首次引导时误带入的历史提交记录，仅保留 `v4.0.0-beta.3` 至 `4.0.0-beta.4` 期间的实际变更。

### Features

* **twitter:** 默认接入 Prism Data API（`twitterapi.io`）并保留官方 X API 回退与显式 Provider 选择器 ([#84](https://github.com/liyown/ai-trend-publish/pull/84)) ([fd85176](https://github.com/liyown/ai-trend-publish/commit/fd8517604d634456a8f75b91fc22df502c5ef0ff), [e3e2fad](https://github.com/liyown/ai-trend-publish/commit/e3e2fadc1954b6a4aa2356772f617ccebb62574d))

### Bug Fixes

* **extension:** 修复微信公众号网页版编辑器跳转恢复与草稿核验，并加固 Token 处理、DOM 校验与多账号 Vault 隔离 ([#85](https://github.com/liyown/ai-trend-publish/pull/85)) ([71ca937](https://github.com/liyown/ai-trend-publish/commit/71ca937d5dcf4cb59788ea5e25db96401bcbe055), [4974636](https://github.com/liyown/ai-trend-publish/commit/4974636eb39287aedc79aca59a77f2ec7eb3e9b4))

### CI & Docs

* **ci(release):** 引入 `release-please` 自动发版流水线、Docker 标签门禁与 `RELEASING.md`，并通过 GitHub OIDC 直发制品至 BecomeOPC Releases ([#88](https://github.com/liyown/ai-trend-publish/pull/88)) ([fc94b56](https://github.com/liyown/ai-trend-publish/commit/fc94b563a3520591c15cb380eb6e62b5c9f089da), [6187f1d](https://github.com/liyown/ai-trend-publish/commit/6187f1d5a846233a6b2497a98b0f218c3c979871))
* **docs(extension):** 精简 Chrome Web Store / Edge Add-ons 商店上架文案中的平台堆砌描述 ([e47af21](https://github.com/liyown/ai-trend-publish/commit/e47af217db6b24b29926a27873c56c2cdb21f456))

## [4.0.0-beta.3] - 2026-12-06

> 发布在 npm 的 `next` 标签下，配套浏览器扩展 `1.2.0`。

### 发布管线与渠道图片自适应

- **统一的渠道图片交付引擎**：新增渠道无关的 `ImageDeliverySpec` 与 `prepareImageForDelivery` 引擎，按各渠道对封面图与正文图的实际格式、尺寸与体积限制，自动执行缩放、透明底白底展平、质量二分压缩与回退处理，解决超大图片导致微信公众号草稿创建失败（如 45001 / 素材超限）等问题，且无需任何微信专属 `.env` 配置项。
- **领域层发布产物复用**：以 `PreparedPublication.preparationKey` 与 `ChannelAdapter.prepareFingerprint` 替代执行器级任务复用，在相同内容包与渲染指纹下幂等复用已上传素材与准备结果，避免重复上传图片与重复处理。

## [4.0.0-beta.2] - 2026-12-05

> 发布在 npm 的 `next` 标签下，配套浏览器扩展 `1.2.0`。

### 浏览器扩展 1.2.0（中英双语）

- **完整中英双语界面与清单**：新增 `src/public/_locales/{en,zh_CN}/messages.json` 与 `default_locale: "en"`，Manifest 名称、简短描述与工具栏标题随浏览器语言自动切换；新增 `src/i18n/` 文案目录，覆盖侧边栏、设置页、弹窗、选项页、后台通知、剪藏提示及全部 20 个平台驱动的元数据与进度提示。
- **可执行的双语一致性测试**：新增 `src/i18n/i18n.test.ts`，验证中英文键集合一致、英文文案零中文残留、占位符匹配、Chrome Web Store 132 字符描述上限及 20 个平台驱动动态本地化。

## [4.0.0-beta.1] - 2026-12-05

> 发布在 npm 的 `next` 标签下。`latest` 仍指向 `4.0.0-alpha.4`，它没有下面的配对接口，新版浏览器扩展无法与它一键配对。安装：`curl -fsSL https://becomeopc.com/trendpublish/install.sh | sh`，或 `npm i -g @becomeopc/trendpublish@next`。

### 降低安装、配对与首次配置的门槛

- **一次性配对码，不再手填令牌**：新增 `POST /api/connections/browser-extension/pair-ticket`（Dashboard 鉴权，签发 60 秒单次有效的配对码）与 `POST /api/executors/pair/exchange`（扩展用配对码换取配对令牌，重放返回 401）。本机 Dashboard 由内容脚本 `dashboard-bridge` 一键完成；远程服务器粘贴 60 秒配对码即可。
- **配对后自动建号**：新增 `POST /api/executors/auto-bind`，按导入的账号槽位幂等创建发布账号，默认仅存草稿，并写入账号槽位、平台用户 ID 与用户名三个防串号字段。
- **真实 Tool Calling 探针**：`openai-compatible` 的「测试连接」由 `GET /models` 改为带最小工具定义的 `chat/completions` 请求，模型名错误或模型不支持工具调用时明确失败。
- **3 步首次引导**：`/workspace` 上以 RiseSheet 展示：选模型预设并粘贴 Key、选免 Key 的 Starter Pack、配对浏览器扩展。内置 DeepSeek、Gemini、通义千问、智谱、OpenRouter、OpenAI 与自定义中转 / Ollama 七个预设，预填 Base URL 与推荐模型。在「Base URL」里粘贴完整接口地址（如 `.../v1/chat/completions`）也能正常使用，服务端会去掉末尾的接口段。引导不再覆盖 `/dashboard/publishing`、`/dashboard/connections` 等深链页面。
- **官网安装入口**：becomeopc.com 提供 `install.sh` / `install.ps1`（便携 Node、国内镜像、`better-sqlite3` 预编译包、开机自启、`--uninstall`）、扩展 ZIP 直链与中英文使用文档。

### 浏览器扩展 1.1.0

- 修复构建产物缺少图标导致无法加载的问题（补 `publicDir`）。
- 剪藏与反向采集在用户手势内按需申请站点权限，权限模式不再带端口号；新增 `activeTab`，并去掉被通配符覆盖的重复主机权限。
- 网页剪藏改为块级 DOM 遍历，压缩过的 HTML 不再把段落粘成一段，源码缩进不再混入正文。
- 平台登录检测先按本地 Cookie 预筛，再限并发校验，未登录的平台不发网络请求。
- 设置页的勾选框换成品牌色开关；默认服务端口改为 `53683`；选项页显示配对失败的错误横幅。
- 新增 `apps/extension/store/`：Chrome Web Store 与 Edge Add-ons 的上架文案、逐项权限说明与审核录屏脚本。

### Dashboard 与发布

- 全站布尔选项统一为品牌色开关；RiseSheet 改为内容区整体后退，与内容区同宽。
- `release.yml` 额外上传不带版本号的 `trendpublish-extension-chrome.zip`，供官网直链下载；官网读取公开的 `releases.atom`（含预发布）定位最新版，不消耗 GitHub API 额度。
- CLI 版本 `4.0.0-alpha.4` → `4.0.0-beta.1`。
- 配对响应里的 `serverVersion` 改为实际包版本（构建时写入），不再是固定的 `4.0.0`。

### 此前未记录的变更（`4.0.0-alpha.3` 至 `4.0.0-alpha.4`）

- **数据源 v2**：新增 SQLite 数据源与信号存储、`ResearchRouter`、`SourceGatherer`、热点触发与失败告警、Sources REST / Webhook API，Dashboard 的 Sources 界面支持标签绑定与去重历史，扩展支持一键剪藏到 Webhook 数据源。
- **CLI**：`service install/uninstall` 改为用户级注册（macOS LaunchAgent、Linux systemd 用户单元，无需 root），并发 `init` 原子写配置，自动恢复失效的 pm2 守护进程，`open` 在服务未运行时自动后台启动。

### 已知限制

- 官网安装脚本尚未在真实 Windows 机器上执行验证。

## [4.0.0-alpha.2] - 2026-12-04

### 34 个全渠道发布矩阵与连接器分类

- **连接器显式分类与 Dashboard Tab**：为全部 58 个内置连接器引入显式 `ConnectorCategory`（`model` / `source` / `notification` / `delivery` / `channel`），Dashboard **设置 → 连接** 升级为分类 Tab + 搜索分组选择器，并与 **发布 → 发布账号** 解耦。
- **14 个稳定官方 API 发布渠道**：在微信公众号（直连 / Relay）基础上新增 13 个服务端直发渠道——`github-markdown`（直推或自动提 PR）、`ghost`（Admin API JWT + Newsletter）、`wordpress`、`telegram-channel`、`discord`、`yuque`、`notion`、`webhook`（`X-Idempotency-Key` + HMAC-SHA256 签名）、`postiz`（含共享 `postiz-gateway`）、`bluesky`（AT Protocol）、`mastodon`、`devto`、`hashnode`。
- **模型与通知增强**：新增 `gemini` 原生连接器（支持 Google AI Studio API Key、SSE 流式、Tool Calling 与 Embeddings），`dingtalk` 新增自定义机器人加签（HMAC-SHA256 `timestamp + sign`）支持。

### 官方浏览器发布伴侣与本地加密多账号隔离（`apps/extension`）

- **生产级 WXT + React 19 + Tailwind v4 MV3 扩展**：新增独立应用 `apps/extension`，配套 SQLite `publish_executors` / `publish_deliveries` 投递队列表（Drizzle 迁移 `0002` / `0003`）与 `/api/executors/*` 配对令牌协议。
- **20 个主流平台驱动**：
  - Web API 直写（MV3 DNR 同源 Header）：知乎专栏、稀土掘金、哔哩哔哩专栏、简书、博客园；
  - 创作者 / Markdown 编辑器注入：小红书、今日头条、CSDN、微信公众号网页版、微博头条文章、抖音图文、百家号、搜狐号、思否 SegmentFault、开源中国 OSChina、豆瓣日记、雪球专栏、微信视频号图文、Medium、Substack。
- **双层多账号隔离与引导式扫码登录**：
  - 本地 WebCrypto AES-GCM-256 加密 Session Vault（Cookie 永不上传服务端）；
  - 按平台串行互斥锁事务切换（备份主会话 → 恢复目标槽位 → 强制 `platformUserId` 防串号校验 → 同步 → 自动续期 Cookie → 还原主会话）；
  - 支持一键导入当前浏览器账号、引导式添加新账号、过期重登，以及 Dashboard 发布账号向导一键下拉绑定隔离账号槽位；同时支持多 Chrome Profile 物理隔离高风控矩阵账号。

## [4.0.0-alpha.1] - 2026-12-02

> **Breaking Pre-release（v4 首个架构重写基线）**：本节原写作 `4.0.0`，实际对应 `v4.0.0-alpha.1`；已更名以避免与正式版 `4.0.0` 发布节冲突。v4 是一次面向自托管 Node + Docker 环境的完整架构现代化升级，移除 Cloudflare / Wrangler / D1 / R2 与 Vite+ (`vp`) 工具链，不提供旧版表结构与旧 API 兼容层。

### 架构与工程现代化

- **标准 pnpm + Vite 工具链**：移除 `vite-plus` (`vp`) 与 Cloudflare 栈，统一使用 `pnpm`、`vite 8`、`vitest 5`、`oxlint`、`oxfmt`、`tsx`、`TypeScript strict: true`。
- **模块化单体收口**：将分散的 8 个内部包收口至 `apps/server/src`（使用 Node `#imports` 子路径别名），保留 `packages/contracts` 单一契约包。
- **Drizzle ORM + better-sqlite3**：以 29 张规范化关系表与 `apps/server/drizzle` 迁移取代原 `node:sqlite` + JSON blob 存储。
- **Zod 单源契约 + Hono RPC**：请求/响应 Schema 全部收口至 `packages/contracts`，Dashboard 迁移至强类型 `hc<AppType>()` 客户端，清理非标准命名并统一使用 `hono/streaming` `streamSSE`。
- **CI / Docker 更新**：重写 `Dockerfile`、`.github/workflows/{ci,release,docs-pages}.yml` 与 `docker-compose.relay.yml`。

### 文章生产与多渠道发布升级

- **主流程 ReAct 加固与清理**：
  - 修复 `fetch_source` 缺少 `observe` 导致崩溃恢复丢失素材的问题；
  - `fetch_source` / `read_workspace_materials` 上下文自动摘要裁剪，长正文按需通过 `read_material_content` 分段读取；
  - `locate_material_quotes` 升级为精确子串 + 词元 + bigram 混合定位，改善跨语种引用召回；
  - 移除 `enhancementToolIds` 二次外部润色调用，内置自然写作与去 AI 味铁律；
  - 彻底移除旧固定流水线（`researcher / writer / transformer`）与主流程空转的 `assetRequests / resolveAssets`，`ContentPlanTemplate` 统一更名为 `ContentStrategy`。
- **`WritingStyle`（写作风格）与受控平台改写**：
  - 新增 `WritingStyle` 实体（含 5 套开箱内置预设 + 自定义 CRUD `/api/writing-styles` + Dashboard `/publishing/styles` 页面）；
  - `PublicationRunner` 在 `adapter.prepare` 之前接入带检查点的 `adapt` 受控改写步骤，强制使用 `ArticleCompiler` 对原冻结证据重校验；
  - 排版模板支持省略 `templateVersionId` 自动追踪 `activeVersionId`，并统一发布账号与内容方案目的地的呈现配置。
- **异步生图 `submit / poll` 拆解与多目的地并发**：
  - `ImageClient` 拆出一次性 `submit` / `poll` 能力，移除 `DashScopeImageClient` 内的阻塞轮询循环，改由 `generateImageWithPolling` 带检查点编排，崩溃恢复不重复扣费；
  - `PublicationRunner` 多目的地发布改为有界并发执行（默认并发度 3），保持结果顺序确定性与错误隔离。

### 核心业务可靠性加固

- 新增时区感知 `AutomationScheduler`（基于 `croner`，确定性 Job ID 保证幂等）。
- 新增 `TaskStore.resolve`、`(packageId, destinationId)` 回执台账与 `POST /api/runs/:runId/destinations/:destinationId/reconcile` 人工核销端点。
- 微信发布：歧义错误归 `Unknown`、token 单飞与 42001/40014 自动刷新重取、移除伪造草稿短链并标明 `draft` 阶段、动态 HTML 增加正文段落覆盖率门禁。
- 连接器：新增 SSRF URL 策略、凭据 query/body 覆盖保护、缓冲请求 120s 默认超时。
- ChatBot：上下文 checkpoint 累积、Turn 归属 CAS 结算、原子预览追加与独立预览回执 HMAC 密钥。

## [2.0.7] - 2026-06-04

### Cloudflare 发布稳定性

- 修复 Cloudflare 真实发布在封面生成失败后仍可能因子请求数耗尽而失败的问题。
- 封面生成失败或超时时改为直接使用内置默认封面 `mediaId` 兜底，不再通过
  relay/微信上传接口二次获取默认封面，避免在 Worker 子请求数接近上限时
  继续发起网络请求。
- 封面服务测试覆盖生成失败和生成 hang 住时都不再调用默认封面上传接口。

## [2.0.6] - 2026-06-04

### 发布稳定性

- 修复真实发布时可能卡在封面生成的问题：封面图片生成、封面上传和默认封面上传都增加
  明确超时预算，生成异常或超时会自动回退默认封面，避免卡住整个发布流程。
- 阿里云图片生成 provider 增加提交任务、查询任务、同步多模态请求和异步任务总等待
  超时，DashScope 长时间无响应时会尽快失败并交给上层兜底。
- 补充封面生成 hang 住时的回退单测，确保后续不会再次阻塞真实发布。
- 修正抓取服务单测中的固定日期和缺失 source 类型字段，避免测试随时间漂移误报。

## [2.0.5] - 2026-06-02

### 内容身份质量闭环

- 新增多身份矩阵能力，每个内容身份可以维护独立的定位、目标读者、语气风格、
  标题偏好、默认文章方案和来源分组。
- 新增身份级运行时解析，矩阵内容包
  会按内容身份读取专属画像、来源分组和默认参数，
  同一批素材可生成不同主线和不同文章形态。
- 新增账号学习快照
  artifact，记录本次生成前读取到的身份画像、历史文章、人工反馈、
  主题取舍和来源信号，便于解释系统为什么这样选题和写作。
- 新增身份洞察 API 和 Dashboard
  内容身份页，展示身份画像完整度、最近运行、质量趋势、 反馈统计、微信 relay
  检查状态和下一步建议。

### 选题、审稿与人工反馈

- 新增选题工作台，按主题聚类、评分、编辑决策和身份适配组织内容，支持将主题标记为
  `lead`、`adopt` 或 `skip`。
- 新增 run 级人工反馈，支持对每次生成结果标记 `good`、`ok`、`bad` 并记录原因。
- 主题反馈和 run
  反馈会按内容身份入账，下一次选题时用于提升相似主线、适度采用相似主题、
  或硬降级曾被跳过的重复主题。
- 质量复盘链路增强，文章会经历质量审稿、可控修订、质量门禁和最终发布决策；低质量
  真实发布可由配置或显式 force publish 覆盖。
- 发布后的文章记忆会记录标题、主论点、关键词、主题、来源 URL、质量分和发布状态，
  为后续身份级学习提供数据基础。

### 稳定性与数据获取

- LLM provider 错误分类更精确，网络、超时、鉴权、限流和配额错误不再被误判为普通
  JSON 结构错误，减少无效纠偏重试。
- 内容排序在 LLM 不可用时会回退到本地可解释排序，并优先选择近期、信息密度高的
  原始文章，降低列表页被误选为主线的概率。
- 普通数据源和列表页抓取增加截断、展开和候选过滤，OpenAI News 一类索引页会优先
  展开具体文章再参与选题。
- 草稿兜底逻辑会清理内部编辑字段，避免 `章节目标`、`待核对编辑要点`
  等内部标签泄漏 到最终公众号 HTML。

### Dashboard 与运行体验

- Dashboard 增强内容身份、运行阶段、质量复盘、运行反馈、身份学习依据和产物预览。
- 运行入口支持单身份运行和多身份矩阵内容包，矩阵批次会生成身份对比 artifact。
- 运行列表和详情页展示内容身份、文章方案、质量分、发布状态、步骤产物和人工反馈入口。
- 配置页补充质量门禁 force publish
  配置项，支持后续生产运行按配置决定是否强制发布。

### Cloudflare 与存储

- Cloudflare / D1 / SQLite 存储补齐账号作用域字段、账号 ops 状态和主题反馈表。
- Cloudflare Worker、本地服务和 Dashboard API
  对齐账号、矩阵运行、反馈、账号洞察和 runtime config 管理接口。
- 新增 migration：账号级编辑记忆字段、公众号 ops JSON、主题反馈表。

### 验证

- 已通过 `deno task verify`：类型检查、Dashboard 构建、架构边界检查和 194
  个测试全部通过。
- 已通过多账号真实 dry-run：`default` 与 `engineering-lab`
  两个账号均成功，质量分分别为 91 / 92，主线主题和文章形态均已拉开差异。

## [1.0.10] - 2026-05-22

### Dashboard 工程化

- 新增独立 `dashboard/` 前端工程，使用 React、Vite、TypeScript 和 Tailwind CSS
  构建运行看板，不再使用原来的内联 HTML 作为主实现。
- Dashboard 固定挂载到 `/dashboard`，本地服务、Docker 镜像和 Cloudflare Worker
  使用同一套构建产物。
- 新增 API key 登录页，密钥仅保存在浏览器 `sessionStorage`，后续请求通过
  `Authorization: Bearer <key>` 调用后端 API。
- 首页展示运行环境、健康状态、脱敏配置摘要、最近运行和当前存储 / workflow
  状态，便于快速判断部署是否可用。
- 运行列表支持状态筛选、手动刷新和自动刷新；运行详情展示步骤时间线、状态、耗时、
  attempt、错误信息、summary 和产物列表。
- Artifact 面板支持 HTML、JSON、文本和图片预览，所有产物仍通过认证 API 读取，
  不直接公开本地目录或 R2 bucket。
- 触发任务弹窗默认执行 dry-run；真实发布必须勾选确认并发送
  `forcePublish: true`，降低误发布风险。

### API 与服务端

- 本地服务新增 `GET /api/health`，与 Cloudflare Worker 健康检查接口保持一致。
- 新增 `GET /api/config/summary`，仅返回脱敏后的运行配置摘要，不暴露 provider
  secret。
- 本地服务新增 dashboard 静态资源托管。存在 `dist/dashboard`
  时直接读取；缺少构建产物时返回提示页。
- Cloudflare Worker 新增 Workers Static Assets 支持，`/dashboard` 和
  `/dashboard/*` 直接托管前端资源，`/api/*` 继续走 Worker 后端逻辑。
- Cloudflare Worker 同步支持 `/api/config/summary`，Dashboard 在本地、Docker 和
  Cloudflare 下使用一致 API。
- 微信文章 workflow 识别 `forcePublish`，Dashboard 二次确认后可以覆盖默认
  dry-run 配置并创建微信公众号草稿。

### 部署体验

- Dockerfile 在镜像构建阶段自动构建 dashboard，GHCR
  镜像内置控制台，部署后可直接访问 `/dashboard`。
- Docker 基础镜像固定为 Deno `2.7.14`，满足 Vite 8 对 Node 兼容 API 的要求。
- Docker 默认启动命令改为 `deno task dev`，避免引用已删除的旧 `start` 任务。
- `wrangler.jsonc` 增加 Workers Static Assets 绑定，Cloudflare 部署会同时上传
  dashboard 静态资源。
- `deno task cf dry-run` 和 `deno task cf deploy` 会自动先构建 dashboard，再执行
  Wrangler 打包或部署。
- 文档站构建改为 Deno 直接驱动 VitePress，GitHub Pages workflow 不再依赖
  Node/npm 安装步骤。
- 删除 `package.json` 和 `package-lock.json`，项目命令、文档站、Dashboard 和
  Wrangler 入口统一由 Deno task / npm compatibility 执行。
- 微信 relay 继续支持源码运行、Docker 运行和 systemd 保活安装；systemd 模板和
  compose 配置统一使用新的 `deno task relay` 入口。

### 命令行体验

- 新增基于 pnpm/Node 的统一任务入口 `scripts/trendpublish.mjs`。
- 任务入口由声明式命令树维护，不再手写 if/else 分发。
- 精简 `deno task` 公共命令，只保留日常入口：`dev`、`doctor`、`verify`、`test`、
  `article`、`preview`、`relay`、`docker`、`cf`、`build`、`dashboard`、`docs`。
- 将大量重复别名收敛为参数式子命令：
  - `deno task article --dry-run`
  - `deno task docker logs`
  - `deno task docker relay`
  - `deno task docker relay logs`
  - `deno task cf dry-run`
  - `deno task cf migrate`
  - `deno task cf deploy`
  - `deno task relay install`
  - `deno task relay systemd`
  - `deno task docs build`
  - `deno task dashboard build`
- 暂时保留 `deno task weixin:relay` 作为兼容别名，避免已经安装的旧 systemd
  服务立即失效。

### 文档

- 重写 README 常用命令和部署说明，突出 Deno-only、Docker、Cloudflare、relay 和
  dashboard 的推荐入口。
- 更新 `docs/deployment.md`，补充 Docker 推荐部署和 Cloudflare dashboard
  静态资源说明。
- 补充 relay 源码部署、Docker 部署、systemd 保活安装，以及新的参数式命令。
- 更新快速开始、配置说明、帮助文档和 JSON-RPC API 文档，统一使用
  `deno task article --dry-run`、`deno task cf deploy` 等新命令。
- 文档中不再推荐 npm 命令、旧 `article:dry`、旧 `cf:*`、旧 `docker:*` 或旧
  `relay:*` 任务。

### 验证

- 已通过 `deno task verify`：格式检查、lint、后端类型检查、dashboard 类型检查、
  dashboard 生产构建和 78 个测试全部通过。
- 已通过 `deno task doctor`：当前配置 0 个失败，提醒项仅为 Cloudflare
  绑定、通知渠道、未启用向量去重。
- 已通过 `deno task docs build`：VitePress 文档站可以正常构建。
- 已通过 `deno task cf dry-run`：Wrangler 能识别 Worker、Workflow、KV、D1 和
  Workers Static Assets 绑定。沙箱环境下 Wrangler 写本地日志会出现 EPERM 提示，
  但 dry-run 打包本身成功。

## [1.0.9] - 2026-05-21

### 架构与配置

- 重构项目为以 `src/app/weixin-article` 组装、`features/weixin-article`
  承载业务、 `integrations` 适配外部服务、`core/ports` 定义端口的模块化结构。
- 使用 `trendpublish.config.ts` 作为唯一运行配置入口，移除旧环境变量配置兼容，
  配置类型提供中文 TSDoc 和更完整的字段提示。
- 收敛配置模型：`providers` 只保留凭证和 provider 默认参数，功能开关与 provider
  选择统一放入 `features.article`。
- 新增 `features.article.notifications.channels`，通知渠道由 feature 显式启用，
  `providers.notify.*` 只保存 webhook / URL。
- 新增 URL 数据源前缀和 `fetchGroups` 抓取分组，支持按分组顺序 fallback。
- 将向量去重、图片生成、发布、通知和抓取能力通过 port / registry / app
  组装层注入，减少业务层对具体实现的依赖。

### 微信文章工作流

- 聚焦微信文章发布流程，移除旧的非文章工作流和按周 workflow 机制。
- 新增多套提示词风格：`technology`、`general`、`business`、`product`、
  `developer`、`research`，统一影响排序、摘要、标题、动态模板和配图提示词。
- 新增正文 AI 智能配图能力，可通过 `features.article.bodyImages` 开关控制。
- 优化 LLM 输出清理，统一兼容 `<think>`、Markdown fence、JSON 包裹文本等响应。
- 标题生成失败时使用本地兜底标题，降低发布链路失败率。
- 封面图和正文配图失败时保持 workflow 可继续，减少外部生图服务波动影响。

### 发布与文档

- 更新 `deno task`：推荐 `doctor`、`verify`、`preview`、`article:dry`。
- 更新 README、配置文档、架构文档、模板文档和快速开始，统一说明新配置结构。
- 新增 release readiness 静态检查，防止旧配置名、旧路径和已删除 workflow
  回流到文档或示例。
- 修复 GitHub Release workflow，改为编译 `src/index.ts` 并包含新的微信模板目录。
- 调整生产部署 workflow 为手动触发，避免 release tag 自动触发旧部署流程。

## [1.0.8] - 2026-05-21

### 微信文章模板

- 新增 `dynamic` 微信文章模板，支持根据文章内容调用 AI 实时生成公众号内联 HTML。
- 新增动态模板后处理与校验，清理公众号不兼容标签和属性，并在生成失败时回退
  `minimal`。
- 简化模型配置，内容排序、摘要、标题和动态模板默认统一使用 `providers.ai` 配置。
- 新增 `deno task doctor` 配置体检命令，方便快速定位缺失配置。
- 新增 `deno task preview:weixin` 微信模板预览命令。
- 新增 `deno task run:article:dry` 微信文章 dry-run 调试模式，跳过发布并输出本地
  HTML。
- 统一清理 LLM 输出中的 `<think>` 和 Markdown
  代码围栏，覆盖排序、摘要、标题、动态模板与内容润色。
- 拆分微信文章标题、封面、渲染和 dry-run 输出逻辑，降低 workflow 主流程复杂度。
- 新增 `longform`、`product`、`minimal`、`darktech` 四套微信文章模板。
- 优化 `default`、`modern`、`tech`、`mianpro` 模板的公众号兼容性与排版层级。
- 将微信模板结构统一调整为更适合公众号编辑器的内联样式与 `section` 标签。
- 更新模板预览测试，使用稳定占位图生成本地预览，避免示例图片失效。
- 更新模板展示文档，补充所有微信文章模板截图与
  `features.article.renderer.template` 可选值。

## [1.0.2] - 2024-03-11

### 内容排名和工作流优化

- 优化内容排名系统
  - 更新内容排名提示词，调整评分权重
  - 在用户提示中添加图片URL日志记录
  - 改进ID解析机制，提升内容排名结果的一致性
- 增强微信工作流程
  - 添加内容过滤功能
  - 实现动态文章数量配置
  - 增加调试日志记录
  - 优化内容处理的错误处理机制

### 文章渲染和图片处理增强

- 改进文章模板渲染系统
  - 新增`processArticleContent`方法，支持段落间自动插入图片
  - 更新基础模板渲染器，支持数据预处理
  - 优化文章模板，移除默认文本缩进
  - 重命名`ArticleTemplateRenderer`为`WeixinArticleTemplateRenderer`
- 微信图片处理优化
  - 实现`uploadContentImage`方法，支持微信图片上传
  - 重构`WeixinImageProcessor`，改进图片处理方法

### Twitter爬虫增强

- 增加媒体内容支持
  - 添加Media和Size接口定义
  - 实现推文媒体内容提取
  - 支持引用推文的内容和媒体提取
- 性能优化
  - 将推文获取限制从10条增加到20条
  - 改进错误日志记录
  - 优化配置刷新机制

### 配置管理

- 新增文章数量配置
  - 在旧配置示例中添加文章数量配置项
  - 更新README.md文档，添加相关配置说明

### 依赖更新

- 升级axios至1.8.2版本
- 更新npm源配置，优化包管理
- 移除husky包依赖

### 类型系统优化

- 重构模板类型定义
  - 将`template.type.ts`重命名为`article.type.ts`
  - 新增`GeneratedTemplate`和`WeixinTemplate`接口
  - 更新相关文件的导入路径

### 文档更新

- 更新环境变量配置说明
- 完善README文档

## [1.0.0] - 2024-03-05

### 架构优化

- 重构LLM工厂模式，提升代码复用性和可维护性
  - 实现统一的LLM提供者接口，支持多种AI服务商
  - 优化模型切换机制，支持动态指定模型名称
  - 增强错误处理和重试机制

- 增强模型配置灵活性
  - 多模型配置支持：可在配置中为同一提供商定义多个可用模型
    - 使用竖线分隔多个模型名称，例如：`DEEPSEEK_MODEL="deepseek-chat|deepseek-reasoner"`
    - 默认使用列表中的第一个模型
  - 指定特定模型支持：可在使用LLM提供商时指定特定模型
    - 使用格式：`提供商:模型名称`，例如：`DEEPSEEK:deepseek-reasoner`
    - 适用于所有支持指定模型的配置项

- LLM工厂类技术改进
  - 重构getLLMProvider方法，支持解析`PROVIDER:model`格式的配置
  - 优化提供商缓存机制，使用`PROVIDER:model`作为缓存键
  - 添加配置字符串解析方法

- OpenAI兼容LLM类增强
  - 添加多模型支持和管理
  - 新增模型选择和查询方法：
    - `setModel(model: string)`：设置当前使用的模型
    - `getModel()`：获取当前使用的模型
    - `getAvailableModels()`：获取所有可用模型列表
  - 支持在请求时通过options指定模型

### 功能增强

- 优化AISummarizer模块
  - 重构摘要生成接口，支持自定义语言和长度
  - 增加JSON格式响应支持，提升数据处理效率
  - 完善错误处理机制，提供更详细的错误信息

- 改进ContentRanker模块
  - 优化内容排名算法，提升准确性
  - 支持自定义排名规则和权重
  - 增加批量处理能力

### 工具类优化

- 封装RetryUtil工具类
  - 实现统一的重试机制，支持自定义重试策略
  - 添加指数退避算法，优化重试间隔
  - 提供详细的重试日志，便于问题排查

### 配置管理

- 重构环境变量配置
  - 优化配置项结构，提升可维护性
  - 支持多环境配置，便于开发和部署
  - 完善配置文档，提供详细的配置说明

### 其他改进

- 优化项目目录结构，提升代码组织性
- 更新依赖包版本，修复潜在安全问题
- 完善错误处理机制，提供更友好的错误提示
- 增加单元测试覆盖率，提升代码质量

### 文档更新

- 更新环境变量配置文档
- 完善API接口文档
- 添加开发指南和最佳实践

### 依赖更新

- 升级sharp至0.33.5
- 升级mysql2至3.12.0
- 升级typeorm至0.3.20
- 升级其他依赖包到最新稳定版本
