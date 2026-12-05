import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  srcDir: "src",
  publicDir: "src/public",
  modules: ["@wxt-dev/module-react"],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    // Strings live in src/public/_locales/{en,zh_CN}/messages.json; English is the fallback.
    default_locale: "en",
    name: "__MSG_extName__",
    short_name: "__MSG_extShortName__",
    description: "__MSG_extDescription__",
    permissions: [
      "storage",
      "cookies",
      "alarms",
      "tabs",
      "activeTab",
      "scripting",
      "sidePanel",
      "declarativeNetRequest",
      "notifications",
    ],
    host_permissions: [
      "https://*.zhihu.com/*",
      "https://*.juejin.cn/*",
      "https://*.xiaohongshu.com/*",
      "https://*.toutiao.com/*",
      "https://*.csdn.net/*",
      "https://*.bilibili.com/*",
      "https://mp.weixin.qq.com/*",
      "https://channels.weixin.qq.com/*",
      "https://*.weibo.com/*",
      "https://*.weibo.cn/*",
      "https://*.douyin.com/*",
      "https://*.baidu.com/*",
      "https://*.sohu.com/*",
      "https://*.jianshu.com/*",
      "https://*.cnblogs.com/*",
      "https://*.segmentfault.com/*",
      "https://*.oschina.net/*",
      "https://*.douban.com/*",
      "https://*.xueqiu.com/*",
      "https://*.medium.com/*",
      "https://*.substack.com/*",
      "http://127.0.0.1/*",
      "http://localhost/*",
    ],
    optional_host_permissions: ["https://*/*", "http://*/*"],
    action: {
      default_title: "__MSG_extActionTitle__",
    },
    icons: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    },
  },
});
