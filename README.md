<p align="center">
  <img src="docs/assets/hero.webp" alt="TrendPublish v4 — 一次深度查证写作，一键分发到 34 个内容平台" width="100%" />
</p>

<h1 align="center">TrendPublish v4</h1>

<p align="center">
  <strong>开源自托管 AI 内容生产与 34 平台分发工作台（22 稳定 + 12 实验性）</strong><br />
  一次全网查证与原句溯源写作，自动按每个平台的风格与版式安全分发，内置本地加密多账号隔离浏览器插件。
</p>

<p align="center">
  <a href="#为什么选择-trendpublish">核心优势</a> ·
  <a href="#34-个支持渠道全景">34 个渠道</a> ·
  <a href="#5-分钟快速上手">快速开始</a> ·
  <a href="#官方浏览器插件安装与接入">浏览器插件</a> ·
  <a href="#微信公众号-ip-白名单方案">微信方案</a> ·
  <a href="https://becomeopc.com/trendpublish/zh/docs">在线产品文档</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-22%2B%20%7C%2024%2B-339933.svg" alt="Node.js" /></a>
  <a href="https://www.npmjs.com/package/@becomeopc/trendpublish"><img src="https://img.shields.io/npm/v/@becomeopc/trendpublish.svg?label=%40becomeopc%2Ftrendpublish" alt="npm" /></a>
  <a href="https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo"><img src="https://img.shields.io/badge/Chrome%20Web%20Store-MV3%20Extension-ea580c.svg" alt="Chrome Web Store" /></a>
  <a href="https://github.com/liyown/ai-trend-publish/pkgs/container/ai-trend-publish"><img src="https://img.shields.io/badge/Docker-GHCR%20%7C%20Docker%20Hub-2496ED.svg" alt="Docker" /></a>
  <a href="https://twitterapi.io/?ref=0uos0u4v&utm_source=github&utm_medium=readme_sponsor&utm_campaign=ai_trend_publish"><img src="https://img.shields.io/badge/Sponsor-twitterapi.io%20(Prism%20Data%20API)-f59e0b.svg" alt="Sponsor: twitterapi.io" /></a>
</p>

---

## 为什么选择 TrendPublish？

市面上的内容自动化工具，大多卡在两难里：**AI 写作脚本容易胡编出处且满篇套话，而云端多平台分发 SaaS 不仅按月收费、限制账号数，还要求把你的平台 Cookie 上传到第三方服务器。**

TrendPublish v4 把「**有出处的深度内容生产**」与「**34 平台多账号安全分发**」做到了一体化开源自托管：

| 对比维度               | 传统 AI 脚本 / 云端分发 SaaS                                   | TrendPublish v4                                                                                                                                                                                                                                |
| ---------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **信息源与素材采集**   | 只能硬抓普通网页，公众号/PDF/视频/榜单全抓不到，每天重复写旧闻 | **独立数据源引擎 v2 + 3 层去重**：8 类追踪源（RSS / 无 RSS 网页列表监控 / 榜单 / 音视频频道 / 自定义 API / Webhook 推流）+ 万能粘贴探测 + 行业包与 OPML 导入 + 并发预采集 + 跨源聚类/可选 Embedding 语义去重 + 无新信号静默跳过 + 异常自动告警 |
| **内容真实度**         | 拿搜索摘要硬凑，经常编造数据和假链接，满篇「总而言之」AI 腔    | 先抓取原文精读，所有引用逐句与原文核对，内置反 AI 味规范，绝不胡编出处                                                                                                                                                                         |
| **一稿多平台**         | 一篇文章生硬复制到所有平台，小红书像论文、知乎像通稿           | **母稿冻结 × 按号改写 × 独立排版**：同一母稿自动适配公众号长文、小红书卡片、知乎分析、海外短帖                                                                                                                                                 |
| **渠道覆盖**           | 只支持公众号或少数国外平台，国内主流大站无法接入               | **34 个全渠道（22 稳定 + 12 实验性）**：14 个官方 API 专用实现（24/7 定时直发）+ 8 个扩展专用驱动（稳定）+ 12 个扩展通用编辑器注入（实验性）                                                                                                   |
| **账号与 Cookie 安全** | 平台 Cookie 上传云端托管，极易异地风控或泄露                   | **Cookie 绝不离机**：插件以 AES-GCM-256 加密锁死在本机浏览器，发前强制校验实时账号 ID 防串号                                                                                                                                                   |
| **多账号矩阵**         | 只能单号操作，或按账号数高额付费                               | **双层隔离无限账号**：支持单浏览器加密多账号保险库 + 多 Chrome Profile 物理指纹隔离                                                                                                                                                            |
| **稳定性与成本**       | 中途报错只能从头重跑，配图重复扣费、草稿箱发重两篇             | 每步状态落盘，失败只重跑失败环节；绝不重复生图、绝不盲目重发草稿                                                                                                                                                                               |
| **数据与费用**         | 闭源按月订阅，历史稿件与提示词锁死在平台                       | **MIT 开源自托管**，自带任意模型 Key（OpenAI 兼容 / Google Gemini），数据全归自己                                                                                                                                                              |

