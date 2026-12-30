# Permissions & Host Access Justification (Chrome Web Store / Edge Add-ons)

Copy and paste the sections below directly into the Chrome Web Store **Privacy practices → Permission justifications** and Microsoft Edge Partner Center **Notes for certification** fields.

---

## Single Purpose Description

TrendPublish Companion connects a user's browser to their own self-hosted TrendPublish instance to sync user-authored drafts (and images) into the user's logged-in draft boxes across 20 supported publishing platforms using a local AES-GCM-256 encrypted account vault, and to clip user-selected web pages back into the user's own TrendPublish workspace.

---

## API Permissions Justification

| Permission              | Justification                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`               | Stores user pairing configuration (self-hosted TrendPublish server URL, pairing token, sync preferences), local sync history, and the local WebCrypto AES-GCM-256 encrypted multi-account session vault in `chrome.storage.local`. The vault master key is kept as a non-extractable CryptoKey in extension-origin IndexedDB and never leaves the device.                                       |
| `cookies`               | Reads and temporarily swaps session cookies exclusively for the 20 supported publishing platform domains during user-initiated or user-enabled draft synchronization, enabling isolated multi-account publishing and automatic restoration of the user's primary browser session immediately afterward. Cookies are encrypted locally with AES-GCM-256 and never leave the device.              |
| `alarms`                | Runs a lightweight periodic heartbeat and delivery-queue poll against the user's self-hosted TrendPublish server according to the user's configured poll interval (default 20s–60s) when paired.                                                                                                                                                                                                |
| `tabs`                  | Opens guided login tabs when the user explicitly adds an account slot, opens target platform editor tabs for DOM-based draft injection, queries the active tab when the user clicks "Clip Page", and opens resulting draft URLs when the user clicks "Open" in history.                                                                                                                         |
| `activeTab`             | Grants temporary user-invoked access to the currently active tab when the user clips a webpage from the extension action or Side Panel.                                                                                                                                                                                                                                                         |
| `scripting`             | Injects locally bundled content extraction and draft-editor filling functions into supported publishing editor tabs (e.g., Xiaohongshu, WeChat MP Web, Toutiao, Douyin, CSDN) to populate title/body/images into draft boxes, and extracts readable article text when the user explicitly clicks "Clip Page". No remote code is ever fetched or executed.                                       |
| `sidePanel`             | Renders the primary TrendPublish Companion workspace UI (pending draft queue, 20-platform local vault manager, sync history, and pairing settings) in the browser Side Panel.                                                                                                                                                                                                                   |
| `declarativeNetRequest` | Installs tightly scoped dynamic header rules (`initiatorDomains: [extensionId]`) that set expected `Origin` and `Referer` headers only on requests initiated by this extension itself when calling official web-API draft endpoints (e.g., Zhihu, Juejin, Bilibili) so those endpoints accept same-origin draft creation requests. Never modifies headers for any normal user browsing traffic. |
| `notifications`         | Displays optional desktop notifications (toggleable in Settings) when a draft finishes syncing to a platform or when an account session needs re-login.                                                                                                                                                                                                                                         |

---

## Host Permissions Justification

- **Supported publishing platform domains** (`*.zhihu.com`, `*.juejin.cn`, `*.xiaohongshu.com`, `*.toutiao.com`, `*.csdn.net`, `*.bilibili.com`, `mp.weixin.qq.com`, `channels.weixin.qq.com`, `*.weibo.com`, `*.weibo.cn`, `*.x.com`, `*.twitter.com`, `*.zsxq.com`, `*.xhslink.com`, `*.douyin.com`, `*.baidu.com`, `*.sohu.com`, `*.jianshu.com`, `*.cnblogs.com`, `*.segmentfault.com`, `*.oschina.net`, `*.douban.com`, `*.xueqiu.com`, `*.medium.com`, `*.substack.com`):
  Required to check whether the user is signed in to each supported creator platform, verify account identity (`platformUserId`) prior to writing a draft, upload draft images, and save articles into each platform's draft box. `*.x.com`, `*.twitter.com`, `*.zsxq.com` and `*.xhslink.com` are additionally used when the server sends a reverse-capture request for a login-walled source URL so the extension can extract the article from a background tab. Note: `*.baidu.com` is required because Baijiahao (`baijiahao.baidu.com`) authenticates using root `.baidu.com` session cookies (`BDUSS`).
- **Localhost (`http://127.0.0.1/*`, `http://localhost/*`)**:
  Required to communicate out-of-the-box with the user's locally installed TrendPublish CLI/Docker server (`http://127.0.0.1:53683` or `http://127.0.0.1:8000`) without requiring extra permission prompts during initial pairing.

---

## Optional Host Permissions (`https://*/*`, `http://*/*`) Justification

Never requested at install time. Requested dynamically at runtime via `chrome.permissions.request({ origins: [singleOrigin] })` strictly inside a user click gesture in only two cases:

1. When the user configures a custom non-localhost self-hosted TrendPublish server domain (e.g., `https://publish.example.com`) in Settings and clicks "Test Connection" or "Save".
2. When the user clicks the "Clip Page" button in the Side Panel on a webpage whose origin is not already covered by `host_permissions`.
