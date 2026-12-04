import { ExtensionPlatformId } from "@trendpublish/contracts";
import { createEditorInjectDriver } from "./editor-driver-factory.ts";
import type { PlatformDriver } from "./types.ts";

async function probeHtmlPageLoggedIn(
  fetcher: typeof fetch,
  url: string,
  options: {
    loginRedirectPattern: RegExp;
    userIdPattern?: RegExp;
    usernamePattern?: RegExp;
    profileUrl?: string;
    fallbackName: string;
  },
) {
  const response = await fetcher(url, {
    method: "GET",
    credentials: "include",
    redirect: "follow",
  });
  if (!response.ok || options.loginRedirectPattern.test(response.url)) {
    return { loggedIn: false };
  }
  const html = await response.text();
  if (options.loginRedirectPattern.test(html.slice(0, 1200))) {
    return { loggedIn: false };
  }
  const userId = options.userIdPattern?.exec(html)?.[1];
  const username = options.usernamePattern?.exec(html)?.[1]?.trim();
  if (options.userIdPattern && !userId && !username) {
    return { loggedIn: false };
  }
  return {
    loggedIn: true,
    ...(userId ? { platformUserId: userId } : {}),
    username: username || userId || options.fallbackName,
    ...(options.profileUrl ? { profileUrl: options.profileUrl } : {}),
  };
}

export const weixinWebDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.WeixinWeb,
    name: "微信公众号（网页版）",
    shortName: "公众号网页",
    category: "content",
    engine: "editor-inject",
    engineLabel: "公众平台编辑器注入",
    loginUrl: "https://mp.weixin.qq.com/",
    draftBoxUrl: "https://mp.weixin.qq.com/",
    editorUrl:
      "https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77",
    cookieDomains: ["mp.weixin.qq.com", "qq.com"],
    description: "无需 AppSecret 或 IP 白名单，复用微信公众平台网页版扫码登录态注入草稿。",
    accentColor: "#07C160",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://mp.weixin.qq.com/", {
      method: "GET",
      credentials: "include",
      redirect: "follow",
    });
    if (!response.ok) return { loggedIn: false };
    const tokenMatch = /[?&]token=(\d+)/.exec(response.url);
    const html = await response.text();
    const nickMatch = /nick_name\s*:\s*["']([^"']+)["']/.exec(html);
    const uinMatch =
      /user_name\s*:\s*["']([^"']+)["']/.exec(html) || /uin\s*:\s*["']?(\d+)["']?/.exec(html);
    if (!tokenMatch && !nickMatch) return { loggedIn: false };
    return {
      loggedIn: true,
      platformUserId: uinMatch?.[1] || tokenMatch?.[1] || nickMatch?.[1],
      username: nickMatch?.[1] || "公众号创作者",
      profileUrl: response.url,
    };
  },
  editor: {
    mode: "html",
    maxTitleLength: 64,
    loginUrlPattern: "mp\\.weixin\\.qq\\.com/?$",
    titleSelectors: [
      "#title",
      'input[placeholder*="请在这里输入标题"]',
      'textarea[placeholder*="请在这里输入标题"]',
    ],
    bodySelectors: [
      ".ProseMirror[contenteditable='true']",
      "#edui1_iframeholder [contenteditable='true']",
      "[contenteditable='true']",
    ],
    draftButtonPattern: "保存为草稿|保存草稿",
    notFoundHint: "请先在微信公众平台扫码登录，并确保打开图文编辑页后重试",
  },
});

export const weiboDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Weibo,
    name: "微博头条文章",
    shortName: "微博文章",
    category: "content",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://weibo.com/newlogin",
    draftBoxUrl: "https://card.weibo.com/article/v3/editor#/draft",
    editorUrl: "https://card.weibo.com/article/v3/editor#/draft",
    cookieDomains: ["weibo.com", "weibo.cn"],
    description: "复用本机微博登录态，将长文与配图注入微博头条文章草稿箱。",
    accentColor: "#E6162D",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://weibo.com/ajax/profile/info?custom=me", {
      method: "GET",
      credentials: "include",
    });
    if (response.ok) {
      const json = (await response.json().catch(() => ({}))) as {
        ok?: number;
        data?: { user?: { idstr?: string; screen_name?: string; profile_image_url?: string } };
      };
      if (json.ok === 1 && json.data?.user?.idstr) {
        return {
          loggedIn: true,
          platformUserId: json.data.user.idstr,
          username: json.data.user.screen_name || json.data.user.idstr,
          avatarUrl: json.data.user.profile_image_url,
          profileUrl: `https://weibo.com/u/${json.data.user.idstr}`,
        };
      }
    }
    return await probeHtmlPageLoggedIn(fetcher, "https://card.weibo.com/article/v3/editor#/draft", {
      loginRedirectPattern: /passport\.weibo|newlogin|login\.sina/i,
      userIdPattern: /"uid"\s*:\s*"?(\d+)"?/,
      usernamePattern: /"screen_name"\s*:\s*"([^"]+)"/,
      profileUrl: "https://weibo.com/",
      fallbackName: "微博账号",
    });
  },
  editor: {
    mode: "html",
    maxTitleLength: 32,
    loginUrlPattern: "passport\\.weibo|newlogin|login\\.sina",
    titleSelectors: ['textarea[placeholder*="请输入标题"]', 'input[placeholder*="请输入标题"]'],
    bodySelectors: [
      ".ProseMirror[contenteditable='true']",
      ".ql-editor",
      "[contenteditable='true']",
    ],
    draftButtonPattern: "保存草稿|存草稿",
  },
});