---

## 34 个支持渠道全景（22 稳定 + 12 实验性）

TrendPublish 采用 **「官方 API 优先 + 官方浏览器插件补齐」** 双引擎架构，共支持 **34 个内容平台**，并按实现深度与稳定性明确分为两级：

- **22 个稳定渠道**：**14 个官方 API 专用实现** + **8 个浏览器扩展专用驱动**，具备协议级或专用页面适配与回归测试，适合日常主力发布；
- **12 个实验性渠道**：**扩展通用编辑器选择器注入**，受限于目标平台未开放 API，依赖页面 DOM 选择器且测试覆盖较薄，**平台前端改版时可能临时失效**（默认写入草稿箱供人工验收）。

### 1. 稳定 · 14 个官方 API 专用实现（服务端直发，适合 24/7 定时无人值守）

| 场景分组             | 支持平台                                                                        | 核心能力                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **博客与独立站**     | 微信公众号（直连 / Relay）、GitHub Markdown、Ghost、WordPress、Dev.to、Hashnode | 公众号内置默认封面兜底（无生图 Key 也可发稿，也支持 MiniMax / DashScope AI 生图）、GitHub 支持直推或自动提 PR、Ghost 支持 Newsletter |
| **频道与海外社交**   | Telegram 频道、Discord、Bluesky、Mastodon                                       | 媒体直传、长文自动智能分段 / Thread 连续拆条、Discord Forum 自动开帖                                                                 |
| **知识库与通用出口** | 语雀、Notion、通用 Webhook、Postiz                                              | AST 自动转原生 Notion Blocks、Webhook 带幂等键与 HMAC-SHA256 签名、Postiz 共享网关扩展 X/LinkedIn/Threads                            |

### 2. 稳定 · 8 个官方浏览器插件专用驱动（`TrendPublish Companion`，免申请 API）

| 执行方式                      | 支持平台                                       | 能力与亮点                                                           |
| ----------------------------- | ---------------------------------------------- | -------------------------------------------------------------------- |
| **专用 Web API 直写（5 个）** | 知乎专栏、稀土掘金、简书、博客园、哔哩哔哩专栏 | 自动转存配图到目标平台图床，原生接口直写草稿箱，速度极快             |
| **专用编辑器驱动（3 个）**    | 小红书、今日头条、CSDN                         | 针对平台专门维护的上传与编辑器驱动；小红书自动适配 20 字短标题与多图 |

### 3. 实验性 · 12 个扩展通用编辑器注入（平台改版时可能失效）

| 场景分组         | 支持平台                                                                | 说明                                                                    |
| ---------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| **国内内容大站** | 微信公众号网页版、微博、抖音图文、百家号、搜狐号                        | 通用选择器注入，免 AppSecret 与白名单，但平台改版可能失效；默认仅存草稿 |
| **技术与垂类**   | 思否 SegmentFault、开源中国 OSChina、豆瓣日记、雪球专栏、微信视频号图文 | 通用编辑器注入，建议先写入草稿箱人工核对                                |
| **海外平台**     | Medium、Substack                                                        | 绕过停发 API 的通用编辑器注入方案，适合辅助同步草稿                     |

