# TrendPublish Companion — 浏览器商店上架材料包

本目录存放 **TrendPublish Companion**（Manifest V3）上架 **Microsoft Edge Add-ons**（国内直连，优先提交）与 **Chrome Web Store**（全球主渠道）所需的全部审核资料与清单。

## 1. 上架前构建与产物检查

```bash
pnpm --filter @trendpublish/extension typecheck
pnpm --filter @trendpublish/extension test
pnpm --filter @trendpublish/extension build
pnpm --filter @trendpublish/extension zip
```

产物位于 `apps/extension/.output/`：

- `trendpublish-extension-*-chrome.zip`（同时适用于 Chrome Web Store 与 Microsoft Edge Add-ons）

## 2. 商店元数据与关键 URL

| 字段                  | 值                                                             |
| --------------------- | -------------------------------------------------------------- |
| 扩展名称              | `TrendPublish Companion`                                       |
| 主页 URL              | `https://becomeopc.com/trendpublish`                           |
| 支持 / 文档 URL（EN） | `https://becomeopc.com/trendpublish/docs/browser-extension`    |
| 支持 / 文档 URL（ZH） | `https://becomeopc.com/trendpublish/zh/docs/browser-extension` |
| 隐私政策 URL（EN）    | `https://becomeopc.com/privacy#trendpublish-extension`         |
| 隐私政策 URL（ZH）    | `https://becomeopc.com/zh/privacy#trendpublish-extension`      |
| 离线直连备份包        | `https://becomeopc.com/trendpublish/downloads/extension.zip`   |
| 分类                  | Productivity（效率工具）                                       |

详细中英文文案见 [listings.md](./listings.md)，逐项权限说明见 [permissions-justification.md](./permissions-justification.md)。

## 3. 审核员 60 秒演示录屏脚本（Chrome Web Store / Edge 审核建议附带）

录制一段 1080p、60 秒以内的无声或英文字幕录屏，直接展示核心单一用途与安全边界：

1. **00:00 – 00:12**：打开本地 TrendPublish Dashboard（`http://127.0.0.1:53683/dashboard/`），展示已配对的扩展节点。
2. **00:12 – 00:25**：点击工具栏扩展图标打开 Side Panel，展示「设置」页（服务地址指向本地 `127.0.0.1:53683`）与「平台」页本地加密账号保险库说明（AES-GCM-256，Cookie 绝不离机）。
3. **00:25 – 00:42**：展示在本地 Dashboard 触发一次「知乎 / 掘金草稿同步」→ 侧边栏「队列」自动出现待发草稿 → 点击「推入草稿箱」→ 进度条走到 100% 并弹出桌面通知。
4. **00:42 – 00:52**：点击历史记录中的「打开」按钮，跳转到目标平台真实草稿箱，确认文章与配图已以**草稿状态**安全写入。
5. **00:52 – 01:00**：在任意技术文章网页点击侧边栏顶部「剪藏入源」按钮，展示浏览器弹出该站点的动态权限确认弹窗，确认后正文剪藏进本地 TrendPublish 数据源。

## 4. 商店截图清单（1280 × 800 PNG，共 5 张）

1. **主工作台侧边栏（队列视图）**：展示 Draft-First 草稿同步队列与实时进度条。
2. **20 平台本地加密保险库**：展示「本地加密账号保险库 · AES-GCM-256 绝不上传服务端」横幅与平台就绪状态。
3. **一键网页剪藏**：展示阅读文章时一键剪藏入源的流程与动态站点授权提示。
4. **多账号防串号隔离与历史回执**：展示历史记录直达草稿箱与 `platformUserId` 防串号校验徽章。
5. **本地自托管隐私架构图**：清晰标注 `User Browser (AES-GCM Vault) <-> Self-Hosted TrendPublish` 无第三方云端中转。

## 5. 双商店提交流程提示

1. **Microsoft Edge Add-ons**（Partner Center）：
   - 免费注册，通常 1–3 天过审，中国大陆网络无需代理即可直接一键安装；
   - 将审核说明直接复制自 `permissions-justification.md`；
   - 过审后将商店链接回填到 `becomeopc` 仓库的 `EDGE_STORE_URL` 常量。
2. **Chrome Web Store**：
   - 在 **Privacy practices** 中如实勾选不向第三方出售/共享数据，仅在用户主动配置时与用户自托管服务端通信；
   - 在 **Justification** 栏按 `permissions-justification.md` 逐条填写；
   - 过审后将商店链接回填到 `becomeopc` 仓库的 `CHROME_STORE_URL` 常量。