export const douyinDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Douyin,
    name: "抖音图文",
    shortName: "抖音图文",
    category: "content",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://creator.douyin.com/",
    draftBoxUrl: "https://creator.douyin.com/creator-micro/content/manage",
    editorUrl: "https://creator.douyin.com/creator-micro/content/post/image",
    cookieDomains: ["douyin.com"],
    highRiskMultiAccount: true,
    description: "自动适配抖音图文短文案与多图上传，暂存至抖音创作者中心草稿。",
    accentColor: "#111111",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://creator.douyin.com/web/api/media/user/info/", {
      method: "GET",
      credentials: "include",
    });
    if (!response.ok) return { loggedIn: false };
    const json = (await response.json().catch(() => ({}))) as {
      status_code?: number;
      user?: { uid?: string; nickname?: string; avatar_thumb?: { url_list?: string[] } };
    };
    if (json.status_code === 0 && json.user?.uid) {
      return {
        loggedIn: true,
        platformUserId: String(json.user.uid),
        username: json.user.nickname || String(json.user.uid),
        avatarUrl: json.user.avatar_thumb?.url_list?.[0],
        profileUrl: "https://creator.douyin.com/creator-micro/home",
      };
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "short-note",
    maxTitleLength: 30,
    loginUrlPattern: "creator\\.douyin\\.com/?$",
    uploadFiles: true,
    maxImages: 9,
    fileInputSelectors: ['input[type="file"][accept*="image"]', 'input[type="file"]'],
    titleSelectors: [
      'input[placeholder*="填写作品标题"]',
      'input[placeholder*="添加作品标题"]',
      'input[maxlength="30"]',
    ],
    bodySelectors: [
      ".zone-container[contenteditable='true']",
      "[contenteditable='true'][data-placeholder]",
      "[contenteditable='true']",
    ],
    draftButtonPattern: "暂存离开|存草稿|保存草稿",
  },
});

export const baijiahaoDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Baijiahao,
    name: "百家号",
    shortName: "百家号",
    category: "content",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://baijiahao.baidu.com/builder/theme/bjh/login",
    draftBoxUrl: "https://baijiahao.baidu.com/builder/rc/content",
    editorUrl: "https://baijiahao.baidu.com/builder/rc/edit?type=news",
    cookieDomains: ["baijiahao.baidu.com", "baidu.com"],
    description: "复用本机百度百家号登录态，将图文文章填入编辑器并存草稿。",
    accentColor: "#2932E1",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://baijiahao.baidu.com/builder/app/appinfo", {
      method: "GET",
      credentials: "include",
    });
    if (!response.ok) return { loggedIn: false };
    const json = (await response.json().catch(() => ({}))) as {
      errno?: number;
      data?: { user?: { app_id?: string | number; name?: string; avatar?: string } };
    };
    if (json.errno === 0 && json.data?.user?.app_id) {
      return {
        loggedIn: true,
        platformUserId: String(json.data.user.app_id),
        username: json.data.user.name || String(json.data.user.app_id),
        avatarUrl: json.data.user.avatar,
        profileUrl: "https://baijiahao.baidu.com/builder/rc/home",
      };
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "html",
    maxTitleLength: 64,
    loginUrlPattern: "/login|passport\\.baidu",
    titleSelectors: ['textarea[placeholder*="请输入标题"]', 'input[placeholder*="请输入标题"]'],
    bodySelectors: [
      ".ProseMirror[contenteditable='true']",
      "#ueditor_0",
      "[contenteditable='true']",
    ],
    draftButtonPattern: "存草稿|保存草稿",
  },
});

