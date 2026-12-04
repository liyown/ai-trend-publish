<p align="center">
  <img src="docs/assets/hero.webp" alt="TrendPublish v4 — 多源采集、ReAct 查证写作、审核校验与多渠道发布" width="100%" />
</p>

<h1 align="center">TrendPublish v4</h1>

<p align="center">
  <strong>以 ReAct Agent 为核心的自托管内容生产与多渠道发布工作台</strong><br />
  先查证并冻结带出处的母稿，再按每个账号的写作风格与排版模板安全分发。
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="#系统架构">系统架构</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#34-个发布渠道与官方浏览器发布伴侣">34 渠道与扩展</a> ·
  <a href="#微信公众号-ip-白名单方案">微信 IP 方案</a> ·
  <a href="#v4-不兼容说明">⚠️ v4 不兼容说明</a> ·
  <a href="#更多文档">文档</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-20.11%2B%20%7C%2024%2B-339933.svg" alt="Node.js" /></a>
  <a href="https://www.npmjs.com/package/@becomeopc/trendpublish"><img src="https://img.shields.io/npm/v/@becomeopc/trendpublish.svg?label=%40becomeopc%2Ftrendpublish" alt="npm" /></a>
  <a href="https://github.com/liyown/ai-trend-publish/pkgs/container/ai-trend-publish"><img src="https://img.shields.io/badge/Docker-GHCR%20%7C%20Docker%20Hub-2496ED.svg" alt="Docker" /></a>
</p>

