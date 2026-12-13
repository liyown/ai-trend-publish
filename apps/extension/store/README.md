# TrendPublish Companion — 浏览器商店上架材料包

本目录存放 **TrendPublish Companion**（Manifest V3）上架浏览器扩展商店所需的审核资料、元数据与维护清单。目前 **Chrome Web Store** 已正式上架（Chrome / Ego Browser / Edge 均可直接安装），**Microsoft Edge Add-ons** 暂未上架（无公开 listing）。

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

| 字段                       | 值                                                                                                                            |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 扩展名称                   | `TrendPublish Companion`                                                                                                      |
| Chrome Web Store（已上架） | `https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo`（v1.2.0，2026-12-06 更新） |
| Microsoft Edge Add-ons     | 未上架 / 无公开 listing（Edge 用户可直接从 Chrome Web Store 安装或使用离线 ZIP 备选）                                         |
| 主页 URL                   | `https://becomeopc.com/trendpublish`                                                                                          |
| 支持 / 文档 URL（EN）      | `https://becomeopc.com/trendpublish/docs/browser-extension`                                                                   |
| 支持 / 文档 URL（ZH）      | `https://becomeopc.com/trendpublish/zh/docs/browser-extension`                                                                |
| 隐私政策 URL（EN）         | `https://becomeopc.com/privacy#trendpublish-extension`                                                                        |
| 隐私政策 URL（ZH）         | `https://becomeopc.com/zh/privacy#trendpublish-extension`                                                                     |
| 离线直连备份包             | `https://becomeopc.com/trendpublish/downloads/extension.zip`                                                                  |
| 分类                       | Productivity（效率工具）                                                                                                      |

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

## 5. 各商店发布状态与提交流程提示

1. **Chrome Web Store**（主渠道，已上架）：
   - 公开页面：`https://chromewebstore.google.com/detail/trendpublish-companion/bchjgiadhmnjjhdnifelpbofoenhnkjo`（当前线上版本 `1.2.0`，2026-12-06 更新）；
   - Chrome、Ego Browser、Edge 均支持直接通过 Chrome Web Store 一键安装；
   - 后续版本提审时保持 **Privacy practices** 与 `permissions-justification.md` 一致。
2. **Microsoft Edge Add-ons**（Partner Center，未上架）：
   - 当前无公开 listing（2026-12-14 实查确认），请勿在文档或应用中填写未上架的 Edge 商店链接；
   - 如后续计划补充提交，审核说明可直接复用 `permissions-justification.md`。
