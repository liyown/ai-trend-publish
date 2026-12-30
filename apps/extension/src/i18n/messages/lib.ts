import { defineMessages } from "../define.ts";

export const libMessages = defineMessages(
  {
    "lib.notLoggedIn": "当前浏览器尚未登录{platform}，请先登录或点击「+ 添加新账号」进行引导登录。",
    "lib.cookiesUnreadable":
      "未能读取到{platform}的会话 Cookie，请确认浏览器已授予扩展访问该站点的权限。",
    "lib.verifiedFallback": "已验证",
    "lib.loginInProgress": "当前已有正在进行的引导登录流程，请先完成或取消",
    "lib.loginTabFailed": "无法打开{platform}登录标签页",
    "lib.loginCancelled": "已取消{platform}引导登录",
    "lib.loginTimeout": "{platform}引导登录超时（3 分钟内未检测到登录成功）",
    "lib.noArticleContent": "未能从当前页面提取到有效正文内容",
    "lib.captureTabFailed": "未能创建后台采集标签页",
    "lib.switchToHttpTab": "请先切换到需要剪藏的网页标签页（仅支持 http/https 页面）",
    "lib.onlyHttpClip": "仅支持剪藏 http:// 或 https:// 网页，请先切换到目标网页标签页",
    "lib.permissionDenied":
      "未授予当前网页访问权限，已取消剪藏（点击剪藏并允许权限后即可提取正文）",
    "lib.permissionRequestFailed": "申请网页访问权限失败：{reason}",
    "lib.missingServerUrl": "缺少 TrendPublish 服务地址",
    "lib.missingTicket": "缺少一次性配对码",
    "lib.cannotReach": "无法连接到 TrendPublish 服务（{url}）：{reason}",
    "lib.pairExchangeFailed": "配对换取失败（HTTP {status}）",
    "lib.pairExchangeInvalid": "配对响应格式无效，已拒绝保存配对令牌",
    "lib.enterServerUrl": "请先填写 TrendPublish 服务地址",
    "lib.enterToken": "请先填写配对令牌（Pairing Token）",
    "lib.serverHttpError": "服务返回 HTTP {status}",
    "lib.pairVerifyFailed": "配对验证失败：{message}",
    "lib.platformTabFailed": "浏览器未能创建目标平台标签页",
    "lib.editorLoadTimeout": "目标平台编辑器页面加载超时",
    "lib.tabClosedEarly": "目标平台标签页在同步完成前被关闭",
    "lib.scriptNoResult": "页面脚本未返回执行结果",
    "lib.vaultLoggedInFallback": "已登录账号",
    "lib.vaultUnnamed": "未命名",
    "lib.vaultNotLoggedIn": "未检测到{platform}登录状态，请先在扩展中引导登录或打开平台完成登录",
    "lib.vaultAccountMismatch":
      "{platform}账号防串号校验失败：任务绑定账号 ID 为 {expectedId}（{expectedName}），但当前浏览器登录的是 {actual}，已中止发布。",
    "lib.vaultSlotNotFound":
      "本机保险库中未找到{platform}账号槽位（{slotId}），请先在扩展「平台 → 账号槽位」重新导入或登录。",
    "lib.vaultSwitchingSlot": "切换至{platform}隔离账号：{label}…",
    "lib.vaultVerifyingIdentity": "校验{label}账号身份（防串号）…",
    "lib.vaultSlotExpired": "{platform}账号「{label}」登录态已过期，请在扩展中点击「重新登录」。",
    "lib.vaultSlotMismatch":
      "{platform}防串号校验失败：槽位「{label}」期望账号 ID {expectedUid}，但恢复后检测到 {actual}，已安全中止并还原主会话。",
  },
  {
    "lib.notLoggedIn":
      'Not signed in to {platform} in this browser. Sign in first or click "+ Add account" for guided sign-in.',
    "lib.cookiesUnreadable":
      "Could not read session cookies for {platform}. Make sure the extension has site access permission.",
    "lib.verifiedFallback": "Verified",
    "lib.loginInProgress":
      "A guided sign-in flow is already in progress. Complete or cancel it first",
    "lib.loginTabFailed": "Failed to open sign-in tab for {platform}",
    "lib.loginCancelled": "Cancelled guided sign-in for {platform}",
    "lib.loginTimeout":
      "Guided sign-in for {platform} timed out (no sign-in detected within 3 min)",
    "lib.noArticleContent": "Could not extract valid article content from the current page",
    "lib.captureTabFailed": "Failed to create background capture tab",
    "lib.switchToHttpTab":
      "Switch to the web page tab you want to clip first (only http/https pages are supported)",
    "lib.onlyHttpClip":
      "Only http:// and https:// pages can be clipped. Switch to a web page tab first",
    "lib.permissionDenied":
      "Page access permission was not granted; clipping cancelled (click Clip and allow permission to extract content)",
    "lib.permissionRequestFailed": "Failed to request page access permission: {reason}",
    "lib.missingServerUrl": "Missing TrendPublish server URL",
    "lib.missingTicket": "Missing one-time pairing code",
    "lib.cannotReach": "Cannot reach TrendPublish server ({url}): {reason}",
    "lib.pairExchangeFailed": "Pairing code exchange failed (HTTP {status})",
    "lib.pairExchangeInvalid": "Invalid pairing response; refusing to save the pairing token",
    "lib.enterServerUrl": "Please enter the TrendPublish server URL first",
    "lib.enterToken": "Please enter the Pairing Token first",
    "lib.serverHttpError": "Server returned HTTP {status}",
    "lib.pairVerifyFailed": "Pairing verification failed: {message}",
    "lib.platformTabFailed": "Browser failed to create target platform tab",
    "lib.editorLoadTimeout": "Target platform editor page timed out while loading",
    "lib.tabClosedEarly": "Target platform tab was closed before sync completed",
    "lib.scriptNoResult": "Page script did not return a result",
    "lib.vaultLoggedInFallback": "Signed-in account",
    "lib.vaultUnnamed": "Unnamed",
    "lib.vaultNotLoggedIn":
      "No active {platform} session detected. Use guided sign-in in the extension or sign in on the platform first",
    "lib.vaultAccountMismatch":
      "{platform} account-mismatch protection triggered: task expects account ID {expectedId} ({expectedName}), but the browser is signed in as {actual}. Publish aborted.",
    "lib.vaultSlotNotFound":
      "{platform} account slot ({slotId}) not found in local vault. Re-import or sign in under Platforms in the extension.",
    "lib.vaultSwitchingSlot": "Switching to {platform} isolated account: {label}...",
    "lib.vaultVerifyingIdentity": "Verifying identity for {label} (account-mismatch protection)...",
    "lib.vaultSlotExpired":
      '{platform} account "{label}" session expired. Click "Re-login" in the extension.',
    "lib.vaultSlotMismatch":
      '{platform} account-mismatch protection triggered: slot "{label}" expected account ID {expectedUid}, but detected {actual}. Safely aborted and restored primary session.',
  },
);