> 完整 34 渠道分级对比与场景推荐见：[34 个发布渠道与分发矩阵](https://becomeopc.com/trendpublish/zh/docs/channels)。

---

## 5 分钟快速上手

### 第一步：启动 TrendPublish 工作台

#### 方式一：一行命令安装（主推，自动处理 Node 24 与国内镜像）

无需手动安装 Node.js 或配置镜像，自动安装到隔离目录 `~/.trendpublish/app`（无需 `sudo`），自动避开 `better-sqlite3` 编译坑、配置开机自启并打开工作台：

```bash
# macOS / Linux
curl -fsSL https://becomeopc.com/trendpublish/install.sh | sh
```

```powershell
# Windows PowerShell
irm https://becomeopc.com/trendpublish/install.ps1 | iex
```

#### 方式二：Homebrew（偏好补充，macOS / Linux）

如果你偏好用 Homebrew 管理本机命令行工具，可直接通过官方 Tap 安装：

```bash
brew install becomeopc/tap/trendpublish
trendpublish init && trendpublish daemon start
trendpublish open
```

#### 方式三：npm CLI（补充，已有 Node.js 24+ 环境）

仅需 **Node.js 24+**，无需克隆仓库或手写 `.env`：

```bash
npm install -g @becomeopc/trendpublish
trendpublish init && trendpublish daemon start
trendpublish open
```

Homebrew 与 npm CLI 安装后都会自动初始化 `~/.trendpublish`、在后台常驻运行并自动打开浏览器工作台（默认 `http://127.0.0.1:53683/dashboard/`）：

- 需要使用 BecomeOPC 托管微信公众号 Relay：运行 `trendpublish login`；
- 需要开机自启：运行 `trendpublish service install`（用户级，无需 sudo；macOS 写入 `launchd` LaunchAgent，Linux 写入 `systemd` 用户单元）。

#### 方式四：Docker 单容器（补充，服务器 / NAS 24/7 运行）

```bash
mkdir -p config data && cp .env.example config/.env
# 编辑 config/.env，将 TRENDPUBLISH_API_KEY 设为高强度随机密钥
docker compose up -d
```

打开 `http://localhost:8000/dashboard/` 即可进入工作台。官方多架构镜像（`linux/amd64`、`linux/arm64`）同步发布于 `ghcr.io/liyown/ai-trend-publish:latest` 与 `docker.io/liuyaowen0925/ai-trend-publish:latest`。

#### 方式五：源码开发

需要 **Node.js 24+** 与 **pnpm 10**：

```bash
pnpm install && cp .env.example .env
pnpm run doctor && pnpm run dev
```

### 第二步：在工作台完成首次查证发文

1. **设置 → 连接**：配好对话模型连接（支持 `OpenAI Compatible` 与 `Google Gemini`）；零配置网页/榜单/RSS/PDF/字幕能力已内置开箱即用，如需博查、Tavily、X / Twitter（[twitterapi.io](https://twitterapi.io/?ref=0uos0u4v&utm_source=github&utm_medium=readme_sponsor&utm_campaign=ai_trend_publish)）、Firecrawl、Whisper 或飞书/钉钉告警可在对应 Tab 按需添加；
2. **内容准备**：填写**内容身份**（定位与禁忌），在**数据源**页粘贴任意链接智能识别、导入行业预设包或 OPML（可随时一键试拉预览、查看已收信号与去重记忆），在**内容方案**中按 `#标签` 或具体源绑定；
3. **生成母稿**：在 **工作台 → 任务** 点「立即运行」、配定时 Cron 或开启「热点触发」（命中多源共振/高热信号自动成文，无新信号静默跳过不耗写稿 Token），产出带原文出处的冻结母稿；
4. **一键多渠道发布**：在 **发布 → 写作风格 / 发布账号** 配好目标平台，在 **记录 → 内容包** 勾选多个渠道一键分发并在草稿箱验收。

---

## 升级已有安装

升级前先备份数据库和本地对象存储：

```bash
trendpublish backup                      # 默认输出到 ~/.trendpublish/backups
trendpublish backup --output ~/backups   # 指定备份目录
```

Docker 部署请先备份挂载的 `data/` 目录（SQLite 数据库与 `data/objects`）。

- **npm / Homebrew CLI**：升级 `@becomeopc/trendpublish` 或执行 `brew upgrade becomeopc/tap/trendpublish`，然后运行 `trendpublish daemon restart`
- **Docker**：`docker compose pull && docker compose up -d`（生产环境建议锁定 `ghcr.io/liyown/ai-trend-publish:vX.Y.Z`）
- **源码**：`git fetch --tags && git checkout ai-trend-publish-vX.Y.Z && pnpm install --frozen-lockfile && pnpm run verify && pnpm run build`

升级后建议检查：

1. 打开 Dashboard **设置** 页的 **「运行体检」**（对应 `GET /api/health/report`），查看数据库、存储、连接、数据源与近期失败运行的可操作建议；
2. 在模型连接中按实际能力填写 **上下文窗口**、**原生 Tool Calling**、**流式模式** 和 **推荐最大轮次**；关闭原生 Tool Calling 的连接不能用于内容 Agent 生成；
3. 国内服务器走代理时，在 `.env`（npm CLI 为 `~/.trendpublish/.env`）设置 `HTTPS_PROXY` / `HTTP_PROXY`，并把局域网模型/图片地址与 `localhost` 加入 `NO_PROXY`；
4. 浏览器伴侣扩展更新后如提示权限变更，请按引导重新配对；旧版本失败的运行建议直接新建；旧版本诊断日志中可能出现过的密钥建议轮换。

---

## X / Twitter 数据源配置与赞助商福利

<p>
  <a href="https://twitterapi.io/?ref=0uos0u4v&utm_source=github&utm_medium=readme_sponsor&utm_campaign=ai_trend_publish">
    <img src="https://img.shields.io/badge/Sponsor-twitterapi.io%20(Prism%20Data%20API)-f59e0b.svg" alt="Sponsor: twitterapi.io" />
  </a>
</p>

TrendPublish 的 X / Twitter 数据源（`twitter` Connector）由赞助商 **[Prism Data API（twitterapi.io）](https://twitterapi.io/?ref=0uos0u4v&utm_source=github&utm_medium=readme_sponsor&utm_campaign=ai_trend_publish)** 提供默认支持：在连接设置中可通过「接口服务商（`settings.provider`）」下拉框选择 **`twitterapi.io`（默认，`X-API-Key` 请求头）** 或 **官方 X API（`official`，直连 `https://api.x.com/2/tweets/search/recent`）**。

- **获取 API Key（推荐链接）**：[前往 twitterapi.io 注册并领取福利 →](https://twitterapi.io/?ref=0uos0u4v&utm_source=github&utm_medium=readme_sponsor&utm_campaign=ai_trend_publish)
- 新用户免费 $0.10 启动额度 = 10,000 credits，约 660 条推文，免信用卡，机器人验证后即得。
- 通过推荐链接注册的用户，首次充值额外 +10% credits，31 天内有效。

### 主配置示例

在 Dashboard 进入 **设置 → 连接 → 信息来源增强 → 新建连接 → X / Twitter**，选择接口服务商（默认 `twitterapi.io`）并填入对应密钥保存；也可以直接通过 REST API 创建连接：

```bash
curl -X POST http://127.0.0.1:8000/api/connections \
  -H "Authorization: Bearer $TRENDPUBLISH_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "connectorId": "twitter",
    "name": "X / Twitter (twitterapi.io)",
    "enabled": true,
    "settings": {
      "provider": "twitterapi-io"
    },
    "credentials": {
      "bearerToken": "<your-twitterapi-io-api-key>"
    }
  }'
```

更多说明见 [工作台配置文档](apps/docs/content/docs/configuration.mdx)。

---

## 官方浏览器插件安装与接入

想同步知乎、稀土掘金、小红书、B 站、抖音、微信公众号网页版、Medium 等 20 个平台，**不需要开发环境**，4 步即可接好：

1. **安装扩展（推荐商店一键安装）**：直接前往 [Chrome Web Store 安装 TrendPublish Companion](https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo)（Chrome / Ego Browser / Edge 均可一键安装），安装后把图标固定到工具栏。如需离线安装或开发者侧载，可备选下载 [离线扩展包（extension.zip）](https://becomeopc.com/trendpublish/downloads/extension.zip) 解压到固定目录，打开 `chrome://extensions/`（或 Edge `edge://extensions/`、Ego Browser 扩展管理）开启右上角「开发者模式」→ 点「加载已解压的扩展程序」选中解压目录。
2. **在 Dashboard 创建配对节点**：进入 **设置 → 连接 → 发布扩展与网关** → 新建 **官方浏览器扩展（Chrome / Edge）** → 填写节点名并自定义 16 位以上 `Pairing Token`（配对令牌）。
3. **侧边栏配对与多账号加密入库**：点击浏览器工具栏的 TrendPublish 图标打开侧边栏 → 在 **设置** 页填入服务地址（一键安装 / Homebrew / npm CLI 默认 `http://127.0.0.1:53683`，Docker/源码默认 `http://127.0.0.1:8000`）与同一个配对令牌 → 测试连接并保存 → 切到 **平台** 页，点 **导入当前**（一键加密导入当前登录态）或 **+ 添加账号**（自动隔离主会话并打开官方登录页扫码，成功后自动入库并还原主会话）。
4. **一键绑定隔离账号**：回到 Dashboard **发布 → 发布账号 → 新增发布账号**，选择任意扩展平台后，在顶部的「快速绑定浏览器扩展隔离账号」下拉框中直接选中槽位即可绑定。

> **安全机制、Ego Browser 推荐与双向采集**：Cookie 仅以 WebCrypto AES-GCM-256 加密保存在你的本机 `chrome.storage.local`，绝不上传服务端；每次同步前强制校验实时 `platformUserId` 防串号并在结束后自动还原主会话。高风控平台（小红书 / 抖音 / 视频号 / 头条号）矩阵运营推荐配合 **[Ego Browser](https://lite.ego.app/)**（独立工作区与指纹环境隔离，天然契合 AI 内容工作流）或多 Chrome Profile + 多配对节点使用。同时扩展侧边栏内置 **一键网页剪藏（存入数据源或知识库）** 与 **登录态网页反向采集**。完整图文与排错见 [浏览器插件完整教程](https://becomeopc.com/trendpublish/zh/docs/browser-extension)。

---

## 微信公众号 IP 白名单方案

针对微信公众平台接入，TrendPublish 提供 4 种开箱方案按需选择：

| 方案                                  | 需要固定 IP？    | 无人值守定时？ | 接入方式与隐私说明                                                                   |
| ------------------------------------- | ---------------- | -------------- | ------------------------------------------------------------------------------------ |
| **微信公众号（网页版插件 · 实验性）** | 不需要           | 需开着浏览器   | 免 AppSecret、免 IP 白名单，通过浏览器插件通用注入写入草稿箱（平台改版可能失效）     |
| **BecomeOPC 托管 Relay（稳定）**      | 不需要           | 24/7 定时      | CLI 执行 `trendpublish login` 自动同步凭证，托管 Relay 不落盘公众号密钥与图片        |
| **直连 + 账号级住宅代理（稳定）**     | 用代理出口 IP    | 24/7 定时      | 仅该公众号流量走代理，模型与搜索全部直连，绝不静默绕过代理                           |
| **自部署固定 IP Relay（稳定）**       | 用自己的国内 VPS | 24/7 定时      | 在 VPS 运行 `docker compose -f docker-compose.relay.yml up -d`，完全无状态不落盘密钥 |

> 微信公众号 API 渠道已内置默认封面兜底，**未配置生图 API Key 也能正常创建草稿**；如需 AI 定制封面，可按需在工作台添加 **MiniMax** 或 **通义万相（DashScope）** 生图连接。

---

## 架构、命令与升级说明（开发者参考）

<details>
<summary>系统架构与数据流图</summary>

```mermaid
flowchart TB
  subgraph Client["入口层"]
    UI["Web Dashboard<br/>React 19 + TanStack Router"]
    EXT["官方浏览器发布伴侣<br/>WXT + React 19 MV3 扩展"]
    CLI["CLI & Daemon<br/>@becomeopc/trendpublish + pm2"]
    API["REST API & SSE<br/>Hono RPC + /api/executors"]
  end

  subgraph Core["TrendPublish Runtime（单进程 Node.js）"]
    SCH["AutomationScheduler<br/>时区感知 Cron 调度"]
    AGENT["ReAct 主笔引擎<br/>原生 Tool Calling + 摘要裁剪"]
    COMP["ArticleCompiler<br/>原句核验 + ContentPackage v5 冻结"]
    PUB["PublicationRunner<br/>有界并发 + 幂等回执台账"]
    BOT["ChatBot 会话引擎<br/>多轮对话制作排版模板"]
  end

  subgraph Store["持久化层"]
    DB[("SQLite + Drizzle ORM<br/>33 张规范化关系表")]
    OBJ[("对象存储<br/>Local Objects / S3")]
  end

  subgraph Ext["外部生态（经 Connectors + SSRF 防护）"]
    LLM["OpenAI 兼容 / Google Gemini"]
    SRC["搜索 & 抓取<br/>Tavily / Jina / Firecrawl"]
    IMG["异步生图<br/>MiniMax / DashScope submit-poll"]
    API_PUB["14 个官方 API 渠道（稳定）<br/>微信 / GitHub / Ghost / WordPress / Telegram / Bluesky / Dev.to 等"]
    EXT_PUB["20 个浏览器扩展渠道（8 专用稳定 + 12 通用注入实验性）<br/>知乎 / 掘金 / 小红书 / B站 / 公众号网页版 / Medium 等"]
  end

  UI & CLI & EXT --> API
  API --> SCH & AGENT & PUB & BOT
  SCH --> AGENT
  AGENT --> COMP --> PUB
  AGENT & COMP & PUB & BOT --> DB & OBJ
  AGENT --> LLM & SRC
  PUB --> LLM & IMG & API_PUB
  EXT --> EXT_PUB
```

</details>

<details>
<summary>CLI 全部命令与源码开发命令 / Monorepo 目录结构</summary>

```bash
# CLI（@becomeopc/trendpublish）
trendpublish init                                            # 初始化 ~/.trendpublish
trendpublish start                                           # 前台启动服务
trendpublish open                                            # 打开浏览器并自动登录 Dashboard
trendpublish login                                           # 登录 BecomeOPC 获取并同步托管 Relay 凭证
trendpublish doctor                                          # 检查配置、端口、服务与订阅状态
trendpublish daemon start|stop|restart|status|logs|delete    # pm2 后台常驻管理（start 幂等，restart 才重启）
trendpublish service install|uninstall                       # 注册 / 移除开机自启（用户级，无需 sudo）

# 源码开发
pnpm run dev             # 本地 API 与 Dashboard 开发服务器
pnpm run dev:docs        # 本地 Fumadocs 文档站点开发服务器
pnpm run dev:extension   # 本地 WXT 浏览器扩展开发模式（热重载）
pnpm run verify          # 全仓 Lint、格式、4 端类型检查、单测与全量构建
pnpm run build:extension # 构建 Chrome / Edge MV3 扩展包
pnpm run zip:extension   # 打包可分发的浏览器扩展 .zip
pnpm run db:generate     # 生成 Drizzle 数据库迁移
```

```text
.
├── apps/
│   ├── server/         # Hono API、ReAct Agent、Runtime 引擎、Drizzle SQLite（33 张表）、CLI、Weixin Relay
│   ├── dashboard/      # TanStack Router + React 19 管理工作台（Hono RPC 强类型客户端）
│   ├── extension/      # WXT + React 19 MV3 官方浏览器发布伴侣（本地加密多账号保险库 + 20 平台驱动）
│   ├── cli/            # @becomeopc/trendpublish npm 单包构建脚本
│   └── docs/           # Fumadocs + Vite 静态产品与开发文档站
├── packages/
│   └── contracts/      # 全仓共享 Zod Schema 与 TypeScript 契约
├── Dockerfile          # 主服务多阶段镜像
├── docker-compose.yml  # 主服务单容器 Compose
└── docker-compose.relay.yml  # 固定 IP 微信 Relay Compose
```

</details>

<details>
<summary>⚠️ v4 不兼容说明（面向 v1 / v2 / v3 老用户）</summary>

TrendPublish v4.0 彻底移除 Cloudflare Workers / D1 / R2 与 `vite-plus`，转向 **Node.js + Drizzle SQLite（33 张规范化表）+ npm CLI / Docker** 自托管架构，**不提供旧数据库迁移、旧配置导入或旧版 Relay 兼容**。老用户请保留旧数据并用全新目录启动 v4；如需停留在旧架构请锁定历史 Release Tag（如 `v2.x`）。

</details>

---

## 完整产品文档

- [产品介绍与核心优势](https://becomeopc.com/trendpublish/zh/docs)
- [34 个发布渠道与分发矩阵](https://becomeopc.com/trendpublish/zh/docs/channels)
- [3 分钟快速上手使用教程](https://becomeopc.com/trendpublish/zh/docs/getting-started)
- [官方浏览器发布伴侣安装与多账号隔离教程](https://becomeopc.com/trendpublish/zh/docs/browser-extension)
- [工作台配置与写作风格 / 排版模板](https://becomeopc.com/trendpublish/zh/docs/configuration)
- [服务器 Docker 部署与微信固定 IP 方案](https://becomeopc.com/trendpublish/zh/docs/deployment)
- [常见问题与排错手册](https://becomeopc.com/trendpublish/zh/docs/help)
- [系统架构与核心机制](https://becomeopc.com/trendpublish/zh/docs/architecture)
- 开发者参考：[Connector 扩展](apps/docs/content/docs/connectors.mdx) · [REST API 与 SSE 流](apps/docs/content/docs/api/rest-api.mdx) · [更新日志](CHANGELOG.md)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=liyown/ai-trend-publish&type=Date)](https://star-history.com/#liyown/ai-trend-publish&Date)

## License

[MIT](LICENSE)
