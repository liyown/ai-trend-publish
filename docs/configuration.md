# 配置

## 部署配置

`trendpublish.config.ts` 只包含基础设施，不包含模型、密钥、素材或发布账号：

```ts
import { defineConfig } from "@trendpublish/core/utils/config/define-config.ts";

export default defineConfig({
  server: { apiKey: "change-me", port: 8000 },
  database: { sqlitePath: "data/trendpublish.sqlite3" },
  observability: {
    enabled: true,
    serviceName: "trendpublish",
    environment: "local",
  },
});
```

Docker 可以通过配置工厂读取 `/run/secrets` 或环境值。Cloudflare 的 API 鉴权使用 `SERVER_API_KEY` secret，业务数据使用 `ARTICLE_DB` D1 binding。

## 对象存储

资源统一保存为内部 `object://` URI。存储桶不需要公开，Dashboard 预览和发布 Adapter 会在服务端读取对象；响应、日志和内容包都不会包含 S3 凭证或签名 URL。

本地目录模式是默认值：

```env
TRENDPUBLISH_OBJECT_STORAGE=local
TRENDPUBLISH_OBJECT_STORAGE_PATH=data/objects
```

普通服务器也可以通过环境变量连接 AWS S3、MinIO 或兼容服务：

```env
TRENDPUBLISH_OBJECT_STORAGE=s3
S3_ENDPOINT=https://s3.example.com
S3_REGION=us-east-1
S3_BUCKET=trendpublish
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_FORCE_PATH_STYLE=false
S3_PREFIX=objects
```

`S3_ENDPOINT`、凭证和 `S3_PREFIX` 可以省略，以使用 AWS SDK 默认 endpoint、实例身份凭证和桶根目录。Access Key 与 Secret Key 必须同时提供。Cloudflare 部署不读取这些变量，直接使用 `ARTICLE_OBJECTS` R2 binding。

## Web 管理对象

以下对象只在 Dashboard 中维护，并存入本地 SQLite 或 Cloudflare D1：

- 连接与凭证
- 内容身份
- 知识库
- URL / 查询来源与来源分组
- 内容方案
- 发布账号（渠道接入方式、公开设置和凭证在一个流程中维护）
- 渠道排版模板及不可变版本（只从对应发布类型入口维护）
- 内容包、发布记录、Job 和 Task

系统不读取旧 Provider 配置，也不执行兼容性导入。

## 连接

Connector 定义基础配置字段和凭证字段。保存后凭证不会通过 API 回显；页面只返回每个凭证字段是否已设置。

支持连接级请求覆盖：

- `Headers`：合并到标准请求头，认证保留字段不可覆盖。
- `Query`：追加到 URL，同名参数以覆盖值为准。
- `Body`：只对标准 JSON 对象请求递归合并，数组直接替换；GET 和文件上传不受影响。

模型参数如 `temperature`、`top_p` 可以放在 Body 覆盖中；具体调用显式传入的能力参数仍由 Connector 构造标准请求。超时、重试、任务恢复不属于连接配置。

内置 Connector 包括对话模型、图片生成、网页读取、搜索、通知以及微信公众号直连与 Relay。普通“连接”页面只管理 Agent 工具连接；渠道专用 Connector 由发布账号内部维护并从该页面隐藏。系统只把内容方案明确授权的能力转换为 Agent Tool；模型看不到凭证或底层任意 API。

策略预设只提供目标、偏好和默认轮次，不固定工具顺序。内容方案只能覆盖最大 Agent 轮次，并选择“去 AI 化”“风格优化”等可调用增强；最后一个允许轮次只用于提交当前最佳结果。

渠道元数据、发布类型、内部提示词、终止工具 Schema、校验器和 Adapter 由版本化 `ChannelRegistry` 维护。Dashboard 只读取安全目录，不提供渠道或发布目标 CRUD。内容方案直接选择多个发布账号；未选择账号时仅生成可发布内容包。

## 渠道排版模板

模板不是一级配置对象，必须从发布账号或内容方案中进入对应的
`/publishing/channels/:channel/:publicationType/templates`。账号为每种发布类型保存默认策略；内容方案的每个目的地只选择“跟随账号 / 自适应 / 固定模板”，并直接显示最终生效结果与来源。

微信公众号图文模板可以是“动态 HTML”或“固定 DSL”。动态 HTML 模板保存固定排版 Prompt，发布 ReAct 根据每篇完整文章自由生成最终内联 HTML；固定 DSL 使用 `weixin-html-layout.v2`，支持递归分组、结构化样式、背景色、渐变、固定图片和动态素材槽位，不接受选择器、原始 CSS、脚本或外部样式。模板版本不可变，保存不会自动激活；内容方案选择固定模板时保存具体版本，只有“升级模板版本”操作会更新它。

“制作模板”提供“参考公众号”和“风格咨询”两个入口，随后进入同一标准多轮 ChatBot。用户可以自由输入、回答可选的结构化问题、追问建议、生成候选，并在候选出现后继续要求修改。固定 DSL 模式可在输入区上传 PNG、JPEG、GIF 或 WebP 背景、纹理和装饰图；服务端验证真实图片格式后按 checksum 冻结到对象存储，聊天历史只保存安全资源元数据，不保存图片字节。对话和不可变候选会持久化；模型原始增量不持久化。

每个 v3 候选都包含固定 Prompt，并明确声明 `prompt_only` 或 `prompt_with_dsl`。两种模式都会保存成固定模板版本，不允许账号、内容方案或手动发布追加运行时排版提示词。确认前必须选择真实内容包并生成微信手机端预览；预览和真实发布复用同一个微信内容准备 Agent。确认后仍可继续对话，下一次确认会追加新版本。

参考公众号模式最多处理 5 个公众号和 10 个显式微信文章 URL。历史正文只在单次抓取与风格提取内存中使用，长期只保留 URL、标题、内容 hash 和排版特征；连接配置、凭证、内部提示词和历史完整正文不会进入 ChatBot 历史或模板候选。
