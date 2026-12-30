# TrendPublish Companion（官方浏览器发布伴侣）

基于 **WXT + React 19 + Tailwind CSS v4 + Manifest V3** 构建的官方浏览器扩展，内置 **本地 AES-GCM 加密多账号隔离保险库** 与 **引导式扫码登录流**，复用本机浏览器真实登录态，将 TrendPublish 服务端已准备好的内容与配图安全同步至 **20 个主流内容与技术平台** 的草稿箱。

## 核心特性

- **本地加密多账号隔离保险库（Session Vault）**：
  - 使用 WebCrypto AES-GCM-256 将每个账号槽位的 Cookie 快照加密保存在本机 `chrome.storage.local`，**凭证永不上传服务端**。
  - 主密钥以**不可导出（non-extractable）AES-GCM `CryptoKey`** 形式保存在扩展自身源的 IndexedDB（`trendpublish-vault-keys`），不再把原始密钥明文写入 `chrome.storage.local`；旧版本明文密钥会在首次使用时自动迁移并移除。该保护用于防止静态存储转储直接带出可导出密钥，但扩展同源上下文仍可在本机解密槽位，无法防御能完全控制本机浏览器配置文件的攻击者。
  - 按平台串行互斥锁执行，每次同步隔离账号时自动完成：`备份主会话 → 清空并恢复槽位 Cookie → 强制 platformUserId 防串号校验 → 执行同步 → 自动续期槽位 Cookie → 还原主浏览器会话`。
  - 支持与 **多 Chrome Profile + 多配对节点** 组合使用，满足高风控平台矩阵运营的物理指纹隔离需求。
- **引导式扫码登录**：
  - 点击「导入当前」可一键将当前浏览器登录态导入保险库；
  - 点击「+ 添加账号」自动备份并隔离主会话、打开官方登录页并轮询登录结果，扫码成功后自动加密落库并无缝还原主浏览器登录态。

## 支持平台（20 个扩展渠道）

| 分组       | 平台                                                                                                                                                              | 执行引擎                            |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 内容大站   | 知乎专栏 (`zhihu`)、哔哩哔哩专栏 (`bilibili`)                                                                                                                     | Web API 直写（MV3 DNR 同源 Header） |
| 内容大站   | 小红书 (`xiaohongshu`)、今日头条 (`toutiao`)、微信公众号网页版 (`weixin-web`)、微博头条文章 (`weibo`)、抖音图文 (`douyin`)、百家号 (`baijiahao`)、搜狐号 (`sohu`) | 创作者编辑器注入                    |
| 技术社区   | 稀土掘金 (`juejin`)、简书 (`jianshu`)、博客园 (`cnblogs`)                                                                                                         | Web API 直写（MV3 DNR 同源 Header） |
| 技术社区   | CSDN (`csdn`)、思否 SegmentFault (`segmentfault`)、开源中国 (`oschina`)                                                                                           | Markdown 编辑器注入                 |
| 垂类与海外 | 豆瓣日记 (`douban`)、雪球专栏 (`xueqiu`)、微信视频号图文 (`weixin-channels`)、Medium (`medium`)、Substack (`substack`)                                            | 创作者 / 海外编辑器注入             |

## 开发与构建

```bash
# 本地开发（自动拉起浏览器并开启 HMR）
pnpm run dev:extension

# 构建 Chrome / Edge MV3 扩展包（产物位于 apps/extension/.output/chrome-mv3）
pnpm run build:extension

# 打包可分发的 .zip 文件
pnpm run zip:extension

# 构建 Firefox 版本
pnpm --filter @trendpublish/extension build:firefox
```

## 安装、配对与接入步骤

### 方式一：Chrome Web Store 一键安装（推荐，无需开发环境）

1. 前往 [Chrome Web Store 安装 TrendPublish Companion](https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo)（Chrome、Ego Browser、Edge 均支持直接安装），并将插件图标固定到工具栏；
2. 在 TrendPublish Dashboard 的 **设置 → 连接 → 发布扩展与网关** 新建「官方浏览器扩展（Chrome / Edge）」连接（或使用一键配对），设置节点名与高强度配对令牌（Pairing Token）；
3. 点击工具栏上的 TrendPublish 图标打开侧边栏工作台，在「设置」页填入服务地址（CLI 默认 `http://127.0.0.1:53683`，Docker/源码默认 `http://127.0.0.1:8000`）与同一配对令牌，点击「测试连接」并保存；
4. 切换到侧边栏「平台」页，点击 **导入当前** 或 **+ 添加账号** 将平台账号加密存入本机保险库，随后在 Dashboard **发布 → 发布账号** 中即可下拉一键绑定指定隔离账号。

### 方式二：离线扩展包侧载（备选：离线环境 / 开发者）

1. 直接下载 [官方离线扩展压缩包（extension.zip）](https://becomeopc.com/trendpublish/downloads/extension.zip) 并解压到本地固定目录；
2. 打开 Chrome 的 `chrome://extensions/`（或 Edge 的 `edge://extensions/`、Ego Browser 扩展管理），开启右上角「开发者模式」；
3. 点击「加载已解压的扩展程序」，选择刚才解压出来的目录（内含 `manifest.json`），并将插件图标固定到工具栏；后续配对与多账号入库步骤同方式一。

### 方式三：从源码本地构建

1. 在仓库根目录执行 `pnpm install && pnpm run build:extension`；
2. 加载 `apps/extension/.output/chrome-mv3` 目录，后续配对与多账号入库步骤同上。