export const sohuDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Sohu,
    name: "搜狐号",
    shortName: "搜狐号",
    category: "content",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://mp.sohu.com/",
    draftBoxUrl: "https://mp.sohu.com/mpfe/v3/main/news/articlelist?contentStatus=0",
    editorUrl: "https://mp.sohu.com/mpfe/v3/main/news/addarticle",
    cookieDomains: ["sohu.com"],
    description: "复用本机搜狐号登录态，将富文本内容填入搜狐号图文草稿箱。",
    accentColor: "#F5B800",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://mp.sohu.com/mpbp/bp/account/info", {
      method: "GET",
      credentials: "include",
    });
    if (!response.ok) return { loggedIn: false };
    const json = (await response.json().catch(() => ({}))) as {
      code?: number;
      data?: { id?: string | number; nickName?: string; avatar?: string };
    };
    if ((json.code === 2000000 || json.code === 0) && json.data?.id) {
      return {
        loggedIn: true,
        platformUserId: String(json.data.id),
        username: json.data.nickName || String(json.data.id),
        avatarUrl: json.data.avatar,
        profileUrl: "https://mp.sohu.com/mpfe/v3/main/first/page",
      };
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "html",
    maxTitleLength: 72,
    loginUrlPattern: "mp\\.sohu\\.com/?$",
    titleSelectors: ['input[placeholder*="请输入标题"]', 'textarea[placeholder*="请输入标题"]'],
    bodySelectors: [".ql-editor[contenteditable='true']", "[contenteditable='true']"],
    draftButtonPattern: "存草稿|保存草稿",
  },
});

export const segmentfaultDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Segmentfault,
    name: "思否 SegmentFault",
    shortName: "思否",
    category: "tech",
    engine: "editor-inject",
    engineLabel: "Markdown 编辑器注入",
    loginUrl: "https://segmentfault.com/user/login",
    draftBoxUrl: "https://segmentfault.com/user/draft",
    editorUrl: "https://segmentfault.com/write?freshman=1",
    cookieDomains: ["segmentfault.com"],
    description: "复用本机 SegmentFault 登录态，注入标准 Markdown 至思否文章草稿。",
    accentColor: "#009A61",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://segmentfault.com/gateway/user/session", {
      method: "GET",
      credentials: "include",
    });
    if (response.ok) {
      const json = (await response.json().catch(() => ({}))) as {
        id?: string | number;
        slug?: string;
        name?: string;
        avatar_url?: string;
      };
      if (json.id || json.slug) {
        return {
          loggedIn: true,
          platformUserId: String(json.id ?? json.slug),
          username: json.name || String(json.slug || json.id),
          avatarUrl: json.avatar_url,
          ...(json.slug ? { profileUrl: `https://segmentfault.com/u/${json.slug}` } : {}),
        };
      }
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "markdown",
    maxTitleLength: 100,
    loginUrlPattern: "/user/login",
    titleSelectors: ['input[placeholder*="请输入标题"]', 'input[name="title"]'],
    bodySelectors: [".CodeMirror textarea", "textarea.markdown-editor", "[contenteditable='true']"],
    draftButtonPattern: "保存草稿|存草稿",
  },
});

export const oschinaDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Oschina,
    name: "开源中国 OSChina",
    shortName: "开源中国",
    category: "tech",
    engine: "editor-inject",
    engineLabel: "Markdown 编辑器注入",
    loginUrl: "https://www.oschina.net/home/login",
    draftBoxUrl: "https://my.oschina.net/u/drafts",
    editorUrl: "https://my.oschina.net/blog/write",
    cookieDomains: ["oschina.net"],
    description: "复用本机开源中国登录态，将技术 Markdown 注入 OSChina 博客草稿。",
    accentColor: "#21B351",
  },
  async probeSession(fetcher) {
    return await probeHtmlPageLoggedIn(
      fetcher,
      "https://www.oschina.net/action/user/get_login_user",
      {
        loginRedirectPattern: /home\/login/i,
        userIdPattern: /"id"\s*:\s*(\d+)/,
        usernamePattern: /"name"\s*:\s*"([^"]+)"/,
        profileUrl: "https://my.oschina.net/",
        fallbackName: "OSChina 开发者",
      },
    );
  },
  editor: {
    mode: "markdown",
    maxTitleLength: 100,
    loginUrlPattern: "home/login",
    titleSelectors: ['input[placeholder*="文章标题"]', 'input[name="title"]'],
    bodySelectors: [".CodeMirror textarea", "textarea", "[contenteditable='true']"],
    draftButtonPattern: "保存草稿|存为草稿",
  },
});

