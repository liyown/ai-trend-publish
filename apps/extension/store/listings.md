# Store Listings (Chrome Web Store & Microsoft Edge Add-ons)

---

## English (Primary — Global)

### Name

`TrendPublish Companion`

### Short Description (≤ 132 chars)

`Local AES-GCM multi-account vault & draft-first publishing companion for your self-hosted TrendPublish workspace (20+ platforms).`

### Detailed Description

`TrendPublish Companion` connects your browser directly to your own self-hosted **TrendPublish** workspace (`http://127.0.0.1:53683` or your private domain) so you can sync finished articles into platform draft boxes and clip web pages into your research sources—without ever uploading platform cookies to any third-party cloud.

**Core Features**

- **Draft-First Multi-Platform Publishing**: Sync Markdown/HTML drafts, titles, covers, and images directly into your logged-in creator draft boxes across 20+ supported content platforms and developer communities, with publish status synced back to your TrendPublish dashboard so you can review before publishing.
- **Local AES-GCM-256 Account Vault**: Manage multiple creator accounts per platform cleanly inside your own browser. Session cookies are encrypted locally with WebCrypto AES-GCM-256 (`chrome.storage.local`), never leave your device, and automatically restore your primary browser session after every isolated sync.
- **Pre-Publish Account Identity Verification**: Verifies the live `platformUserId` before every write to prevent accidental cross-account posting.
- **One-Click Web Clipping**: Save any article you are reading directly into your self-hosted TrendPublish Sources or Knowledge Base using on-demand host permissions.
- **Open-Source & Self-Hosted**: MIT-licensed companion for TrendPublish v4. No SaaS lock-in, no analytics tracking, no external data brokerage.

**Links**

- Product & Documentation: https://becomeopc.com/trendpublish/docs/browser-extension
- Privacy Policy: https://becomeopc.com/privacy#trendpublish-extension
- Source Code: https://github.com/liyown/ai-trend-publish

---

## 简体中文（Microsoft Edge Add-ons / Chrome 中文区）

### 扩展名称

`TrendPublish Companion`

### 简短描述（≤ 132 字）

`TrendPublish 官方多平台发布伴侣：本地 AES-GCM 加密多账号隔离保险库，一键将内容同步至 20+ 主流内容与技术平台草稿箱。`

### 详细描述

**TrendPublish Companion** 是开源自托管 AI 内容工作台 **TrendPublish v4** 的官方浏览器发布伴侣。它直接连接你本机或私有部署的 TrendPublish 服务，无需申请各平台开放 API，也不必把平台 Cookie 上传到任何第三方云端。

**核心特性**

- **多平台草稿优先同步**：将文章标题、正文、封面与配图一键同步到 20+ 主流内容平台与技术社区的创作者草稿箱，并将发布状态实时回传 TrendPublish 面板；默认优先保存为草稿，由你人工复核后再发布。
- **本地 AES-GCM-256 加密账号保险库**：支持单平台多账号隔离管理。所有平台 Cookie 仅使用浏览器内置 WebCrypto AES-GCM-256 加密存储在你本机的 `chrome.storage.local` 中，绝不上传服务端或任何第三方；每次发布任务完成后自动还原主浏览器会话。
- **发前强校验防串号**：每次写入草稿前强制校验当前活跃会话的真实账号 ID（`platformUserId`），一旦不匹配立即中止并告警。
- **一键网页剪藏入源**：阅读任意网页文章时点击侧边栏「剪藏入源」，按需授权当前站点后即可提取纯净正文推送至你的 TrendPublish 数据源或知识库。
- **开源透明、零遥测**：MIT 协议开源，无广告、无行为追踪、无第三方云端中转。

**相关链接**

- 使用文档：https://becomeopc.com/trendpublish/zh/docs/browser-extension
- 隐私政策：https://becomeopc.com/zh/privacy#trendpublish-extension
- 开源仓库：https://github.com/liyown/ai-trend-publish

---

## Privacy Practices / Data Usage Questionnaire Answers

- **Single Purpose**: Sync user-authored content drafts from a user's self-hosted TrendPublish instance to their own logged-in creator accounts on supported publishing platforms, and clip user-selected web pages back into their self-hosted TrendPublish workspace.
- **Does the extension collect or transmit user data to third parties?**: **No**. All communication happens exclusively between the user's browser, the publishing platforms the user chooses to sync to, and the user-configured self-hosted TrendPublish server URL (`127.0.0.1` / `localhost` or user-entered private URL).
- **Are platform cookies ever sent to the TrendPublish server or BecomeOPC?**: **No**. Cookies stay strictly inside local browser storage, encrypted with AES-GCM-256 via WebCrypto. Only non-sensitive display metadata (platform ID, username, slot label, verification status) is reported to the user's own TrendPublish server so the user can pick which account slot to target.
- **Remote Code**: **No**. All scripts are statically bundled inside the extension package built by WXT/Vite. No `eval`, no remote script tags, no external CDN JS.
- **Chrome Web Store Limited Use Certification**: Certified compliant.
