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
    name: "TrendPublish Companion",
    short_name: "TrendPublish",
    description:
      "TrendPublish 官方发布伴侣：本地加密多账号隔离保险库，一键将内容同步至 20+ 主流内容与技术平台草稿箱。",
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
      default_title: "TrendPublish 发布伴侣",
    },
    icons: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    },
  },
});