export const doubanDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Douban,
    name: "豆瓣日记",
    shortName: "豆瓣日记",
    category: "global",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://accounts.douban.com/passport/login",
    draftBoxUrl: "https://www.douban.com/mine/notes",
    editorUrl: "https://www.douban.com/note/create",
    cookieDomains: ["douban.com"],
    description: "复用本机豆瓣登录态，将长文与配图填入豆瓣日记编辑器并自动保存草稿。",
    accentColor: "#007722",
  },
  async probeSession(fetcher) {
    return await probeHtmlPageLoggedIn(fetcher, "https://www.douban.com/note/create", {
      loginRedirectPattern: /accounts\.douban\.com\/passport\/login/i,
      userIdPattern: /"uid"\s*:\s*"([^"]+)"/,
      usernamePattern: /"name"\s*:\s*"([^"]+)"/,
      profileUrl: "https://www.douban.com/mine/",
      fallbackName: "豆瓣用户",
    });
  },
  editor: {
    mode: "html",
    maxTitleLength: 100,
    loginUrlPattern: "accounts\\.douban\\.com",
    titleSelectors: [
      "textarea.note-editor-input",
      'input[placeholder*="添加标题"]',
      'textarea[placeholder*="添加标题"]',
    ],
    bodySelectors: [
      ".public-DraftEditor-content[contenteditable='true']",
      "[contenteditable='true']",
    ],
    draftButtonPattern: "保存草稿|保存",
  },
});

export const xueqiuDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Xueqiu,
    name: "雪球专栏",
    shortName: "雪球专栏",
    category: "global",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://xueqiu.com/",
    draftBoxUrl: "https://mp.xueqiu.com/drafts",
    editorUrl: "https://mp.xueqiu.com/writeV2",
    cookieDomains: ["xueqiu.com"],
    description: "复用本机雪球登录态，将研报与深度观点注入雪球专栏草稿箱。",
    accentColor: "#1453B8",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://xueqiu.com/statuses/user_timeline.json?count=1", {
      method: "GET",
      credentials: "include",
    });
    if (response.ok) {
      const json = (await response.json().catch(() => ({}))) as {
        statuses?: Array<{ user?: { id?: number; screen_name?: string } }>;
      };
      const user = json.statuses?.[0]?.user;
      if (user?.id) {
        return {
          loggedIn: true,
          platformUserId: String(user.id),
          username: user.screen_name || String(user.id),
          profileUrl: `https://xueqiu.com/u/${user.id}`,
        };
      }
    }
    return await probeHtmlPageLoggedIn(fetcher, "https://mp.xueqiu.com/writeV2", {
      loginRedirectPattern: /xueqiu\.com\/login/i,
      userIdPattern: /"id"\s*:\s*(\d+)/,
      usernamePattern: /"screen_name"\s*:\s*"([^"]+)"/,
      profileUrl: "https://xueqiu.com/",
      fallbackName: "雪球专栏作者",
    });
  },
  editor: {
    mode: "html",
    maxTitleLength: 60,
    loginUrlPattern: "/login",
    titleSelectors: ['textarea[placeholder*="请输入标题"]', 'input[placeholder*="请输入标题"]'],
    bodySelectors: [".medium-editor-element[contenteditable='true']", "[contenteditable='true']"],
    draftButtonPattern: "存草稿|保存草稿",
  },
});

export const weixinChannelsDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.WeixinChannels,
    name: "微信视频号图文",
    shortName: "视频号图文",
    category: "global",
    engine: "editor-inject",
    engineLabel: "创作者编辑器注入",
    loginUrl: "https://channels.weixin.qq.com/login.html",
    draftBoxUrl: "https://channels.weixin.qq.com/platform/post/list",
    editorUrl: "https://channels.weixin.qq.com/platform/post/create",
    cookieDomains: ["channels.weixin.qq.com", "weixin.qq.com"],
    highRiskMultiAccount: true,
    description: "复用视频号助手登录态，自动上传图文配图并填充短标题与正文至草稿箱。",
    accentColor: "#FA9D3B",
  },
  async probeSession(fetcher) {
    const response = await fetcher(
      "https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/auth/auth_data",
      {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
    );
    if (!response.ok) return { loggedIn: false };
    const json = (await response.json().catch(() => ({}))) as {
      errCode?: number;
      data?: { finderUser?: { finderUsername?: string; nickname?: string; headImgUrl?: string } };
    };
    const user = json.data?.finderUser;
    if (json.errCode === 0 && user?.finderUsername) {
      return {
        loggedIn: true,
        platformUserId: user.finderUsername,
        username: user.nickname || user.finderUsername,
        avatarUrl: user.headImgUrl,
        profileUrl: "https://channels.weixin.qq.com/platform",
      };
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "short-note",
    maxTitleLength: 20,
    loginUrlPattern: "/login",
    tabSwitchText: "发表图文",
    uploadFiles: true,
    maxImages: 9,
    fileInputSelectors: ['input[type="file"][accept*="image"]', 'input[type="file"]'],
    titleSelectors: [
      'input[placeholder*="概括视频主要内容"]',
      'input[placeholder*="填写标题"]',
      'input[placeholder*="短标题"]',
    ],
    bodySelectors: [".input-editor[contenteditable='true']", "[contenteditable='true']"],
    draftButtonPattern: "保存草稿|存草稿",
  },
});