> [!WARNING]
> **v4.0 破坏性重构提醒（不兼容 v1 / v2 / v3）**：v4 彻底移除 Cloudflare Workers / D1 / R2 与 `vite-plus`，转向 **Node.js + Drizzle SQLite + npm CLI / Docker** 自托管架构，**不提供旧数据库迁移、旧配置导入或旧版 Relay 兼容**。老用户请务必保留原数据并使用**全新目录 / 新实例**部署，详情见 [v4 不兼容说明](#v4-不兼容说明)。

---

## 快速开始

### 方式一：npm CLI（推荐，3 条命令直接运行）

需要 **Node.js 20.11+**（推荐 Node 24+），无需克隆仓库或手动配 `.env`：

```bash
npm install -g @becomeopc/trendpublish
trendpublish init && trendpublish daemon start
trendpublish open
```

执行后即自动初始化 `~/.trendpublish`（`0700` 权限）、在后台启动服务并自动携带本地 API Key 打开工作台：

```text
✓ 已初始化 ~/.trendpublish/config.json（端口 53683）
✓ trendpublish 已在后台启动（pm2）
→ 正在打开 http://127.0.0.1:53683/dashboard/workspace ...
```

- 需要使用 BecomeOPC 托管微信公众号 Relay 时，运行 `trendpublish login` 完成浏览器 OAuth 即可自动同步凭证；
- 需要开机自启时，运行 `trendpublish service install`（支持 macOS `launchd` / Linux `systemd`）。

### 方式二：Docker 单容器（服务器 / NAS）

```bash
mkdir -p config data && cp .env.example config/.env
# 编辑 config/.env，将 TRENDPUBLISH_API_KEY 设为高强度随机密钥
docker compose up -d
```

打开 `http://localhost:8000/dashboard/` 即可进入工作台。官方多架构镜像（`linux/amd64`、`linux/arm64`）同步发布于 `ghcr.io/liyown/ai-trend-publish:latest` 与 `docker.io/liuyaowen0925/ai-trend-publish:latest`。

### 方式三：源码开发

需要 **Node.js 24+** 与 **pnpm 10**：

```bash
pnpm install && cp .env.example .env
pnpm run doctor && pnpm run dev
```

<details>
<summary>进入工作台后，5 步完成第一篇查证与发布</summary>

1. **设置 → 连接**：按分类 Tab（模型与生成 / 信息来源 / 通知推送 / 发布扩展与网关）新建并测试支持原生 Tool Calling 的模型连接（`OpenAI Compatible` 或 `Google Gemini`），按需添加搜索（Tavily）、抓取（Jina Reader / Firecrawl）、生图（MiniMax / DashScope）、通知（钉钉支持加签 / 飞书 / Bark）与**官方浏览器扩展**配对节点。
2. **内容准备**：配置**内容身份**（立场与禁忌）、**输入来源**（监控 URL / 关键词）与可选**知识库**。
3. **内容方案**：绑定内容策略（`ContentStrategy`）、主模型与授权工具。
4. **发布配置**：选择或复制定制**写作风格**（内置 5 套预设），按需通过对话制作**排版模板**，并在 **发布 → 发布账号** 接入任意官方 API 渠道或浏览器扩展隔离账号。
5. **工作台 → 任务**：创建带时区的 Cron 定时任务或点击「立即运行」，在**运行记录**实时查看 SSE 流并在**内容包**预览封面与 HTML 后一键多渠道分发。

</details>

---

## 系统架构

### 整体架构总览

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
    DB[("SQLite + Drizzle ORM<br/>31 张规范化关系表")]
    OBJ[("对象存储<br/>Local Objects / S3")]
  end

  subgraph Ext["外部生态（经 Connectors + SSRF 防护）"]
    LLM["OpenAI 兼容 / Google Gemini"]
    SRC["搜索 & 抓取<br/>Tavily / Jina / Firecrawl"]
    IMG["异步生图<br/>MiniMax / DashScope submit-poll"]
    API_PUB["14 个官方 API 渠道<br/>微信 / GitHub / Ghost / WordPress / Telegram / Bluesky / Dev.to 等"]
    EXT_PUB["20 个浏览器扩展渠道<br/>知乎 / 掘金 / 小红书 / B站 / 公众号网页版 / Medium 等"]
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

### 内容生产与分发数据流

```mermaid
flowchart LR
  I["内容身份 Identity"] --> P["内容方案 Plan"]
  K["知识库 Knowledge"] --> P
  S["URL / 查询来源"] --> P
  C["能力连接 Connectors"] --> P
  U["自动化任务 Cron / 手动"] --> P

  P --> A["ReAct 查证写作 + 原句核验"]
  A --> Q["冻结母稿 ContentPackage v5<br/>（SHA-256 校验）"]

  Q --> D["PublicationRunner<br/>风格改写 → 证据重验 → 排版配图 → 幂等投递"]
  WS["写作风格 WritingStyle"] --> D
  CT["排版模板 ChannelTemplate"] --> D
  ACC["发布账号 Accounts"] --> D

  D --> W1["微信公众号 / Ghost / WordPress / GitHub 等 14 个官方 API 渠道"]
  D --> W2["官方浏览器发布伴侣（本地加密多账号隔离）"]
  W2 --> WX["知乎 / 掘金 / 小红书 / B站 / 抖音 / 公众号网页版 / Medium 等 20 个平台"]
```

---

## 核心能力

### 1. 有出处、不胡编的 ReAct 查证引擎

- **自主检索与按需精读**：原生 Tool Calling ReAct 循环自主决定搜索、抓取原文与核对证据；长正文在上下文中自动摘要裁剪，需要细节时按段精确读取，且完整支持崩溃恢复重放。
- **确定性引用门禁**：作者与模型只编辑带 `evidence://` 注解的 Markdown，经 `ArticleCompiler` 对照冻结原文快照逐句核验；无效引用会被门禁拦截或移除，最终产出不可变且带 SHA-256 校验的 `ContentPackage v5`。

### 2. 三层正交表达模型，一稿多号安全分装

| 实体                              | 职责边界                                           | 变更影响                               |
| --------------------------------- | -------------------------------------------------- | -------------------------------------- |
| **`ContentIdentity`（内容身份）** | 定义立场、受众定位与绝对不碰的话题                 | 决定主笔选题与母稿视角                 |
| **`WritingStyle`（写作风格）**    | 内置 5 套预设（可复制定制），控制语域、句长与节奏  | 发布前受控改写，**强制重验冻结证据**   |
| **`ChannelTemplate`（排版模板）** | 渠道视觉规则（动态 HTML 覆盖率校验 / v2 固定 DSL） | 改版式不重写正文，支持跟随或锁定版本号 |

### 3. 工程级幂等与断点续跑

- **发布不是 Agent 工具**：真实外部写操作完全由 `PublicationRunner` 在校验通过后确定性执行，维护 `(packageId, destinationId)` 回执台账防止重复建草稿；遇歧义网络错误进入 `needs_attention` 状态，支持人工核销（`reconcile`）。
- **异步生图不重复扣费**：生图拆解为 `submit / poll` 检查点；单目的地失败重试时直接复用已完成改写稿、封面图与 HTML，不重跑检索、不重复扣费。
- **全链路安全防护**：所有 `/api/*` 强制 Bearer 鉴权（SHA-256 常量时间比对），网页抓取与 Relay 外链拉图均内置回环/内网/云元数据 SSRF 拦截与跳转逐跳复检。

---

## 34 个发布渠道与官方浏览器发布伴侣

TrendPublish 采用「**官方 API 优先 + 官方浏览器扩展补齐无 API 平台**」的混合发布体系，全量内置 **34 个发布渠道**：

### 1. 14 个稳定官方 API 渠道（服务端直发，适合 24/7 定时无人值守）

| 分类                 | 支持渠道                                                                        | 核心能力                                                                                          |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **博客与独立站**     | 微信公众号（直连 / Relay）、GitHub Markdown、Ghost、WordPress、Dev.to、Hashnode | 封面与正图自动上传、Markdown / HTML 适配、GitHub 支持直推或自动提 PR、Ghost 支持 Newsletter       |
| **频道与海外社交**   | Telegram 频道、Discord、Bluesky、Mastodon                                       | 媒体直传、长文自动分段 / Thread 拆条、Discord Forum 发帖                                          |
| **知识库与通用网关** | 语雀、Notion、通用 Webhook、Postiz                                              | AST 自动转 Notion Blocks、Webhook 带 `X-Idempotency-Key` 与 HMAC-SHA256 签名、Postiz 共享网关复用 |

### 2. 20 个官方浏览器扩展渠道（`apps/extension`）

基于 **WXT + React 19 + Tailwind CSS v4 + Manifest V3** 构建，内置 **本地 AES-GCM-256 加密多账号隔离保险库（Session Vault）** 与 **引导式扫码登录流**，无需申请平台开放 API：

- **内容大站（9 个）**：知乎专栏、哔哩哔哩专栏（Web API 直写）；小红书、今日头条、微信公众号网页版、微博头条文章、抖音图文、百家号、搜狐号（创作者编辑器注入）
- **技术社区（6 个）**：稀土掘金、简书、博客园（Web API 直写）；CSDN、思否 SegmentFault、开源中国 OSChina（Markdown 编辑器注入）
- **垂类与海外（5 个）**：豆瓣日记、雪球专栏、微信视频号图文、Medium、Substack

#### 4 步安装与接入官方浏览器插件（Chrome / Edge，无需开发环境）

1. **下载并加载扩展**：从 [GitHub Releases](https://github.com/liyown/ai-trend-publish/releases/latest) 下载 `trendpublish-extension-*-chrome.zip` 并解压到固定目录（或源码执行 `pnpm run build:extension` 生成 `apps/extension/.output/chrome-mv3`）→ 打开 `chrome://extensions/`（Edge 打开 `edge://extensions/`）→ 开启右上角「开发者模式」→ 点击「加载已解压的扩展程序」选中解压目录，并固定图标到工具栏。
2. **新建配对节点**：在 TrendPublish Dashboard 进入 **设置 → 连接 → 发布扩展与网关** → 新建 **官方浏览器扩展（Chrome / Edge）** → 填节点名并设置高强度 `Pairing Token`（配对令牌）。
3. **侧边栏配对与多账号入库**：点击浏览器工具栏上的 TrendPublish 图标打开侧边栏 → 在 **设置** 页填入服务地址（npm CLI 默认 `http://127.0.0.1:53683`，Docker / 源码默认 `http://127.0.0.1:8000`）与同一个配对令牌 → 测试连接并保存 → 切到 **平台** 页，对目标平台点击 **导入当前**（一键加密导入当前登录态）或 **+ 添加账号**（自动隔离主会话引导扫码登录，完成后立即还原主会话）。
4. **一键下拉绑定隔离账号**：回到 Dashboard **发布 → 发布账号 → 新增发布账号**，选择对应平台后，在「接入配置」顶部下拉框直接选择刚同步的隔离账号槽位即可绑定。

> **安全与防串号保证**：Cookie 仅以 WebCrypto AES-GCM-256 加密保存在本机 `chrome.storage.local`，**绝不上传服务端**；每次同步均按平台串行锁执行事务切换，并在发前强制校验实时 `platformUserId` 防串号、`finally` 自动还原主会话。高风控平台（小红书 / 抖音 / 视频号 / 头条号）矩阵运营同时支持多 Chrome Profile + 多配对节点物理隔离。完整说明见 [官方浏览器发布伴侣文档](apps/docs/content/docs/browser-extension.mdx) 与 [扩展 README](apps/extension/README.md)。

---

## 微信公众号 IP 白名单方案

针对微信公众平台固定出口 IP 白名单要求，v4 原生提供三种开箱方案：

| 方案                               | 适用场景                        | 接入方式                                                                           | 隐私与状态                                             |
| ---------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **BecomeOPC 托管 Relay（最省心）** | 使用 CLI 且无国内固定 IP 服务器 | 执行 `trendpublish login`，工作台选「微信公众号 Relay」并将托管出口 IP 加入白名单  | 仅本地记录订阅配额计数，**不落盘公众号密钥与文章图片** |
| **账号级住宅 HTTP 代理**           | 已有固定出口 HTTP 代理          | 账号选「微信公众号（直连）」并填写账号级代理地址                                   | 仅该账号微信流量走代理，模型与搜索直连，绝不静默回退   |
| **自部署固定公网 IP Relay**        | 已有固定 IP 国内 VPS            | 在 VPS 运行 `docker compose -f docker-compose.relay.yml up -d` 或 `pnpm run relay` | 共享密钥模式下完全无状态，**不落盘任何密钥或数据库**   |

---

## v4 不兼容说明

TrendPublish v4.0 是面向自托管长期运行场景的彻底重写，**与 v1 / v2 / v3 版本不兼容**：

| 维度             | 旧版（v1 / v2 / v3）                                  | 新版（v4.0+）                                                                        |
| ---------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **部署运行时**   | Cloudflare Workers / Wrangler / D1 / R2 + `vite-plus` | 标准 Node.js + SQLite (Drizzle ORM) + npm CLI / Docker 单容器                        |
| **配置方式**     | `trendpublish.config.ts` + 环境变量混存业务密钥       | 环境变量仅管基础设施；模型、连接、身份、账号全部通过 Dashboard 写入运行时存储        |
| **数据存储**     | `node:sqlite` + JSON blob 旧迁移链                    | `better-sqlite3` + Drizzle ORM 31 张规范化表（**不支持旧库就地迁移**）               |
| **内容生产模型** | 固定流水线（`researcher / writer / transformer`）     | 原生 Tool Calling ReAct 主笔 + `ContentPackage v5` + `WritingStyle` + 确定性发布器   |
| **微信 Relay**   | 旧版透传接口                                          | 新版协议（`/api/weixin/validate-ip` 版本核验、SHA-256 校验、SSRF 防护、Entitlement） |

**迁移建议**：请勿将 v4 直接指向旧版数据库目录；建议备份旧实例后用全新目录启动 v4，并在 Dashboard 中重新配置模型连接、内容身份与公众号账号。需要停留在旧架构的用户请锁定对应的历史 Release Tag（如 `v2.x`）。

---

## 常用命令与工程结构

<details>
<summary>CLI 全部命令（<code>@becomeopc/trendpublish</code>）</summary>

```bash
trendpublish init                                            # 初始化 ~/.trendpublish（生成 API Key 与固定端口）
trendpublish start                                           # 前台启动服务
trendpublish open                                            # 打开浏览器并自动登录 Dashboard
trendpublish login                                           # 登录 BecomeOPC 获取并同步托管 Relay 凭证
trendpublish doctor                                          # 检查配置与数据库状态
trendpublish daemon start|stop|restart|status|logs|delete    # pm2 后台常驻管理
trendpublish service install|uninstall                       # 注册 / 移除系统开机自启
```

</details>

<details>
<summary>源码开发命令与 Monorepo 目录结构</summary>

```bash
pnpm run dev            # 本地 API 与 Dashboard 开发服务器
pnpm run dev:docs       # 本地 Fumadocs 文档站点开发服务器
pnpm run dev:extension  # 本地 WXT 浏览器扩展开发模式（热重载）
pnpm run doctor         # 检查基础配置与数据库
pnpm run verify         # 全仓 Lint、格式、类型检查、单测、Dashboard / 文档 / 扩展全量构建
pnpm test               # 全仓测试（Server + Dashboard + Extension）
pnpm run build          # Dashboard 生产构建
pnpm run build:docs     # 文档站点静态构建
pnpm run build:extension # Chrome / Edge MV3 扩展包构建（产物：apps/extension/.output/chrome-mv3）
pnpm run zip:extension  # 打包可分发的浏览器扩展 .zip
pnpm run db:generate    # 生成 Drizzle 数据库迁移
pnpm run relay          # 启动固定 IP 微信 Relay
```

```text
.
├── apps/
│   ├── server/         # Hono API、ReAct Agent、Runtime 引擎、Drizzle SQLite、CLI、Weixin Relay
│   ├── dashboard/      # TanStack Router + React 19 管理工作台（Hono RPC 强类型客户端）
│   ├── extension/      # WXT + React 19 MV3 官方浏览器发布伴侣（本地加密多账号保险库 + 20 平台驱动）
│   ├── cli/            # @becomeopc/trendpublish npm 单包构建脚本
│   └── docs/           # Fumadocs + Vite 静态文档站点
├── packages/
│   └── contracts/      # 全仓共享 Zod Schema 与 TypeScript 契约
├── docs/assets/        # README 与文档静态资源
├── Dockerfile          # 主服务 / Relay 统一多阶段镜像
├── docker-compose.yml  # 主服务单容器 Compose
└── docker-compose.relay.yml  # 固定 IP 微信 Relay Compose
```

</details>

---

## 更多文档

- [为什么是 TrendPublish](apps/docs/content/docs/index.mdx)
- [快速开始：10 分钟跑通第一篇发文](apps/docs/content/docs/getting-started.mdx)
- [基础设施与连接配置](apps/docs/content/docs/configuration.mdx)
- [架构设计与可靠性取舍](apps/docs/content/docs/architecture.mdx)
- [Connector 与 34 个发布渠道](apps/docs/content/docs/connectors.mdx)
- [官方浏览器发布伴侣与多账号隔离](apps/docs/content/docs/browser-extension.mdx)
- [单容器 Docker 部署与微信固定 IP](apps/docs/content/docs/deployment.mdx)
- [REST API、扩展执行器协议与 SSE 流](apps/docs/content/docs/api/rest-api.mdx)
- [更新日志（CHANGELOG）](CHANGELOG.md)

## Star History

[![Star History Chart](https://api.star-history.com/svg?repos=liyown/ai-trend-publish&type=Date)](https://star-history.com/#liyown/ai-trend-publish&Date)

## License

[MIT](LICENSE)
