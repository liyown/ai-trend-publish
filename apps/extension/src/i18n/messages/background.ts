import { defineMessages } from "../define.ts";

export const backgroundMessages = defineMessages(
  {
    "bg.pairedOneClick": "已完成一键配对：{nodeName}（服务端 v{serverVersion}）",
    "bg.connectionOk":
      "连接成功：{nodeName}（服务端 v{serverVersion}，当前待发 {pendingCount} 条）",
    "bg.importedAndBound":
      "已加密导入 {imported} 个已登录平台至本机保险库，并在工作台自动绑定 {bound} 个发布账号",
    "bg.imported": "已加密导入 {imported} 个已登录平台至本机保险库",
    "bg.vaultBound": "保险库已有 {total} 个账号，已在工作台自动补全绑定 {bound} 个发布账号",
    "bg.scanAllInVault": "扫描完成：已登录的 {skipped} 个平台均已在保险库中",
    "bg.scanNoneFound":
      "扫描完成：当前浏览器未检测到已登录的创作者平台，请先登录目标平台或点击「+ 添加账号」",
    "bg.unsupportedPlatform": "不支持的平台：{platform}",
    "bg.accountCaptured": "已加密导入{platform}账号「{username}」至本机隔离保险库",
    "bg.guidedLoginDone":
      "已完成{platform}账号「{username}」登录并加密存入保险库，主浏览器会话已还原",
    "bg.guidedLoginCancelled": "已取消引导登录",
    "bg.slotVerified": "账号「{username}」登录态有效，已自动续期快照",
    "bg.slotRemoved": "已从本机保险库移除该账号槽位",
    "bg.clippedToSource": "已剪藏《{title}》推入数据源「{sourceName}」，下次定时任务将自动消费",
    "bg.clippedToKb": "已剪藏《{title}》至知识库「{knowledgeBaseName}」",
    "bg.syncInFlight": "当前已有同步任务正在执行，请稍候完成",
    "bg.deliveryNotFound": "未找到对应的待发任务（可能已完成或被取消）",
    "bg.unsupportedChannel": "扩展暂不支持渠道：{channel}",
    "bg.progressClaim": "签收服务端任务…",
    "bg.assetNotFound": "未找到资产 {assetId}",
    "bg.progressReceipt": "回传发布回执…",
    "bg.notifySuccessTitle": "{platform}同步成功",
    "bg.notifySuccessBody": "《{title}》{message}",
    "bg.notifyFailureTitle": "{platform}同步失败",
    "bg.notifyFailureBody": "《{title}》：{message}",
    "bg.pairOriginCheckFailed": "配对来源校验失败，请在 TrendPublish 本地控制台重试",
    "bg.unauthorizedSender": "消息来源校验失败，已拒绝该请求",
  },
  {
    "bg.pairedOneClick": "Paired in one click: {nodeName} (server v{serverVersion})",
    "bg.connectionOk": "Connected: {nodeName} (server v{serverVersion}, {pendingCount} pending)",
    "bg.importedAndBound":
      "Encrypted and imported {imported} signed-in platform(s) into the local vault, and auto-bound {bound} publishing account(s) in your workspace",
    "bg.imported": "Encrypted and imported {imported} signed-in platform(s) into the local vault",
    "bg.vaultBound":
      "Vault already holds {total} account(s); auto-bound {bound} publishing account(s) in your workspace",
    "bg.scanAllInVault":
      "Scan complete: all {skipped} signed-in platform(s) are already in the vault",
    "bg.scanNoneFound":
      'Scan complete: no signed-in creator platforms detected. Sign in to a platform first or click "+ Add account"',
    "bg.unsupportedPlatform": "Unsupported platform: {platform}",
    "bg.accountCaptured":
      'Encrypted and imported {platform} account "{username}" into the local isolated vault',
    "bg.guidedLoginDone":
      'Signed in to {platform} account "{username}" and saved to the encrypted vault; primary browser session restored',
    "bg.guidedLoginCancelled": "Guided sign-in cancelled",
    "bg.slotVerified": 'Account "{username}" session is valid; snapshot refreshed',
    "bg.slotRemoved": "Account slot removed from the local vault",
    "bg.clippedToSource":
      'Clipped "{title}" to source "{sourceName}"; it will be picked up on the next scheduled run',
    "bg.clippedToKb": 'Clipped "{title}" to knowledge base "{knowledgeBaseName}"',
    "bg.syncInFlight": "Another sync task is already running. Please wait for it to finish",
    "bg.deliveryNotFound": "Pending sync task not found (it may have completed or been cancelled)",
    "bg.unsupportedChannel": "Channel not supported by the extension yet: {channel}",
    "bg.progressClaim": "Claiming task from server...",
    "bg.assetNotFound": "Asset not found: {assetId}",
    "bg.progressReceipt": "Reporting publish receipt...",
    "bg.notifySuccessTitle": "{platform} sync succeeded",
    "bg.notifySuccessBody": '"{title}" - {message}',
    "bg.notifyFailureTitle": "{platform} sync failed",
    "bg.notifyFailureBody": '"{title}": {message}',
    "bg.pairOriginCheckFailed":
      "Pairing origin check failed. Please retry from your local TrendPublish Dashboard",
    "bg.unauthorizedSender": "Message sender verification failed; request rejected",
  },
);