export const mediumDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Medium,
    name: "Medium",
    shortName: "Medium",
    category: "global",
    engine: "editor-inject",
    engineLabel: "海外编辑器注入",
    loginUrl: "https://medium.com/m/signin",
    draftBoxUrl: "https://medium.com/me/stories/drafts",
    editorUrl: "https://medium.com/new-story",
    cookieDomains: ["medium.com"],
    description:
      "绕过已停止开放申请的 Medium Integration Token，直接复用浏览器登录态写入英文/双语草稿。",
    accentColor: "#1A8917",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://medium.com/me?format=json", {
      method: "GET",
      credentials: "include",
    });
    if (!response.ok) return { loggedIn: false };
    const raw = (await response.text()).replace(/^\]\)\}while\(1\);<\/x>/, "");
    const json = JSON.parse(raw) as {
      success?: boolean;
      payload?: { user?: { userId?: string; name?: string; username?: string } };
    };
    const user = json.payload?.user;
    if (json.success && user?.userId) {
      return {
        loggedIn: true,
        platformUserId: user.userId,
        username: user.name || user.username || user.userId,
        ...(user.username ? { profileUrl: `https://medium.com/@${user.username}` } : {}),
      };
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "html",
    maxTitleLength: 100,
    loginUrlPattern: "/m/signin",
    titleSelectors: [
      'h3[data-testid="editorTitleParagraph"]',
      "h3.graf--title",
      "[data-default-value='Title']",
    ],
    bodySelectors: [
      'div[role="textbox"][contenteditable="true"]',
      ".section-inner [contenteditable='true']",
      "[contenteditable='true']",
    ],
  },
});

export const substackDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Substack,
    name: "Substack",
    shortName: "Substack",
    category: "global",
    engine: "editor-inject",
    engineLabel: "海外编辑器注入",
    loginUrl: "https://substack.com/sign-in",
    draftBoxUrl: "https://substack.com/publish/posts/drafts",
    editorUrl: "https://substack.com/publish/post",
    cookieDomains: ["substack.com"],
    description: "复用本机 Substack 登录态，将 Newsletter 富文本草稿同步至 Substack 编辑器。",
    accentColor: "#FF6719",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://substack.com/api/v1/user/self", {
      method: "GET",
      credentials: "include",
    });
    if (!response.ok) return { loggedIn: false };
    const json = (await response.json().catch(() => ({}))) as {
      id?: number | string;
      name?: string;
      handle?: string;
      photo_url?: string;
    };
    if (json.id) {
      return {
        loggedIn: true,
        platformUserId: String(json.id),
        username: json.name || json.handle || String(json.id),
        avatarUrl: json.photo_url,
        ...(json.handle ? { profileUrl: `https://substack.com/@${json.handle}` } : {}),
      };
    }
    return { loggedIn: false };
  },
  editor: {
    mode: "html",
    maxTitleLength: 120,
    loginUrlPattern: "/sign-in",
    titleSelectors: ['textarea[placeholder*="Title"]', 'input[placeholder*="Title"]'],
    bodySelectors: [".ProseMirror[contenteditable='true']", "[contenteditable='true']"],
  },
});

export const EXTRA_EDITOR_DRIVERS: readonly PlatformDriver[] = [
  weixinWebDriver,
  weiboDriver,
  douyinDriver,
  baijiahaoDriver,
  sohuDriver,
  segmentfaultDriver,
  oschinaDriver,
  doubanDriver,
  xueqiuDriver,
  weixinChannelsDriver,
  mediumDriver,
  substackDriver,
];
