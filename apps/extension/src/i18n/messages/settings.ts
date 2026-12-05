import { defineMessages } from "../define.ts";

export const settingsMessages = defineMessages(
  {
    "settings.quick.title": "60 秒配对码快速连接",
    "settings.quick.desc":
      "本地工作台（127.0.0.1 / localhost）可直接点击「一键配对浏览器扩展」自动完成； 若使用自托管域名，可在此粘贴控制台复制的 60 秒一次性配对码。",
    "settings.quick.placeholder": "粘贴 https://your-host|tp_pair_...",
    "settings.quick.pairing": "配对中…",
    "settings.quick.pair": "立即配对",
    "settings.quick.invalid": "配对码格式无效，请从 TrendPublish 控制台复制完整的 60 秒配对码。",
    "settings.quick.noPermission": "未授予连接该服务地址的权限，已取消配对。",

    "settings.server.title": "服务端配对",
    "settings.server.desc":
      "在 TrendPublish 后台「设置 → 连接 → 发布扩展与网关」新建官方浏览器扩展连接后，将服务地址与配对令牌粘贴到下方。",
    "settings.server.urlLabel": "TrendPublish 服务地址",
    "settings.server.urlPlaceholder": "http://127.0.0.1:53683 或 https://your-domain.com",
    "settings.token.label": "配对令牌（Pairing Token）",
    "settings.token.placeholder": "输入与后台一致的配对令牌",
    "settings.token.hide": "隐藏令牌",
    "settings.token.show": "显示令牌",

    "settings.test.success": "连接测试成功",
    "settings.test.testing": "测试中…",
    "settings.test.action": "测试连接",
    "settings.save.saved": "已保存",
    "settings.save.action": "保存并同步",

    "settings.policy.title": "同步与安全策略",
    "settings.draftFirst.label": "强制草稿优先（Draft-First）",
    "settings.draftFirst.desc":
      "始终仅推入各平台草稿箱，由你在编辑器人工复核后再发布，规避误发与风控。",
    "settings.autoSync.label": "后台自动拉取并同步",
    "settings.autoSync.desc":
      "定时检测服务端新任务并自动同步至草稿箱；关闭后需在队列手动点击执行。",
    "settings.notify.label": "桌面完成通知",
    "settings.notify.desc": "草稿同步成功或登录态过期时弹出系统通知提醒。",
    "settings.poll.label": "后台轮询周期",
    "settings.poll.15": "每 15 秒",
    "settings.poll.20": "每 20 秒（推荐）",
    "settings.poll.30": "每 30 秒",
    "settings.poll.60": "每 1 分钟",
    "settings.poll.180": "每 3 分钟",

    "settings.privacy": "所有登录态仅留存在本机浏览器，不上传至任何服务器。",
    "settings.exportDiagnostics": "导出诊断",
  },
  {
    "settings.quick.title": "Connect quickly with a 60-second pairing code",
    "settings.quick.desc":
      'For a local workspace (127.0.0.1 / localhost), just click "One-click pair browser extension" to pair automatically. If you use a self-hosted domain, paste the one-time 60-second pairing code copied from the Dashboard here.',
    "settings.quick.placeholder": "Paste https://your-host|tp_pair_...",
    "settings.quick.pairing": "Pairing…",
    "settings.quick.pair": "Pair now",
    "settings.quick.invalid":
      "Invalid pairing code format. Copy the full 60-second pairing code from the TrendPublish Dashboard.",
    "settings.quick.noPermission":
      "Permission to connect to that server address was not granted. Pairing canceled.",

    "settings.server.title": "Server pairing",
    "settings.server.desc":
      'In the TrendPublish admin, go to "Settings > Connections > Publishing extensions & gateway" and create an official browser extension connection, then paste the server URL and pairing token below.',
    "settings.server.urlLabel": "TrendPublish server URL",
    "settings.server.urlPlaceholder": "http://127.0.0.1:53683 or https://your-domain.com",
    "settings.token.label": "Pairing token",
    "settings.token.placeholder": "Enter the same pairing token as in the admin",
    "settings.token.hide": "Hide token",
    "settings.token.show": "Show token",

    "settings.test.success": "Connection test succeeded",
    "settings.test.testing": "Testing…",
    "settings.test.action": "Test connection",
    "settings.save.saved": "Saved",
    "settings.save.action": "Save and sync",

    "settings.policy.title": "Sync and security",
    "settings.draftFirst.label": "Force Draft-first",
    "settings.draftFirst.desc":
      "Always push to each platform's draft box only, so you review in the editor before publishing. Avoids accidental posts and risk-control flags.",
    "settings.autoSync.label": "Auto-fetch and sync in the background",
    "settings.autoSync.desc":
      "Periodically check the server for new tasks and sync them to the draft box automatically. When off, run tasks manually from the queue.",
    "settings.notify.label": "Desktop completion notifications",
    "settings.notify.desc":
      "Show a system notification when a draft sync succeeds or a login session expires.",
    "settings.poll.label": "Background polling interval",
    "settings.poll.15": "Every 15 seconds",
    "settings.poll.20": "Every 20 seconds (recommended)",
    "settings.poll.30": "Every 30 seconds",
    "settings.poll.60": "Every 1 minute",
    "settings.poll.180": "Every 3 minutes",

    "settings.privacy":
      "All login sessions stay in this browser on your device and are never uploaded to any server.",
    "settings.exportDiagnostics": "Export diagnostics",
  },
);
