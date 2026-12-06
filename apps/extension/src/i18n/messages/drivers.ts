import { defineMessages } from "../define.ts";

export const driverMessages = defineMessages(
  {
    // Engine labels shared by several platforms.
    "drv.engine.webApi": "Web API 直写",
    "drv.engine.creatorEditor": "创作者编辑器注入",
    "drv.engine.markdownEditor": "Markdown 编辑器注入",
    "drv.engine.weixinEditor": "公众平台编辑器注入",
    "drv.engine.overseasEditor": "海外编辑器注入",

    // Shared editor-inject factory.
    "drv.editor.verify": "校验{platform}登录态…",
    "drv.editor.notLoggedIn": "未检测到{platform}登录态，请先在扩展中引导登录或打开平台完成登录",
    "drv.editor.assets": "准备{platform}配图资产…",
    "drv.editor.openEditor": "打开{platform}创作者编辑器…",
    "drv.editor.inject": "注入标题与正文至{platform}…",
    "drv.editor.loginRedirect": "目标平台跳转到了登录页",
    "drv.editor.titleNotFound": "未找到目标平台标题输入框（请确认已登录或页面未改版）",
    "drv.editor.bodyNotFound": "未找到目标平台正文编辑器",
    "drv.editor.injectFailed": "{platform}编辑器注入失败",
    "drv.editor.done": "已注入{platform}草稿",
    "drv.editor.result": "已将内容注入{platform}编辑器并触发草稿保存",
    "drv.editor.sessionChanged": "浏览器中的登录账号已变化，已停止同步。请重新登录目标账号后重试。",
    "drv.editor.sessionCheckFailed": "校验{platform}登录态时发生网络异常，请稍后重试。",
    "drv.editor.unexpectedDraft": "编辑页打开了已有草稿，已停止同步以保护该草稿。",
    "drv.editor.recoveryExhausted":
      "编辑页多次跳转或刷新，同步已停止。请确认公众号编辑页可以正常打开后重试。",
    "drv.editor.imageUploadUnconfirmed":
      "图片尚未完成转存到微信公众号，草稿保存已暂停。请检查正文图片后重试。",
    "drv.editor.saveNotReady": "正文或草稿保存按钮尚未就绪，请检查编辑页后重试。",
    "drv.editor.saveChecking": "正在保存草稿并核验结果…",
    "drv.editor.saveUnconfirmed":
      "无法确认微信公众号是否已保存草稿。为避免重复创建，请先在公众号草稿箱核对。",
    "drv.editor.saveVerified": "已确认草稿保存到{platform}草稿箱",
    "drv.editor.filled": "已将内容填入{platform}编辑器",

    // Zhihu
    "drv.zhihu.name": "知乎专栏",
    "drv.zhihu.shortName": "知乎",
    "drv.zhihu.description": "复用本机知乎登录态，自动转存图片并写入知乎专栏草稿箱。",
    "drv.zhihu.verify": "校验知乎登录态…",
    "drv.zhihu.notLoggedIn": "未检测到知乎登录状态，请先在浏览器登录知乎",
    "drv.zhihu.upload": "上传图片到知乎图床 ({current}/{total})…",
    "drv.zhihu.createDraft": "创建知乎专栏草稿…",
    "drv.zhihu.sessionExpired": "知乎登录态已失效或触发安全验证，请刷新知乎页面",
    "drv.zhihu.draftHttp": "知乎草稿接口返回 HTTP {status}",
    "drv.zhihu.noDraftId": "知乎未返回有效的草稿 ID",
    "drv.zhihu.done": "已写入知乎专栏草稿箱",
    "drv.zhihu.result": "已写入知乎专栏草稿箱，可在知乎编辑器核对排版后发布",

    // Juejin
    "drv.juejin.name": "稀土掘金",
    "drv.juejin.shortName": "掘金",
    "drv.juejin.description": "复用本机掘金登录态，原生写入 Markdown 与配图至掘金草稿箱。",
    "drv.juejin.verify": "校验掘金登录态…",
    "drv.juejin.notLoggedIn": "未检测到掘金登录状态，请先在浏览器登录掘金",
    "drv.juejin.upload": "上传图片 ({current}/{total})…",
    "drv.juejin.createDraft": "创建掘金草稿…",
    "drv.juejin.draftHttp": "掘金草稿接口返回 HTTP {status}",
    "drv.juejin.noDraftId": "掘金未返回草稿 ID",
    "drv.juejin.done": "已写入掘金草稿箱",
    "drv.juejin.result": "已写入掘金草稿箱，可在编辑器中核对分类与标签后发布",

    // Xiaohongshu
    "drv.xiaohongshu.name": "小红书",
    "drv.xiaohongshu.shortName": "小红书",
    "drv.xiaohongshu.description":
      "自动适配 20 字短标题、分段文案与话题标签，通过创作者页面上传配图并暂存草稿。",
    "drv.xiaohongshu.verify": "校验小红书创作者登录态…",
    "drv.xiaohongshu.notLoggedIn":
      "未检测到小红书创作服务平台登录态，请先登录 creator.xiaohongshu.com",
    "drv.xiaohongshu.assets": "准备配图资产…",
    "drv.xiaohongshu.openEditor": "打开小红书图文发布页…",
    "drv.xiaohongshu.inject": "注入配图、短标题与笔记正文…",
    "drv.xiaohongshu.loginRedirect": "小红书页面跳转到登录页",
    "drv.xiaohongshu.titleNotFound":
      "未找到小红书标题输入框（请确认已上传至少一张封面图或页面结构未变更）",
    "drv.xiaohongshu.injectFailed": "小红书编辑器注入失败",
    "drv.xiaohongshu.done": "已注入小红书图文草稿",
    "drv.xiaohongshu.result": "已将配图、标题与正文填入小红书创作页并触发暂存草稿",

    // Toutiao
    "drv.toutiao.name": "今日头条",
    "drv.toutiao.shortName": "头条号",
    "drv.toutiao.description": "复用本机头条号登录态，将图文填充至头条号发布编辑器并保存草稿。",
    "drv.toutiao.verify": "校验头条号登录态…",
    "drv.toutiao.notLoggedIn": "未检测到头条号登录态，请先登录 mp.toutiao.com",
    "drv.toutiao.openEditor": "打开头条号图文编辑器…",
    "drv.toutiao.inject": "填充标题与图文正文并保存草稿…",
    "drv.toutiao.loginRedirect": "头条号页面跳转至登录页",
    "drv.toutiao.titleNotFound": "未找到头条号标题输入框",
    "drv.toutiao.injectFailed": "头条号编辑器注入失败",
    "drv.toutiao.done": "已填充头条号图文草稿",
    "drv.toutiao.result": "已将图文填入头条号编辑器并触发自动保存草稿",

    // CSDN
    "drv.csdn.description": "复用本机 CSDN 登录态，将标准 Markdown 注入 CSDN 编辑器并保存草稿。",
    "drv.csdn.verify": "校验 CSDN 登录态…",
    "drv.csdn.notLoggedIn": "未检测到 CSDN 登录态，请先登录 CSDN",
    "drv.csdn.openEditor": "打开 CSDN Markdown 编辑器…",
    "drv.csdn.inject": "注入 Markdown 正文并保存草稿…",
    "drv.csdn.loginRedirect": "CSDN 跳转到了登录页",
    "drv.csdn.titleNotFound": "未找到 CSDN 标题输入框",
    "drv.csdn.injectFailed": "CSDN 编辑器注入失败",
    "drv.csdn.done": "已保存 CSDN Markdown 草稿",
    "drv.csdn.result": "已将 Markdown 填入 CSDN 编辑器并触发保存草稿",

    // Bilibili
    "drv.bilibili.name": "哔哩哔哩专栏",
    "drv.bilibili.shortName": "B站专栏",
    "drv.bilibili.description": "复用本机 B 站登录态，自动上传配图并直写哔哩哔哩专栏草稿箱。",
    "drv.bilibili.verify": "校验 B 站登录态…",
    "drv.bilibili.notLoggedIn": "未检测到 B 站登录态，请先登录 bilibili.com",
    "drv.bilibili.noCsrf": "未读取到 B 站 CSRF 凭证（bili_jct），请刷新 B 站页面或重新登录",
    "drv.bilibili.upload": "上传配图到 B 站专栏 ({current}/{total})…",
    "drv.bilibili.createDraft": "写入 B 站专栏草稿…",
    "drv.bilibili.draftHttp": "B 站专栏草稿接口返回 HTTP {status}",
    "drv.bilibili.noDraftId": "B 站专栏未返回草稿 ID",
    "drv.bilibili.done": "已写入 B 站专栏草稿箱",
    "drv.bilibili.result": "已写入哔哩哔哩专栏草稿箱，可在创作中心选择分类并提交审核",

    // Jianshu
    "drv.jianshu.name": "简书",
    "drv.jianshu.shortName": "简书",
    "drv.jianshu.description": "复用本机简书登录态，直写 Markdown 文章至默认文集草稿箱。",
    "drv.jianshu.verify": "校验简书登录态…",
    "drv.jianshu.notLoggedIn": "未检测到简书登录态，请先登录 jianshu.com",
    "drv.jianshu.readNotebooks": "读取简书文集列表…",
    "drv.jianshu.notebooksHttp": "获取简书文集失败（HTTP {status}）",
    "drv.jianshu.noNotebook": "简书账号下未找到可用文集，请先在简书新建一个文集",
    "drv.jianshu.createDraft": "创建简书草稿文章…",
    "drv.jianshu.createHttp": "简书新建草稿失败（HTTP {status}）",
    "drv.jianshu.noDraftId": "简书未返回有效草稿 ID",
    "drv.jianshu.writeBody": "写入简书 Markdown 正文…",
    "drv.jianshu.updateHttp": "简书保存正文失败（HTTP {status}）",
    "drv.jianshu.done": "已写入简书草稿箱",
    "drv.jianshu.result": "已写入简书默认文集草稿箱",

    // Cnblogs
    "drv.cnblogs.name": "博客园",
    "drv.cnblogs.shortName": "博客园",
    "drv.cnblogs.description": "复用本机博客园登录态，原生写入 Markdown 随笔草稿至博客园后台。",
    "drv.cnblogs.verify": "校验博客园登录态…",
    "drv.cnblogs.notLoggedIn": "未检测到博客园登录态，请先登录 cnblogs.com",
    "drv.cnblogs.saveDraft": "保存博客园 Markdown 草稿…",
    "drv.cnblogs.sessionExpired": "博客园登录态已失效，请重新登录",
    "drv.cnblogs.saveHttp": "博客园保存草稿失败（HTTP {status}）",
    "drv.cnblogs.done": "已写入博客园草稿箱",
    "drv.cnblogs.result": "已写入博客园随笔草稿箱",

    // WeChat Official Account (web)
    "drv.weixinWeb.name": "微信公众号（网页版）",
    "drv.weixinWeb.shortName": "公众号网页",
    "drv.weixinWeb.description":
      "无需 AppSecret 或 IP 白名单，复用微信公众平台网页版扫码登录态注入草稿。",
    "drv.weixinWeb.fallbackName": "公众号创作者",
    "drv.weixinWeb.notFoundHint": "请先在微信公众平台扫码登录，并确保打开图文编辑页后重试",

    // Weibo
    "drv.weibo.name": "微博头条文章",
    "drv.weibo.shortName": "微博文章",
    "drv.weibo.description": "复用本机微博登录态，将长文与配图注入微博头条文章草稿箱。",
    "drv.weibo.fallbackName": "微博账号",

    // Douyin
    "drv.douyin.name": "抖音图文",
    "drv.douyin.shortName": "抖音图文",
    "drv.douyin.description": "自动适配抖音图文短文案与多图上传，暂存至抖音创作者中心草稿。",

    // Baijiahao
    "drv.baijiahao.name": "百家号",
    "drv.baijiahao.shortName": "百家号",
    "drv.baijiahao.description": "复用本机百度百家号登录态，将图文文章填入编辑器并存草稿。",

    // Sohu
    "drv.sohu.name": "搜狐号",
    "drv.sohu.shortName": "搜狐号",
    "drv.sohu.description": "复用本机搜狐号登录态，将富文本内容填入搜狐号图文草稿箱。",

    // SegmentFault
    "drv.segmentfault.name": "思否 SegmentFault",
    "drv.segmentfault.shortName": "思否",
    "drv.segmentfault.description":
      "复用本机 SegmentFault 登录态，注入标准 Markdown 至思否文章草稿。",

    // OSChina
    "drv.oschina.name": "开源中国 OSChina",
    "drv.oschina.shortName": "开源中国",
    "drv.oschina.description": "复用本机开源中国登录态，将技术 Markdown 注入 OSChina 博客草稿。",
    "drv.oschina.fallbackName": "OSChina 开发者",

    // Douban
    "drv.douban.name": "豆瓣日记",
    "drv.douban.shortName": "豆瓣日记",
    "drv.douban.description": "复用本机豆瓣登录态，将长文与配图填入豆瓣日记编辑器并自动保存草稿。",
    "drv.douban.fallbackName": "豆瓣用户",

    // Xueqiu
    "drv.xueqiu.name": "雪球专栏",
    "drv.xueqiu.shortName": "雪球专栏",
    "drv.xueqiu.description": "复用本机雪球登录态，将研报与深度观点注入雪球专栏草稿箱。",
    "drv.xueqiu.fallbackName": "雪球专栏作者",

    // WeChat Channels
    "drv.weixinChannels.name": "微信视频号图文",
    "drv.weixinChannels.shortName": "视频号图文",
    "drv.weixinChannels.description":
      "复用视频号助手登录态，自动上传图文配图并填充短标题与正文至草稿箱。",

    // Medium / Substack
    "drv.medium.description":
      "绕过已停止开放申请的 Medium Integration Token，直接复用浏览器登录态写入英文/双语草稿。",
    "drv.substack.description":
      "复用本机 Substack 登录态，将 Newsletter 富文本草稿同步至 Substack 编辑器。",
  },
  {
    "drv.engine.webApi": "Direct Web API write",
    "drv.engine.creatorEditor": "Creator editor injection",
    "drv.engine.markdownEditor": "Markdown editor injection",
    "drv.engine.weixinEditor": "Official Accounts editor injection",
    "drv.engine.overseasEditor": "Overseas editor injection",

    "drv.editor.verify": "Checking {platform} sign-in...",
    "drv.editor.notLoggedIn":
      "No {platform} sign-in detected. Sign in from the extension or open the platform and sign in first",
    "drv.editor.assets": "Preparing {platform} images...",
    "drv.editor.openEditor": "Opening the {platform} creator editor...",
    "drv.editor.inject": "Injecting title and body into {platform}...",
    "drv.editor.loginRedirect": "The target platform redirected to its sign-in page",
    "drv.editor.titleNotFound":
      "Could not find the title input on the target platform (make sure you are signed in and the page layout has not changed)",
    "drv.editor.bodyNotFound": "Could not find the body editor on the target platform",
    "drv.editor.injectFailed": "Failed to inject into the {platform} editor",
    "drv.editor.done": "Injected {platform} draft",
    "drv.editor.result": "Injected the content into the {platform} editor and triggered draft save",
    "drv.editor.sessionChanged":
      "The signed-in browser account changed. Sign in to the intended account before retrying.",
    "drv.editor.sessionCheckFailed":
      "Failed to verify {platform} sign-in due to a network error. Try again shortly.",
    "drv.editor.unexpectedDraft":
      "The editor opened an existing draft. Sync stopped to protect it.",
    "drv.editor.recoveryExhausted":
      "The editor repeatedly navigated or reloaded. Check that the editor opens normally before retrying.",
    "drv.editor.imageUploadUnconfirmed":
      "WeChat has not finished importing the images. Check the article images before retrying.",
    "drv.editor.saveNotReady":
      "The body or draft button was not ready. Check the editor before retrying.",
    "drv.editor.saveChecking": "Saving and verifying the draft...",
    "drv.editor.saveUnconfirmed":
      "We could not confirm whether WeChat saved the draft. Check the WeChat draft box to avoid creating a duplicate.",
    "drv.editor.saveVerified": "Verified that the draft was saved to the {platform} draft box",
    "drv.editor.filled": "Filled the {platform} editor",

    "drv.zhihu.name": "Zhihu",
    "drv.zhihu.shortName": "Zhihu",
    "drv.zhihu.description":
      "Reuses your local Zhihu sign-in, re-hosts images automatically, and writes to the Zhihu column draft box.",
    "drv.zhihu.verify": "Checking Zhihu sign-in...",
    "drv.zhihu.notLoggedIn": "Zhihu sign-in not detected. Sign in to Zhihu in your browser first",
    "drv.zhihu.upload": "Uploading images to Zhihu ({current}/{total})...",
    "drv.zhihu.createDraft": "Creating Zhihu column draft...",
    "drv.zhihu.sessionExpired":
      "Zhihu sign-in expired or a security check was triggered. Refresh the Zhihu page",
    "drv.zhihu.draftHttp": "Zhihu draft API returned HTTP {status}",
    "drv.zhihu.noDraftId": "Zhihu did not return a valid draft ID",
    "drv.zhihu.done": "Written to the Zhihu column draft box",
    "drv.zhihu.result":
      "Written to the Zhihu column draft box. Review the layout in the Zhihu editor before publishing",

    "drv.juejin.name": "Juejin",
    "drv.juejin.shortName": "Juejin",
    "drv.juejin.description":
      "Reuses your local Juejin sign-in and natively writes Markdown and images to the Juejin draft box.",
    "drv.juejin.verify": "Checking Juejin sign-in...",
    "drv.juejin.notLoggedIn":
      "Juejin sign-in not detected. Sign in to Juejin in your browser first",
    "drv.juejin.upload": "Uploading images ({current}/{total})...",
    "drv.juejin.createDraft": "Creating Juejin draft...",
    "drv.juejin.draftHttp": "Juejin draft API returned HTTP {status}",
    "drv.juejin.noDraftId": "Juejin did not return a draft ID",
    "drv.juejin.done": "Written to the Juejin draft box",
    "drv.juejin.result":
      "Written to the Juejin draft box. Check the category and tags in the editor before publishing",

    "drv.xiaohongshu.name": "Xiaohongshu (RED)",
    "drv.xiaohongshu.shortName": "Xiaohongshu",
    "drv.xiaohongshu.description":
      "Adapts to the 20-character short title, paragraphed copy and hashtags, uploads images through the creator page, and saves to drafts.",
    "drv.xiaohongshu.verify": "Checking Xiaohongshu creator sign-in...",
    "drv.xiaohongshu.notLoggedIn":
      "Xiaohongshu creator platform sign-in not detected. Sign in to creator.xiaohongshu.com first",
    "drv.xiaohongshu.assets": "Preparing images...",
    "drv.xiaohongshu.openEditor": "Opening the Xiaohongshu image post page...",
    "drv.xiaohongshu.inject": "Injecting images, short title and note body...",
    "drv.xiaohongshu.loginRedirect": "The Xiaohongshu page redirected to the sign-in page",
    "drv.xiaohongshu.titleNotFound":
      "Could not find the Xiaohongshu title input (make sure at least one cover image was uploaded and the page layout has not changed)",
    "drv.xiaohongshu.injectFailed": "Failed to inject into the Xiaohongshu editor",
    "drv.xiaohongshu.done": "Injected Xiaohongshu image post draft",
    "drv.xiaohongshu.result":
      "Filled the images, title and body into the Xiaohongshu creator page and triggered save to drafts",

    "drv.toutiao.name": "Toutiao",
    "drv.toutiao.shortName": "Toutiao",
    "drv.toutiao.description":
      "Reuses your local Toutiao sign-in, fills the post into the Toutiao editor, and saves a draft.",
    "drv.toutiao.verify": "Checking Toutiao sign-in...",
    "drv.toutiao.notLoggedIn": "Toutiao sign-in not detected. Sign in to mp.toutiao.com first",
    "drv.toutiao.openEditor": "Opening the Toutiao article editor...",
    "drv.toutiao.inject": "Filling in the title and body and saving a draft...",
    "drv.toutiao.loginRedirect": "The Toutiao page redirected to the sign-in page",
    "drv.toutiao.titleNotFound": "Could not find the Toutiao title input",
    "drv.toutiao.injectFailed": "Failed to inject into the Toutiao editor",
    "drv.toutiao.done": "Filled Toutiao article draft",
    "drv.toutiao.result":
      "Filled the article into the Toutiao editor and triggered auto-save as a draft",

    "drv.csdn.description":
      "Reuses your local CSDN sign-in, injects standard Markdown into the CSDN editor, and saves a draft.",
    "drv.csdn.verify": "Checking CSDN sign-in...",
    "drv.csdn.notLoggedIn": "CSDN sign-in not detected. Sign in to CSDN first",
    "drv.csdn.openEditor": "Opening the CSDN Markdown editor...",
    "drv.csdn.inject": "Injecting the Markdown body and saving a draft...",
    "drv.csdn.loginRedirect": "CSDN redirected to the sign-in page",
    "drv.csdn.titleNotFound": "Could not find the CSDN title input",
    "drv.csdn.injectFailed": "Failed to inject into the CSDN editor",
    "drv.csdn.done": "Saved CSDN Markdown draft",
    "drv.csdn.result": "Filled the Markdown into the CSDN editor and triggered draft save",

    "drv.bilibili.name": "Bilibili",
    "drv.bilibili.shortName": "Bilibili",
    "drv.bilibili.description":
      "Reuses your local Bilibili sign-in, uploads images automatically, and writes directly to the Bilibili column draft box.",
    "drv.bilibili.verify": "Checking Bilibili sign-in...",
    "drv.bilibili.notLoggedIn": "Bilibili sign-in not detected. Sign in to bilibili.com first",
    "drv.bilibili.noCsrf":
      "Could not read the Bilibili CSRF token (bili_jct). Refresh the Bilibili page or sign in again",
    "drv.bilibili.upload": "Uploading images to Bilibili columns ({current}/{total})...",
    "drv.bilibili.createDraft": "Writing Bilibili column draft...",
    "drv.bilibili.draftHttp": "Bilibili column draft API returned HTTP {status}",
    "drv.bilibili.noDraftId": "Bilibili columns did not return a draft ID",
    "drv.bilibili.done": "Written to the Bilibili column draft box",
    "drv.bilibili.result":
      "Written to the Bilibili column draft box. Choose a category and submit for review in the creator center",

    "drv.jianshu.name": "Jianshu",
    "drv.jianshu.shortName": "Jianshu",
    "drv.jianshu.description":
      "Reuses your local Jianshu sign-in and writes the Markdown article directly to the default notebook draft box.",
    "drv.jianshu.verify": "Checking Jianshu sign-in...",
    "drv.jianshu.notLoggedIn": "Jianshu sign-in not detected. Sign in to jianshu.com first",
    "drv.jianshu.readNotebooks": "Reading the Jianshu notebook list...",
    "drv.jianshu.notebooksHttp": "Failed to fetch Jianshu notebooks (HTTP {status})",
    "drv.jianshu.noNotebook":
      "No usable notebook found in your Jianshu account. Create a notebook in Jianshu first",
    "drv.jianshu.createDraft": "Creating Jianshu draft article...",
    "drv.jianshu.createHttp": "Failed to create the Jianshu draft (HTTP {status})",
    "drv.jianshu.noDraftId": "Jianshu did not return a valid draft ID",
    "drv.jianshu.writeBody": "Writing the Jianshu Markdown body...",
    "drv.jianshu.updateHttp": "Failed to save the Jianshu body (HTTP {status})",
    "drv.jianshu.done": "Written to the Jianshu draft box",
    "drv.jianshu.result": "Written to the Jianshu default notebook draft box",

    "drv.cnblogs.name": "Cnblogs",
    "drv.cnblogs.shortName": "Cnblogs",
    "drv.cnblogs.description":
      "Reuses your local Cnblogs sign-in and natively writes a Markdown post draft to the Cnblogs dashboard.",
    "drv.cnblogs.verify": "Checking Cnblogs sign-in...",
    "drv.cnblogs.notLoggedIn": "Cnblogs sign-in not detected. Sign in to cnblogs.com first",
    "drv.cnblogs.saveDraft": "Saving Cnblogs Markdown draft...",
    "drv.cnblogs.sessionExpired": "Cnblogs sign-in expired. Sign in again",
    "drv.cnblogs.saveHttp": "Failed to save the Cnblogs draft (HTTP {status})",
    "drv.cnblogs.done": "Written to the Cnblogs draft box",
    "drv.cnblogs.result": "Written to the Cnblogs post draft box",

    "drv.weixinWeb.name": "WeChat Official Account (web)",
    "drv.weixinWeb.shortName": "WeChat OA (web)",
    "drv.weixinWeb.description":
      "No AppSecret or IP allowlist needed: reuses the QR-code sign-in of the WeChat Official Accounts web platform to inject a draft.",
    "drv.weixinWeb.fallbackName": "Official Account creator",
    "drv.weixinWeb.notFoundHint":
      "Sign in to the WeChat Official Accounts Platform by QR code first, make sure the article editor page is open, then try again",

    "drv.weibo.name": "Weibo Articles",
    "drv.weibo.shortName": "Weibo",
    "drv.weibo.description":
      "Reuses your local Weibo sign-in and injects long-form text and images into the Weibo Headline Articles draft box.",
    "drv.weibo.fallbackName": "Weibo account",

    "drv.douyin.name": "Douyin Image Posts",
    "drv.douyin.shortName": "Douyin",
    "drv.douyin.description":
      "Adapts to Douyin's short image-post copy and multi-image upload, and saves to drafts in the Douyin creator center.",

    "drv.baijiahao.name": "Baijiahao",
    "drv.baijiahao.shortName": "Baijiahao",
    "drv.baijiahao.description":
      "Reuses your local Baidu Baijiahao sign-in, fills the article into the editor, and saves a draft.",

    "drv.sohu.name": "Sohu",
    "drv.sohu.shortName": "Sohu",
    "drv.sohu.description":
      "Reuses your local Sohu sign-in and fills rich-text content into the Sohu image-and-text draft box.",

    "drv.segmentfault.name": "SegmentFault",
    "drv.segmentfault.shortName": "SegmentFault",
    "drv.segmentfault.description":
      "Reuses your local SegmentFault sign-in and injects standard Markdown into a SegmentFault article draft.",

    "drv.oschina.name": "OSChina",
    "drv.oschina.shortName": "OSChina",
    "drv.oschina.description":
      "Reuses your local OSChina sign-in and injects technical Markdown into an OSChina blog draft.",
    "drv.oschina.fallbackName": "OSChina developer",

    "drv.douban.name": "Douban Notes",
    "drv.douban.shortName": "Douban",
    "drv.douban.description":
      "Reuses your local Douban sign-in, fills long-form text and images into the Douban note editor, and auto-saves a draft.",
    "drv.douban.fallbackName": "Douban user",

    "drv.xueqiu.name": "Xueqiu Columns",
    "drv.xueqiu.shortName": "Xueqiu",
    "drv.xueqiu.description":
      "Reuses your local Xueqiu sign-in and injects research reports and in-depth views into the Xueqiu column draft box.",
    "drv.xueqiu.fallbackName": "Xueqiu column author",

    "drv.weixinChannels.name": "WeChat Channels",
    "drv.weixinChannels.shortName": "WeChat Channels",
    "drv.weixinChannels.description":
      "Reuses your WeChat Channels Assistant sign-in, uploads the image-post images automatically, and fills the short title and body into the draft box.",

    "drv.medium.description":
      "Bypasses the Medium Integration Token (no longer open for applications) and writes English or bilingual drafts directly using your browser sign-in.",
    "drv.substack.description":
      "Reuses your local Substack sign-in and syncs the Newsletter rich-text draft into the Substack editor.",
  },
);
