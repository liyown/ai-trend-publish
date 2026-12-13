import { defineMessages } from "../define.ts";

export const panelMessages = defineMessages(
  {
    // Shared UI helpers
    "ui.time.never": "从未",
    "ui.time.justNow": "刚刚",

    // Popup
    "popup.pairHint": "本地工作台点「一键配对」即可自动连接",
    "popup.online": "在线",
    "popup.disconnected": "未连接",
    "popup.stat.pending": "待同步草稿",
    "popup.stat.ready": "已就绪平台",
    "popup.stat.accounts": "隔离账号",
    "popup.openSidepanel": "打开侧边栏工作台",
    "popup.refresh": "立即刷新",
    "popup.pairingSettings": "配对设置",
    "popup.docs": "使用文档与多账号隔离教程",

    // Options page
    "options.subtitle": "官方多平台发布伴侣设置与配对中心",
    "options.pairedOnline": "已配对在线",
    "options.disconnected": "未连接",
    "options.dismissError": "关闭错误提示",
    "options.dismissNotice": "关闭通知",

    // Side panel: platform filters and tabs
    "sp.filter.all": "全部",
    "sp.filter.ready": "已就绪",
    "sp.filter.content": "内容大站",
    "sp.filter.tech": "技术社区",
    "sp.filter.global": "垂类与海外",
    "sp.tab.queue": "队列",
    "sp.tab.platforms": "平台",
    "sp.tab.history": "历史",
    "sp.tab.settings": "设置",
    "sp.nav": "发布伴侣导航",

    // Side panel: header
    "sp.connected": "已连接",
    "sp.offline": "离线",
    "sp.notPaired": "未配对",
    "sp.subtitle.node.one": "{node} · {count} 账号 · {time}",
    "sp.subtitle.node.other": "{node} · {count} 账号 · {time}",
    "sp.subtitle.default": "官方多平台发布伴侣",
    "sp.clip.aria": "剪藏当前网页",
    "sp.clip.title": "一键剪藏当前浏览网页推入 TrendPublish 数据源",
    "sp.clip.noPermission": "未获得当前页面剪藏权限",
    "sp.dashboard.aria": "打开控制台",
    "sp.dashboard.title": "打开 TrendPublish 控制台",
    "sp.sync": "同步",

    // Side panel: banners
    "sp.login.waiting": "等待 {name} 扫码登录…",
    "sp.login.cancel": "取消",
    "sp.login.hint":
      "请在弹出的登录标签页中完成登录。成功后会自动加密存入本机保险库，并立即还原你原本的主浏览器会话。",
    "sp.exec.syncing": "正在同步：{title}",

    // Side panel: queue tab
    "sp.queue.pair.title": "先完成服务端配对",
    "sp.queue.pair.desc":
      "在 TrendPublish 本地控制台点「一键配对浏览器扩展」即可自动完成配对；也可到「设置」页粘贴 60 秒配对码或手动填写配对令牌。",
    "sp.queue.pair.action": "前往配对设置",
    "sp.queue.import.title": "已配对成功，下一步导入已登录平台",
    "sp.queue.import.desc":
      "点击下方按钮即可快速预筛当前浏览器已登录的 20 个内容平台，加密存入本机 AES-GCM-256 保险库并自动绑定至工作台。",
    "sp.queue.import.scanning": "正在扫描并导入…",
    "sp.queue.import.action": "一键导入已登录平台",
    "sp.queue.import.viewAll": "查看全部 20 平台",
    "sp.queue.empty.title": "当前没有待同步任务",
    "sp.queue.empty.desc":
      "在 TrendPublish 中向知乎、掘金、小红书、B站、公众号网页版等 20 个扩展渠道发布后，任务会自动出现在这里。",
    "sp.queue.empty.refresh": "刷新队列",
    "sp.queue.pendingTitle": "待同步到草稿箱（{count}）",
    "sp.queue.runAll": "全部推入草稿箱",

    // Side panel: platforms tab
    "sp.vault.title.one": "本地加密账号保险库 · {count} 个隔离账号",
    "sp.vault.title.other": "本地加密账号保险库 · {count} 个隔离账号",
    "sp.vault.desc":
      "Cookie 仅以 AES-GCM-256 加密存在本机，绝不上传服务端；发布前强制校验账号身份防串号。",
    "sp.vault.scanning": "正在扫描并加密导入…",
    "sp.vault.importAll": "一键导入全部已登录平台",
    "sp.vault.checkOnly": "仅检测",
    "sp.search.placeholder": "搜索 20 个平台（如：知乎、B站、公众号、Medium）",
    "sp.search.empty.title": "没有匹配的平台",
    "sp.search.empty.desc": "换个关键词，或切回「全部」查看全部 20 个已支持的发布平台。",

    // Side panel: history tab
    "sp.history.empty.title": "暂无同步历史",
    "sp.history.empty.desc": "完成草稿同步后，这里会保留最近 100 条执行记录与直达草稿箱链接。",
    "sp.history.recent": "最近记录（{count}）",
    "sp.history.clear": "清空",
    "sp.history.written": "草稿已写入",
    "sp.history.failed": "同步失败",
    "sp.history.mismatch": "防串号拦截",
    "sp.history.open": "打开",

    // Side panel: platform card
    "sp.platform.tier.experimental": "实验性",
    "sp.platform.sessionOn": "主会话 · {username}",
    "sp.platform.sessionOff": "主会话未登录",
    "sp.platform.slots.one": "{count} 隔离账号",
    "sp.platform.slots.other": "{count} 隔离账号",
    "sp.slot.active": "有效",
    "sp.slot.expired": "已过期",
    "sp.slot.verifiedAt": "校验于 {time}",
    "sp.slot.relogin": "重登",
    "sp.slot.remove": "移除槽位",
    "sp.platform.highRisk":
      "{name}属于高风控平台：已启用发前账号 ID 防串号校验；若进行大规模矩阵运营，建议配合独立 Chrome Profile 配对多扩展节点以彻底隔离浏览器指纹。",
    "sp.platform.checkedAt": "检测于 {time}",
    "sp.platform.check": "检测",
    "sp.platform.importCurrent": "导入当前",
    "sp.platform.addAccount": "添加账号",
    "sp.platform.draftBox": "草稿箱",
    "sp.platform.website": "官网",

    // Side panel: delivery card
    "sp.delivery.draftFirst": "草稿优先",
    "sp.delivery.publish": "发布",
    "sp.delivery.images.one": "{count} 张图",
    "sp.delivery.images.other": "{count} 张图",
    "sp.delivery.hidePreview": "收起预览",
    "sp.delivery.showPreview": "预览正文",
    "sp.delivery.sync": "同步到草稿箱",
  },
  {
    "ui.time.never": "Never",
    "ui.time.justNow": "Just now",

    "popup.pairHint": 'Click "One-click pair" in your local workspace to connect automatically',
    "popup.online": "Online",
    "popup.disconnected": "Not connected",
    "popup.stat.pending": "Drafts pending sync",
    "popup.stat.ready": "Ready platforms",
    "popup.stat.accounts": "Isolated accounts",
    "popup.openSidepanel": "Open side panel workspace",
    "popup.refresh": "Refresh now",
    "popup.pairingSettings": "Pairing settings",
    "popup.docs": "Docs and multi-account isolation guide",

    "options.subtitle": "Settings and pairing for the official multi-platform publishing Companion",
    "options.pairedOnline": "Paired and online",
    "options.disconnected": "Not connected",
    "options.dismissError": "Dismiss error",
    "options.dismissNotice": "Dismiss notification",

    "sp.filter.all": "All",
    "sp.filter.ready": "Ready",
    "sp.filter.content": "Content sites",
    "sp.filter.tech": "Tech communities",
    "sp.filter.global": "Niche & global",
    "sp.tab.queue": "Queue",
    "sp.tab.platforms": "Platforms",
    "sp.tab.history": "History",
    "sp.tab.settings": "Settings",
    "sp.nav": "Companion navigation",

    "sp.connected": "Connected",
    "sp.offline": "Offline",
    "sp.notPaired": "Not paired",
    "sp.subtitle.node.one": "{node} · {count} account · {time}",
    "sp.subtitle.node.other": "{node} · {count} accounts · {time}",
    "sp.subtitle.default": "Official multi-platform publishing Companion",
    "sp.clip.aria": "Clip current page",
    "sp.clip.title": "Clip the page you are viewing into your TrendPublish sources in one click",
    "sp.clip.noPermission": "Permission to clip the current page was not granted",
    "sp.dashboard.aria": "Open Dashboard",
    "sp.dashboard.title": "Open the TrendPublish Dashboard",
    "sp.sync": "Sync",

    "sp.login.waiting": "Waiting for {name} QR code login…",
    "sp.login.cancel": "Cancel",
    "sp.login.hint":
      "Complete the login in the tab that just opened. On success, it is encrypted into the local vault automatically and your main browser session is restored right away.",
    "sp.exec.syncing": "Syncing: {title}",

    "sp.queue.pair.title": "Finish server pairing first",
    "sp.queue.pair.desc":
      'In your local TrendPublish Dashboard, click "One-click pair browser extension" to pair automatically. You can also paste a 60-second pairing code or enter the pairing token manually on the Settings tab.',
    "sp.queue.pair.action": "Go to pairing settings",
    "sp.queue.import.title": "Paired. Next, import your logged-in platforms",
    "sp.queue.import.desc":
      "Click the button below to quickly pre-screen the 20 content platforms you are logged in to in this browser, encrypt them into the local AES-GCM-256 vault, and bind them to your workspace automatically.",
    "sp.queue.import.scanning": "Scanning and importing…",
    "sp.queue.import.action": "Import logged-in platforms",
    "sp.queue.import.viewAll": "View all 20 platforms",
    "sp.queue.empty.title": "No tasks pending sync",
    "sp.queue.empty.desc":
      "After you publish from TrendPublish to any of the 20 extension channels (Zhihu, Juejin, Xiaohongshu, Bilibili, WeChat Official Accounts web, and more), tasks appear here automatically.",
    "sp.queue.empty.refresh": "Refresh queue",
    "sp.queue.pendingTitle": "Pending sync to draft box ({count})",
    "sp.queue.runAll": "Push all to draft box",

    "sp.vault.title.one": "Local encrypted account vault · {count} isolated account",
    "sp.vault.title.other": "Local encrypted account vault · {count} isolated accounts",
    "sp.vault.desc":
      "Cookies are stored on this device only, encrypted with AES-GCM-256, and never uploaded to the server. Account identity is verified before every publish (account-mismatch protection).",
    "sp.vault.scanning": "Scanning and encrypting…",
    "sp.vault.importAll": "Import all logged-in platforms",
    "sp.vault.checkOnly": "Check only",
    "sp.search.placeholder": "Search 20 platforms (e.g. Zhihu, Bilibili, WeChat, Medium)",
    "sp.search.empty.title": "No matching platforms",
    "sp.search.empty.desc":
      'Try another keyword, or switch back to "All" to see all 20 supported publishing platforms.',

    "sp.history.empty.title": "No sync history yet",
    "sp.history.empty.desc":
      "After a draft sync completes, the latest 100 runs and direct links to the draft box are kept here.",
    "sp.history.recent": "Recent runs ({count})",
    "sp.history.clear": "Clear",
    "sp.history.written": "Draft saved",
    "sp.history.failed": "Sync failed",
    "sp.history.mismatch": "Blocked by account-mismatch protection",
    "sp.history.open": "Open",

    "sp.platform.tier.experimental": "Experimental",
    "sp.platform.sessionOn": "Main session · {username}",
    "sp.platform.sessionOff": "Main session not logged in",
    "sp.platform.slots.one": "{count} isolated account",
    "sp.platform.slots.other": "{count} isolated accounts",
    "sp.slot.active": "Active",
    "sp.slot.expired": "Expired",
    "sp.slot.verifiedAt": "Verified {time}",
    "sp.slot.relogin": "Re-login",
    "sp.slot.remove": "Remove account slot",
    "sp.platform.highRisk":
      "{name} is a high-risk platform: account-mismatch protection checks the account ID before every publish. For large-scale multi-account operations, pair multiple extension nodes with separate Chrome Profiles to fully isolate browser fingerprints.",
    "sp.platform.checkedAt": "Checked {time}",
    "sp.platform.check": "Check",
    "sp.platform.importCurrent": "Import current",
    "sp.platform.addAccount": "Add account",
    "sp.platform.draftBox": "Draft box",
    "sp.platform.website": "Website",

    "sp.delivery.draftFirst": "Draft-first",
    "sp.delivery.publish": "Publish",
    "sp.delivery.images.one": "{count} image",
    "sp.delivery.images.other": "{count} images",
    "sp.delivery.hidePreview": "Hide preview",
    "sp.delivery.showPreview": "Preview content",
    "sp.delivery.sync": "Sync to draft box",
  },
);
