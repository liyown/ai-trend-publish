export interface PlatformHeaderRuleSpec {
  id: number;
  urlFilter: string;
  origin: string;
  referer: string;
}

export const PLATFORM_DNR_SPECS: readonly PlatformHeaderRuleSpec[] = [
  {
    id: 4101,
    urlFilter: "||zhuanlan.zhihu.com/",
    origin: "https://zhuanlan.zhihu.com",
    referer: "https://zhuanlan.zhihu.com/write",
  },
  {
    id: 4102,
    urlFilter: "||www.zhihu.com/",
    origin: "https://www.zhihu.com",
    referer: "https://www.zhihu.com/",
  },
  {
    id: 4103,
    urlFilter: "||api.zhihu.com/",
    origin: "https://zhuanlan.zhihu.com",
    referer: "https://zhuanlan.zhihu.com/write",
  },
  {
    id: 4104,
    urlFilter: "||api.juejin.cn/",
    origin: "https://juejin.cn",
    referer: "https://juejin.cn/editor/drafts/new",
  },
  {
    id: 4105,
    urlFilter: "||juejin.cn/",
    origin: "https://juejin.cn",
    referer: "https://juejin.cn/editor/drafts/new",
  },
  {
    id: 4106,
    urlFilter: "||creator.xiaohongshu.com/",
    origin: "https://creator.xiaohongshu.com",
    referer: "https://creator.xiaohongshu.com/publish/publish",
  },
  {
    id: 4107,
    urlFilter: "||mp.toutiao.com/",
    origin: "https://mp.toutiao.com",
    referer: "https://mp.toutiao.com/profile_v4/graphic/publish",
  },
  {
    id: 4108,
    urlFilter: "||blog-console-api.csdn.net/",
    origin: "https://editor.csdn.net",
    referer: "https://editor.csdn.net/md/",
  },
  {
    id: 4109,
    urlFilter: "||api.bilibili.com/",
    origin: "https://member.bilibili.com",
    referer: "https://member.bilibili.com/platform/upload/text/edit",
  },
  {
    id: 4110,
    urlFilter: "||www.jianshu.com/",
    origin: "https://www.jianshu.com",
    referer: "https://www.jianshu.com/writer",
  },
  {
    id: 4111,
    urlFilter: "||i.cnblogs.com/",
    origin: "https://i.cnblogs.com",
    referer: "https://i.cnblogs.com/posts/edit",
  },
  {
    id: 4112,
    urlFilter: "||mp.weixin.qq.com/",
    origin: "https://mp.weixin.qq.com",
    referer: "https://mp.weixin.qq.com/",
  },
  {
    id: 4113,
    urlFilter: "||weibo.com/",
    origin: "https://weibo.com",
    referer: "https://weibo.com/",
  },
  {
    id: 4114,
    urlFilter: "||creator.douyin.com/",
    origin: "https://creator.douyin.com",
    referer: "https://creator.douyin.com/creator-micro/content/post/image",
  },
  {
    id: 4115,
    urlFilter: "||baijiahao.baidu.com/",
    origin: "https://baijiahao.baidu.com",
    referer: "https://baijiahao.baidu.com/builder/rc/edit",
  },
  {
    id: 4116,
    urlFilter: "||mp.sohu.com/",
    origin: "https://mp.sohu.com",
    referer: "https://mp.sohu.com/mpfe/v3/main/news/addarticle",
  },
  {
    id: 4117,
    urlFilter: "||segmentfault.com/",
    origin: "https://segmentfault.com",
    referer: "https://segmentfault.com/write",
  },
  {
    id: 4118,
    urlFilter: "||my.oschina.net/",
    origin: "https://my.oschina.net",
    referer: "https://my.oschina.net/",
  },
  {
    id: 4119,
    urlFilter: "||www.douban.com/",
    origin: "https://www.douban.com",
    referer: "https://www.douban.com/note/create",
  },
  {
    id: 4120,
    urlFilter: "||xueqiu.com/",
    origin: "https://xueqiu.com",
    referer: "https://xueqiu.com/",
  },
  {
    id: 4121,
    urlFilter: "||channels.weixin.qq.com/",
    origin: "https://channels.weixin.qq.com",
    referer: "https://channels.weixin.qq.com/platform/post/create",
  },
  {
    id: 4122,
    urlFilter: "||medium.com/",
    origin: "https://medium.com",
    referer: "https://medium.com/new-story",
  },
  {
    id: 4123,
    urlFilter: "||substack.com/",
    origin: "https://substack.com",
    referer: "https://substack.com/",
  },
];

export function buildPlatformDnrRules(extensionId: string): chrome.declarativeNetRequest.Rule[] {
  return PLATFORM_DNR_SPECS.map((spec) => ({
    id: spec.id,
    priority: 1,
    action: {
      type: "modifyHeaders" as chrome.declarativeNetRequest.RuleActionType,
      requestHeaders: [
        {
          header: "Origin",
          operation: "set" as chrome.declarativeNetRequest.HeaderOperation,
          value: spec.origin,
        },
        {
          header: "Referer",
          operation: "set" as chrome.declarativeNetRequest.HeaderOperation,
          value: spec.referer,
        },
      ],
    },
    condition: {
      urlFilter: spec.urlFilter,
      initiatorDomains: [extensionId],
      resourceTypes: [
        "xmlhttprequest" as chrome.declarativeNetRequest.ResourceType,
        "other" as chrome.declarativeNetRequest.ResourceType,
      ],
    },
  }));
}

/**
 * Installs MV3 dynamic rules so Service Worker fetch requests to Zhihu/Juejin/etc.
 * carry the expected Origin and Referer headers without interfering with normal browsing.
 */
export async function installPlatformDnrRules(): Promise<void> {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  const extensionId = chrome.runtime.id;
  const addRules = buildPlatformDnrRules(extensionId);
  const removeRuleIds = PLATFORM_DNR_SPECS.map((spec) => spec.id);
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds,
    addRules,
  });
}
