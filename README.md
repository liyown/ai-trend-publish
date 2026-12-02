# TrendPublish

TrendPublish 是一个以 ReAct Agent 为核心的自动化内容生产与多渠道发布系统。它把内容身份、策略、授权工具和发布账号组合成可复用配置，先生成共享 `MasterContent`，再为每个账号与发布类型生成独立渠道变体。

当前内置原生 Tool Calling、共享内容 Agent 和微信公众号图文适配 Agent；新增搜索、证据、音频、视频或渠道类型时不需要修改主流程。

## 核心模型

```mermaid
flowchart LR
  U["自动化任务"] --> P
  I["内容身份"] --> P["内容方案"]
  K["知识库"] --> P
  S["URL / 查询来源"] --> P
  C["能力连接"] --> P
  P --> J["文章生成 Job"]
  J --> Q["ContentPackage v5"]
  Q --> B["发布 Job"]
  P --> T["发布账号目的地"]
  A["渠道账号"] --> T
  T --> B
  B --> W1["微信公众号账号 A"]
  B --> W2["微信公众号账号 B"]
```

- 内容生成和渠道发布完全分开。同一内容包可以以有界并发方式发布到多个目标，每个目标独立成功或失败。
- 自动化任务是日常运行入口，把内容方案、领域参考、发布账号和触发方式组合成长期配置（内置时区感知 Cron 调度器）；一次执行会留下独立运行记录。
- 内容表达由三层正交实体配合：**`ContentIdentity`（内容身份）** 定义立场、受众与禁忌；**`WritingStyle`（写作风格）** 定义目标平台的语域、句长节奏、段落结构、Emoji 与篇幅，在发布阶段受控改写并对冻结证据重校验；**`ChannelTemplate`（排版模板）** 专注渠道视觉布局，支持跟随模板激活版本或锁定具体版本。
- 内容方案选择 **`ContentStrategy`（内容策略）**、原生 Tool Calling 模型与授权连接工具；自然表达与去 AI 味规则直接内置于主 ReAct，不再走二次外部改写循环。
- 作者与大模型只编辑带引用注解的 Markdown `ArticleSource`；系统编译为稳定的 `ArticleDocument` AST。有效引用会被严格校验，无效引用会被门禁拦截或移除。
- 共享 ReAct Agent 自主决定搜索、抓取、证据核验与写作顺序；抓取结果在上下文中自动摘要裁剪并支持崩溃恢复重放，完整正文按需分段读取。
- 每个发布类型拥有版本化领域规则、输出 JSON Schema 和独立视觉准备 ReAct 会话；单个渠道适配失败不会影响其他渠道。
- 微信内容准备支持两种独立模式：动态 HTML 由 ReAct 针对完整文章直接生成并经正文覆盖率校验冻结，固定 DSL 由 ReAct 生成递归布局树后交给 v2 编译器确定性渲染；异步生图（如 DashScope `wanx-*`）由 runtime 以 `submit / poll` 检查点编排，崩溃恢复不重复扣费。
- 真实发布不是 Agent 工具。Runtime 在渠道稿校验通过后确定性上传资源和调用渠道 API，并维护 `(packageId, destinationId)` 回执台账防止重复投递。
- 外部 API 统一通过 `apps/server/src/connectors` 调用。`source-search` 只发现候选 URL，`source-fetch` 负责抓取正文并执行 SSRF 地址策略校验；搜索摘要不会直接成为证据。Connector 只做协议映射和一次请求，不承载业务重试、轮询或流程状态。
- `ContentAsset.checksum` 是资源实际字节的 SHA-256；`ContentPackage.checksum` 保护冻结包载荷，并在发布前再次验证。
- 一次运行聚合主 ReAct 与各目的地发布会话；活动按实际发生顺序实时展示。模型原始增量只在对应轮次活动中临时显示，内部 Job/Task 按副作用语义负责恢复和幂等。

## 快速开始

需要 Node.js 24+ 和 pnpm 10。

```bash
pnpm install
cp .env.example .env   # 填入 TRENDPUBLISH_API_KEY 等运行配置
pnpm run doctor
pnpm run dev
```

打开 `http://localhost:8000/dashboard/`：

1. 在“连接”中创建并测试模型连接。
2. 创建内容身份；按需维护知识库、URL 或查询来源。
3. 创建内容方案，选择 Agent 策略、来源、授权工具连接和增强能力。
4. 创建自动化任务并选择内容方案；发布方式和目标由内容方案保存。
5. 从任务列表手动运行；完成后的内容包和发布结果分别进入内容库与运行记录。

部署配置只管理基础设施：服务鉴权、SQLite、对象存储和可观测性。连接、模型密钥和业务对象只从 Dashboard 写入运行时存储，不从旧配置或环境变量导入。对象资源默认写入本地 `data/objects`，普通服务器可通过环境变量切换通用 S3。

## 常用命令

```bash
pnpm run dev          # 本地 API 与 Dashboard 开发服务器
pnpm run dev:docs     # 本地 Fumadocs 文档站点开发服务器
pnpm run doctor       # 检查基础配置和数据库
pnpm run verify       # 类型、格式、Lint、测试、Dashboard 与文档构建
pnpm test             # 全仓测试
pnpm run build        # Dashboard 生产构建
pnpm run build:docs   # 文档站点静态构建
pnpm run db:generate  # 生成 Drizzle 数据库迁移
pnpm run relay        # 固定 IP 微信 Relay
```

## 工程结构

| 模块                                | 职责                                                       |
| ----------------------------------- | ---------------------------------------------------------- |
| `packages/contracts`                | 共享 Zod Schema 与 TypeScript 契约                         |
| `apps/server/src/runtime`           | Run/Session/Activity、Job/Task、检查点与未知副作用状态     |
| `apps/server/src/connectors`        | 外部服务定义、连接、凭证、请求覆盖和纯 API Client          |
| `apps/server/src/agent`             | 原生 Tool Calling ReAct 循环、工具预算与持久化 observation |
| `apps/server/src/domain/article`    | `MasterContent`、`ContentPackage v5`、文章来源与确定性编译 |
| `apps/server/src/domain/publishing` | 内部渠道注册表、发布类型、Adapter 与独立目的地扇出发布     |
| `apps/server/src/domain/chatbot`    | 可复用交互式 ChatBot Profile 与会话                        |
| `apps/server/src/db`                | Drizzle ORM + better-sqlite3 存储与迁移                    |
| `apps/server/src/storage`           | 私有对象 URI、存储端口与本地、S3 实现                      |
| `apps/server/src/http`              | Hono HTTP API 与运行时装配                                 |
| `apps/dashboard`                    | TanStack Router + React 管理界面                           |
| `apps/docs`                         | Fumadocs + Vite 静态文档站点                               |

旧的 `workflow`、`integrations`、`agents` 等独立包、旧迁移链以及 Cloudflare / Vite+ 工具链已经移除；新代码不得重新依赖它们。边界由 `tests/architecture-boundaries.test.ts` 持续验证。

更多内容见 [快速开始](apps/docs/content/docs/getting-started.mdx)、[配置](apps/docs/content/docs/configuration.mdx)、[架构](apps/docs/content/docs/architecture.mdx) 和 [部署](apps/docs/content/docs/deployment.mdx)。
