import { ExtensionPlatformId } from "@trendpublish/contracts";
import { t } from "../i18n/index.ts";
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
    get name() {
      return t("drv.weixinWeb.name");
    },
    get shortName() {
      return t("drv.weixinWeb.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.weixinEditor");
    },
    loginUrl: "https://mp.weixin.qq.com/",
    draftBoxUrl: "https://mp.weixin.qq.com/",
    editorUrl:
      "https://mp.weixin.qq.com/cgi-bin/appmsg?t=media/appmsg_edit_v2&action=edit&isNew=1&type=77",
    cookieDomains: ["mp.weixin.qq.com", "qq.com"],
    get description() {
      return t("drv.weixinWeb.description");
    },
    accentColor: "#07C160",
  },
  async probeSession(fetcher) {
    const response = await fetcher("https://mp.weixin.qq.com/", {
      method: "GET",
      credentials: "include",
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    const profile = new URL(response.url || "https://mp.weixin.qq.com/");
    if (
      !response.ok ||
      profile.origin !== "https://mp.weixin.qq.com" ||
      /^\/cgi-bin\/(?:loginpage|safeqrcode|bizlogin)(?:\/|$)/.test(profile.pathname)
    ) {
      return { loggedIn: false };
    }
    const html = await response.text();
    const nickMatch = /nick_name\s*:\s*["']([^"']+)["']/.exec(html);
    const uinMatch =
      /user_name\s*:\s*["']([^"']+)["']/.exec(html) || /uin\s*:\s*["']?(\d+)["']?/.exec(html);
    const redirectedToken = profile.searchParams.get("token");
    const token = redirectedToken ?? /(?:^|[\s,{])["']?token["']?\s*:\s*["']?(\d+)/.exec(html)?.[1];
    if (
      !token ||
      !/^[1-9]\d*$/.test(token) ||
      (!uinMatch && !nickMatch && profile.pathname === "/")
    ) {
      return { loggedIn: false };
    }
    const editorUrl = new URL(this.meta.editorUrl);
    editorUrl.searchParams.set("token", token);
    profile.searchParams.delete("token");
    const platformUserId = uinMatch?.[1] || nickMatch?.[1];
    return {
      loggedIn: true,
      ...(platformUserId ? { platformUserId } : {}),
      username: nickMatch?.[1] || t("drv.weixinWeb.fallbackName"),
      profileUrl: profile.href,
      editorUrl,
    };
  },
  editor: {
    mode: "html",
    maxTitleLength: 64,
    loginUrlPattern:
      "^https://mp\\.weixin\\.qq\\.com/cgi-bin/(?:loginpage|safeqrcode|bizlogin)(?:[/?#]|$)",
    navigation: {
      draftIdParam: "appmsgid",
      loginSelectors: [
        ".login__type__container",
        "#loginQrCode",
        ".login__qrcode",
        ".login_qrcode",
      ],
      bodyFrameSelectors: ["#edui1_iframeholder iframe", "iframe#ueditor_0"],
      imageHostPattern: "^(?:mmbiz\\.(?:qpic|qlogo)|wx\\.qlogo)\\.cn$",
    },
    titleSelectors: [
      "#title[contenteditable='true']",
      "#title [contenteditable='true']",
      "input#title",
      "textarea#title",
      "[contenteditable='true'][data-placeholder*='请输入标题']",
      'input[placeholder*="请在这里输入标题"]',
      'textarea[placeholder*="请在这里输入标题"]',
    ],
    bodySelectors: [
      "#js_editor .ProseMirror[contenteditable='true']",
      ".js_pmEditorArea .ProseMirror[contenteditable='true']",
      ".js_pmEditorArea[contenteditable='true']",
      "#edui1_iframeholder [contenteditable='true']",
      "#ueditor_0 [contenteditable='true']",
      ".ProseMirror[contenteditable='true']:not(#title, #title *, [data-placeholder*='标题'])",
    ],
    draftButtonPattern: "^(保存为草稿|保存草稿)$",
    get notFoundHint() {
      return t("drv.weixinWeb.notFoundHint");
    },
  },
});

export const weiboDriver: PlatformDriver = createEditorInjectDriver({
  meta: {
    id: ExtensionPlatformId.Weibo,
    get name() {
      return t("drv.weibo.name");
    },
    get shortName() {
      return t("drv.weibo.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://weibo.com/newlogin",
    draftBoxUrl: "https://card.weibo.com/article/v3/editor#/draft",
    editorUrl: "https://card.weibo.com/article/v3/editor#/draft",
    cookieDomains: ["weibo.com", "weibo.cn"],
    get description() {
      return t("drv.weibo.description");
    },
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
      fallbackName: t("drv.weibo.fallbackName"),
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
    get name() {
      return t("drv.douyin.name");
    },
    get shortName() {
      return t("drv.douyin.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://creator.douyin.com/",
    draftBoxUrl: "https://creator.douyin.com/creator-micro/content/manage",
    editorUrl: "https://creator.douyin.com/creator-micro/content/post/image",
    cookieDomains: ["douyin.com"],
    highRiskMultiAccount: true,
    get description() {
      return t("drv.douyin.description");
    },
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
    get name() {
      return t("drv.baijiahao.name");
    },
    get shortName() {
      return t("drv.baijiahao.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://baijiahao.baidu.com/builder/theme/bjh/login",
    draftBoxUrl: "https://baijiahao.baidu.com/builder/rc/content",
    editorUrl: "https://baijiahao.baidu.com/builder/rc/edit?type=news",
    cookieDomains: ["baijiahao.baidu.com", "baidu.com"],
    get description() {
      return t("drv.baijiahao.description");
    },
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
    get name() {
      return t("drv.sohu.name");
    },
    get shortName() {
      return t("drv.sohu.shortName");
    },
    category: "content",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://mp.sohu.com/",
    draftBoxUrl: "https://mp.sohu.com/mpfe/v3/main/news/articlelist?contentStatus=0",
    editorUrl: "https://mp.sohu.com/mpfe/v3/main/news/addarticle",
    cookieDomains: ["sohu.com"],
    get description() {
      return t("drv.sohu.description");
    },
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
    get name() {
      return t("drv.segmentfault.name");
    },
    get shortName() {
      return t("drv.segmentfault.shortName");
    },
    category: "tech",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.markdownEditor");
    },
    loginUrl: "https://segmentfault.com/user/login",
    draftBoxUrl: "https://segmentfault.com/user/draft",
    editorUrl: "https://segmentfault.com/write?freshman=1",
    cookieDomains: ["segmentfault.com"],
    get description() {
      return t("drv.segmentfault.description");
    },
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
    get name() {
      return t("drv.oschina.name");
    },
    get shortName() {
      return t("drv.oschina.shortName");
    },
    category: "tech",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.markdownEditor");
    },
    loginUrl: "https://www.oschina.net/home/login",
    draftBoxUrl: "https://my.oschina.net/u/drafts",
    editorUrl: "https://my.oschina.net/blog/write",
    cookieDomains: ["oschina.net"],
    get description() {
      return t("drv.oschina.description");
    },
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
        fallbackName: t("drv.oschina.fallbackName"),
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
    get name() {
      return t("drv.douban.name");
    },
    get shortName() {
      return t("drv.douban.shortName");
    },
    category: "global",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://accounts.douban.com/passport/login",
    draftBoxUrl: "https://www.douban.com/mine/notes",
    editorUrl: "https://www.douban.com/note/create",
    cookieDomains: ["douban.com"],
    get description() {
      return t("drv.douban.description");
    },
    accentColor: "#007722",
  },
  async probeSession(fetcher) {
    return await probeHtmlPageLoggedIn(fetcher, "https://www.douban.com/note/create", {
      loginRedirectPattern: /accounts\.douban\.com\/passport\/login/i,
      userIdPattern: /"uid"\s*:\s*"([^"]+)"/,
      usernamePattern: /"name"\s*:\s*"([^"]+)"/,
      profileUrl: "https://www.douban.com/mine/",
      fallbackName: t("drv.douban.fallbackName"),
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
    get name() {
      return t("drv.xueqiu.name");
    },
    get shortName() {
      return t("drv.xueqiu.shortName");
    },
    category: "global",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://xueqiu.com/",
    draftBoxUrl: "https://mp.xueqiu.com/drafts",
    editorUrl: "https://mp.xueqiu.com/writeV2",
    cookieDomains: ["xueqiu.com"],
    get description() {
      return t("drv.xueqiu.description");
    },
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
      fallbackName: t("drv.xueqiu.fallbackName"),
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
    get name() {
      return t("drv.weixinChannels.name");
    },
    get shortName() {
      return t("drv.weixinChannels.shortName");
    },
    category: "global",
    engine: "editor-inject",
    get engineLabel() {
      return t("drv.engine.creatorEditor");
    },
    loginUrl: "https://channels.weixin.qq.com/login.html",
    draftBoxUrl: "https://channels.weixin.qq.com/platform/post/list",
    editorUrl: "https://channels.weixin.qq.com/platform/post/create",
    cookieDomains: ["channels.weixin.qq.com", "weixin.qq.com"],
    highRiskMultiAccount: true,
    get description() {
      return t("drv.weixinChannels.description");
    },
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
    get engineLabel() {
      return t("drv.engine.overseasEditor");
    },
    loginUrl: "https://medium.com/m/signin",
    draftBoxUrl: "https://medium.com/me/stories/drafts",
    editorUrl: "https://medium.com/new-story",
    cookieDomains: ["medium.com"],
    get description() {
      return t("drv.medium.description");
    },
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
    get engineLabel() {
      return t("drv.engine.overseasEditor");
    },
    loginUrl: "https://substack.com/sign-in",
    draftBoxUrl: "https://substack.com/publish/posts/drafts",
    editorUrl: "https://substack.com/publish/post",
    cookieDomains: ["substack.com"],
    get description() {
      return t("drv.substack.description");
    },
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
