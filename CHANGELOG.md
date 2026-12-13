# 更新日志

## [4.0.0-beta.5](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.0.0-beta.4...ai-trend-publish-v4.0.0-beta.5) (2026-12-13)


### Bug Fixes

* **ci:** ignore release-please generated CHANGELOG.md in oxfmt ([#89](https://github.com/liyown/ai-trend-publish/issues/89)) ([c5580db](https://github.com/liyown/ai-trend-publish/commit/c5580db7a18d9a89d0a58b503e4d03a068022ef5))

## [4.0.0-beta.4](https://github.com/liyown/ai-trend-publish/compare/ai-trend-publish-v4.0.0-beta.3...ai-trend-publish-v4.0.0-beta.4) (2026-12-13)


### Features

* 4.0.0-beta.1 low-friction onboarding ([6231fa5](https://github.com/liyown/ai-trend-publish/commit/6231fa546d7cd3634d6feee42d06e958d66e57b0))
* add account quality loop ([7119ac2](https://github.com/liyown/ai-trend-publish/commit/7119ac204f4f3a6c30e74ee24cc0c37b694184c2))
* Add article number configuration to environment settings ([2326646](https://github.com/liyown/ai-trend-publish/commit/2326646c108e18ac6a542e26fa6b97425ed2ea2f))
* add cloudflare workflow deployment and weixin relay ([f730dbc](https://github.com/liyown/ai-trend-publish/commit/f730dbc2453a4a5ea7b3f99ecb7f0956a4bb5094))
* add dashboard and simplify deployment tasks ([3d7ed65](https://github.com/liyown/ai-trend-publish/commit/3d7ed655b2ae234219057047730740ebfceab41d))
* Add deduplication feature to WeixinArticleWorkflow ([ebac568](https://github.com/liyown/ai-trend-publish/commit/ebac56888563f250b03382e2134e7021139e52ca))
* Add DingDing notification support and config ([86e6785](https://github.com/liyown/ai-trend-publish/commit/86e67854dc85bd441a7e75bd8aad965270a47b65))
* Add EJS Image Processing for Weixin Content Upload ([acee8e6](https://github.com/liyown/ai-trend-publish/commit/acee8e69abe51b2b4038e4059110d8bbb2b7dd0a))
* Add Feishu notification support (Issue [#49](https://github.com/liyown/ai-trend-publish/issues/49)) ([1bb3f58](https://github.com/liyown/ai-trend-publish/commit/1bb3f58a7866216af65a1dcca88f16c5822c8f5e))
* Add Feishu notification support (Issue [#49](https://github.com/liyown/ai-trend-publish/issues/49)) ([bfd1086](https://github.com/liyown/ai-trend-publish/commit/bfd1086a4feecd4afaebccc3e568e2e4d84aba6c))
* add one-command relay service install ([65cec16](https://github.com/liyown/ai-trend-publish/commit/65cec161e84413838421f33dd3d5b2b1019e08cf))
* Add template configuration and enhance rendering flexibility ([47ce49b](https://github.com/liyown/ai-trend-publish/commit/47ce49b8d95ae40c96fb8988d5ee64cec7e01d60))
* Add Weixin Content Image Upload and Template Type Refactoring ([a4af637](https://github.com/liyown/ai-trend-publish/commit/a4af6377ef67ded260cc5893ed0de9595a0c4928))
* **agent:** add reusable ReAct execution engine ([77af6da](https://github.com/liyown/ai-trend-publish/commit/77af6da6e1d83b7454c7c44068d39e718e9d4514))
* **api:** expose multi-account publishing and live runs ([764a784](https://github.com/liyown/ai-trend-publish/commit/764a784e2c7f1b7f5801e49268158320d07d0f61))
* **article:** add article generation pipeline with 4-stage task graph ([703025b](https://github.com/liyown/ai-trend-publish/commit/703025be24f2c082fda230e29b19300ae1a93504))
* **article:** add default article services (query planner, writer, evaluators, revisers) ([1191d11](https://github.com/liyown/ai-trend-publish/commit/1191d111d584a563672c933c4949688c884094b8))
* **article:** add LLM operation helpers and model call wrappers ([66d4722](https://github.com/liyown/ai-trend-publish/commit/66d47229da0e5e9b14d8ac1201c8735d1e9cad7c))
* **article:** add remaining article types, quality report and content package ([5484d9b](https://github.com/liyown/ai-trend-publish/commit/5484d9b336128d76217defdfb4a4cc4a4d5a752c))
* **article:** add ResearchCollector — parallel search/fetch with graceful failure ([54e3dd6](https://github.com/liyown/ai-trend-publish/commit/54e3dd6032c925ac1f4039ec9c9be3df5ffea9b5))
* **article:** replace fixed pipeline with ReAct generation ([04d1eb0](https://github.com/liyown/ai-trend-publish/commit/04d1eb0a185029485083054fe4bde684c6e0e183))
* **automation,http:** add hotspot triggers, failure alerts, and Sources REST/webhook API ([3bf025a](https://github.com/liyown/ai-trend-publish/commit/3bf025a854f1d5a4e69712ea3e4a1af4952423a4))
* **becomeopc:** add Dashboard subscription UI, browser OAuth, and managed relay auto-token ([10d6807](https://github.com/liyown/ai-trend-publish/commit/10d680738b1ef3f41017ed3cbe0fd9f9162ba99c))
* **chatbot:** add persistent reusable chatbot runtime ([60d0697](https://github.com/liyown/ai-trend-publish/commit/60d06973dcab2b2569f65c68862be3ff22b34f0a))
* **cli:** becomeopc OAuth loopback login and autostart service install ([0c103cc](https://github.com/liyown/ai-trend-publish/commit/0c103cc8bed8f7d01f196a18e31d26a988f2fc95))
* **cli:** single-bin esbuild packaging as @becomeopc/trendpublish ([e746af3](https://github.com/liyown/ai-trend-publish/commit/e746af32559ffc4030c6f214a8b2a0f76c94580d))
* **cli:** trendpublish command line with pm2 daemon and per-user state ([d26b1ef](https://github.com/liyown/ai-trend-publish/commit/d26b1ef832c4062b97a9fa25e278a35f349ff22b))
* **connectors:** add built-in connector definitions (firecrawl, tavily, openai-compatible, etc.) ([9aa9a50](https://github.com/liyown/ai-trend-publish/commit/9aa9a506ac25210c39f12ae58fc16635f64529eb))
* **connectors:** add ConnectorCapability types and operation event shapes ([b3db08a](https://github.com/liyown/ai-trend-publish/commit/b3db08adbc7551dea70991c4578a30aef1a61fcd))
* **connectors:** add Google Gemini connector and DingTalk webhook signing ([68e2f3b](https://github.com/liyown/ai-trend-publish/commit/68e2f3b454d2f11bee46cb326e12883e4a7e1cf3))
* **connectors:** add HTTP connector client with retry, streaming and operation events ([b16c073](https://github.com/liyown/ai-trend-publish/commit/b16c073a338e6ca4953b2f9e648b8b7a9ccffba6))
* **connectors:** export connector registry and public API ([36713db](https://github.com/liyown/ai-trend-publish/commit/36713db1a7c4fbc8078c3763eef8b994790fc6ad))
* **connectors:** support streaming and proxied Weixin accounts ([7e7fc0c](https://github.com/liyown/ai-trend-publish/commit/7e7fc0cb168945020baff03e74786e3c080c1f91))
* **contracts,connectors:** define Source model and zero-config built-in connectors ([de5c8cc](https://github.com/liyown/ai-trend-publish/commit/de5c8cc5891c5ec868e95bcf86ee5db8d8ad2293))
* **contracts:** add shared execution contracts (JobRecord, TaskRecord, RuntimeEvent, enums) ([f0fe5ef](https://github.com/liyown/ai-trend-publish/commit/f0fe5ef6c07ab0cc63c784a356afece64c120c42))
* **contracts:** define ReAct runs and publication destinations ([a0f874a](https://github.com/liyown/ai-trend-publish/commit/a0f874a8738cdff1ffbad1fb7fef9baba22a6f13))
* **core:** add ArticleApplication — generate and completion job orchestration ([cb00c0e](https://github.com/liyown/ai-trend-publish/commit/cb00c0e36061173cdf07bb3c0131d58b6875465e))
* **core:** add AutomationApplication — run job with child bridging and event relay ([61d2fed](https://github.com/liyown/ai-trend-publish/commit/61d2fed436b72e8a41e5e2c4069acb7c9b388d7a))
* **core:** add PublishApplication and workspace application layer ([b3b7e7e](https://github.com/liyown/ai-trend-publish/commit/b3b7e7ee41237db5e28990b1407bdd2ecedc45f7))
* **core:** add workspace domain model, research adapter and remaining core exports ([261db98](https://github.com/liyown/ai-trend-publish/commit/261db984aae4c99939ac3bf41b2591eb2e756a8f))
* **dashboard-api:** add run streams and publication destinations ([758e8a2](https://github.com/liyown/ai-trend-publish/commit/758e8a24eab7aa3ae9eadff4eb5c5d855f634adc))
* **dashboard/api:** add dashboard API types re-exporting from contracts ([e6842e0](https://github.com/liyown/ai-trend-publish/commit/e6842e01497053f703ac3195471d2f930cd4f85b))
* **dashboard/api:** add DashboardApi interface contract ([adc8d42](https://github.com/liyown/ai-trend-publish/commit/adc8d426253c348c4b6ad7b20c5f3ecc86fa6e9d))
* **dashboard/api:** add DashboardApiError and DashboardEventStreamError with permanence detection ([b21356d](https://github.com/liyown/ai-trend-publish/commit/b21356de8d30b77cc906bb1e73dca8224aa5b75a))
* **dashboard/api:** add httpDashboardApi — fetch-based client wiring all API endpoints ([e16ce8b](https://github.com/liyown/ai-trend-publish/commit/e16ce8b9ddc82ae39bb1b0aa94c014dd82012cc2))
* **dashboard/api:** add incremental SSE parser supporting LF/CRLF/CR line endings ([92f6514](https://github.com/liyown/ai-trend-publish/commit/92f6514260f8e1edb9585bdcf09a7fe7096d1510))
* **dashboard/api:** add useJobMonitor — SSE event stream with retry, buffer and query invalidation ([2c0b2c0](https://github.com/liyown/ai-trend-publish/commit/2c0b2c09aa4c262d2088c4b31793648aa43717d8))
* **dashboard/api:** add workspace snapshot hook, query keys and remaining API helpers ([3a5a2d2](https://github.com/liyown/ai-trend-publish/commit/3a5a2d242dbe1e4c9b91e550b4cbfa7b24d35ea4))
* **dashboard/app:** add auth context, API key gate and TanStack Query provider ([b9d7e06](https://github.com/liyown/ai-trend-publish/commit/b9d7e06c6456b79444877b869886e7a0722beea9))
* **dashboard/app:** add command palette with fuzzy navigation ([6938aff](https://github.com/liyown/ai-trend-publish/commit/6938aff7e44dd33619b40c3a4efbcb764e54c3a3))
* **dashboard/app:** add TanStack Router setup with authenticated workspace route ([3561217](https://github.com/liyown/ai-trend-publish/commit/3561217a2eee2a5bf89f446d4dc408b77f297689))
* **dashboard/app:** add workspace navigation model — domains, routes, breadcrumbs ([285526b](https://github.com/liyown/ai-trend-publish/commit/285526b6897d9e296a6e6d71863cdecbe92b81ad))
* **dashboard/studio:** add AssociationList — multi-select picker for linked workspace objects ([f097688](https://github.com/liyown/ai-trend-publish/commit/f0976880236efc35fec07a95a2ecfca18e81f6ca))
* **dashboard/studio:** add connections page — list, create, edit, test connector connections ([c7e8475](https://github.com/liyown/ai-trend-publish/commit/c7e847518d66f8135bd303d628a71fa4f091da7e))
* **dashboard/studio:** add content plan config view — identity, reference inputs, plugins, publish targets ([99f23db](https://github.com/liyown/ai-trend-publish/commit/99f23dbcdd9464cd94b33895bb8ea0aa50be3c4a))
* **dashboard/studio:** add content plan requirement validators ([0b63a89](https://github.com/liyown/ai-trend-publish/commit/0b63a8953f1ee8e8edbe08dba96581599f5a23b5))
* **dashboard/studio:** add ContentPlanEditorPage — tabbed config/debug/runs editor ([b6dda2b](https://github.com/liyown/ai-trend-publish/commit/b6dda2b52f9583ef194958d7caf724296f1ae4be))
* **dashboard/studio:** add global runs/jobs page with live JobActivityView ([9ea4f56](https://github.com/liyown/ai-trend-publish/commit/9ea4f56ec5af6ba0960f0e8091c4afe068f43388))
* **dashboard/studio:** add identity, knowledge base, source collection, automation and publishing pages ([984373c](https://github.com/liyown/ai-trend-publish/commit/984373c9421b69ef76bf8fd11bc6408741fa2712))
* **dashboard/studio:** add job presentation helpers (labels, status tones, resumable check) ([233b3b3](https://github.com/liyown/ai-trend-publish/commit/233b3b3c64be7f240773e9c10477aeed390e80d8))
* **dashboard/studio:** add JobActivityView — live SSE event feed with stream-state indicator ([8d02ae5](https://github.com/liyown/ai-trend-publish/commit/8d02ae5ee8b7e35ee8b2f395bf682b7cebfbef78))
* **dashboard/studio:** add PipelineOverview — stage-level pipeline summary ([cef53cb](https://github.com/liyown/ai-trend-publish/commit/cef53cbfe1c1755fa3431b70c630d5c91a1ea271))
* **dashboard/studio:** add PipelineRunDetail — 4-stage step grid with stageStatus rollup ([2bf2a8c](https://github.com/liyown/ai-trend-publish/commit/2bf2a8cd1ff655720b62423d6c6d3a76c8585f41))
* **dashboard/studio:** add PlanRunHistoryView and ContentPlanDebugView with PipelineRunDetail ([b945311](https://github.com/liyown/ai-trend-publish/commit/b94531129808e418a0d529bc7d0976d2d4214c70))
* **dashboard/studio:** add PluginSettings — per-plugin enable/disable with typed config forms ([fe23e33](https://github.com/liyown/ai-trend-publish/commit/fe23e33dcd98fbd2384aa8377be37b58613fa1f7))
* **dashboard/studio:** add shared studio UI helpers (FormError, ConfirmDialog) ([5b31329](https://github.com/liyown/ai-trend-publish/commit/5b31329d6d14ece445f2b1bbad7f9a49e82df417))
* **dashboard/ui:** add base UI component library — button, badge, input, select, textarea, skeleton, tabs, tooltip ([a8aa67c](https://github.com/liyown/ai-trend-publish/commit/a8aa67c255b05f66f9c31485fac46a2ec9311daa))
* **dashboard/ui:** add product components — empty-state, form-field, page-header, status-badge ([dd2e4c0](https://github.com/liyown/ai-trend-publish/commit/dd2e4c0ad252c1643e8f3262c0ce4b2ad956d284))
* **dashboard:** 3-step first-run wizard, model presets, starter packs and Apple-style UI ([ec4a97e](https://github.com/liyown/ai-trend-publish/commit/ec4a97edb4a5cd2ec3e21cfdb77f3a86bac538d2))
* **dashboard:** add app entry, landing page and workspace shell ([949b907](https://github.com/liyown/ai-trend-publish/commit/949b907e0fb191438767109f45dcd46e63e193dc))
* **dashboard:** add conversational channel templates ([9a84f4e](https://github.com/liyown/ai-trend-publish/commit/9a84f4ed846916bad00c859a85aebf17648dc7d4))
* **dashboard:** add file-based routing with TanStack Router plugin ([dea3b63](https://github.com/liyown/ai-trend-publish/commit/dea3b636d7a5c71ee8e0952f6e632222bd4950bb))
* **dashboard:** add global CSS design tokens — palette, radius, shadows, motion ([054a014](https://github.com/liyown/ai-trend-publish/commit/054a014481f954d530bdb1f6d474b77a4a365456))
* **dashboard:** add utility helpers (cn, date formatting, string utils) ([8161dbb](https://github.com/liyown/ai-trend-publish/commit/8161dbbf8800673cd0e11e31407e6f6c95944d73))
* **dashboard:** adopt db-release design tokens, favicon brand mark, header sidebar toggle, refresh loading states, and iOS stacked RiseSheet ([95cf9e5](https://github.com/liyown/ai-trend-publish/commit/95cf9e54df8b329b8ea4a1cced3741b642f11468))
* **dashboard:** first-run onboarding wizard and resumable setup checklist ([8893259](https://github.com/liyown/ai-trend-publish/commit/8893259277ad6616d86ae71b28d0234f7c89f39f))
* **dashboard:** improve feedback and confirmation patterns ([75b8f2f](https://github.com/liyown/ai-trend-publish/commit/75b8f2ff40f30c68e968f667ebf2630117305a7b))
* **dashboard:** label BecomeOPC bundle plans distinctly ([f264472](https://github.com/liyown/ai-trend-publish/commit/f264472fa24ef50140742e4b0399c91c2dd859dd))
* **dashboard:** paginate data and refine run details ([077d2ed](https://github.com/liyown/ai-trend-publish/commit/077d2ed8b7a40486612f9bad0ea5239938db388a))
* **dashboard:** redesign publication account setup ([9033be5](https://github.com/liyown/ai-trend-publish/commit/9033be55b1942c12742a5f0a352d63e3b5aaa633))
* **dashboard:** replace SourceCollections with Sources UI, tag binding, and dedup history ([6fd5d90](https://github.com/liyown/ai-trend-publish/commit/6fd5d905d42fc8c2fc536119d5a5ae6df0c3815d))
* **dashboard:** stream ReAct runs and preview channel output ([c0665a5](https://github.com/liyown/ai-trend-publish/commit/c0665a5603d30896c19afa1e45e24b00b34ba6a3))
* **db:** add SQLite migrations for new schema (jobs, tasks, connections, identities, content plans) ([8dd8460](https://github.com/liyown/ai-trend-publish/commit/8dd8460f7f1c10128f02cafdbf8c1be9e627e7e8))
* Enhance Article Rendering with Image Processing and Template Improvements ([3170822](https://github.com/liyown/ai-trend-publish/commit/3170822f4b78900d1de5de90de9df3a428b0f1bb))
* Enhance Twitter Scraper with Media and Quoted Tweet Support ([5f585d9](https://github.com/liyown/ai-trend-publish/commit/5f585d983debb995efec48958540f31c4cd7c0d8))
* Enhance Weixin article workflow with deduplication and vector embedding ([04f3e65](https://github.com/liyown/ai-trend-publish/commit/04f3e659b649ac250bf0d97a512588c05d59b330))
* Enhance Weixin workflows with improved logging and template rendering ([116fbca](https://github.com/liyown/ai-trend-publish/commit/116fbca9665cbe173de81a0bd377fcefb5bf9df4))
* Enhance WeixinPublisher with logging and IP whitelist validation ([e3d932c](https://github.com/liyown/ai-trend-publish/commit/e3d932c900d3ff0b711a110e0dd5f02292b58c07))
* **extension:** add zh/en i18n core with catalog parity tests ([68b446c](https://github.com/liyown/ai-trend-publish/commit/68b446cc2e399acfc2522a87c64986585e13793f))
* **extension:** bilingual EN/ZH UI and v1.2.0 release (v4.0.0-beta.2) ([563119c](https://github.com/liyown/ai-trend-publish/commit/563119c1a3175bb710f65e981b56a9c04222777e))
* **extension:** ship full EN/ZH bilingual UI, manifest _locales, and v1.2.0 (v4.0.0-beta.2) ([fefa915](https://github.com/liyown/ai-trend-publish/commit/fefa915ba82233066a906814819fd88dd0129c0c))
* **extension:** support one-click clipping directly into webhook Sources ([2dba523](https://github.com/liyown/ai-trend-publish/commit/2dba523d77195ea43ff4a2e6787c008f79f15431))
* **extension:** zero-token pairing, permission-on-demand and store-ready fixes ([d05b702](https://github.com/liyown/ai-trend-publish/commit/d05b7025df26a137b4a6a9d8910a0bfcc38cd7a6))
* Implement workflow management and retry utility ([c1e1550](https://github.com/liyown/ai-trend-publish/commit/c1e1550404ad3638dc29489a46c1dd767b524dda))
* improve article quality workflow and dashboard ([52ccfd7](https://github.com/liyown/ai-trend-publish/commit/52ccfd7d1636993050942e47241e5d0a9cd508f5))
* Improve Content Ranking and Workflow Processing ([b8248b8](https://github.com/liyown/ai-trend-publish/commit/b8248b8f04d02f1ffe94328bebc850bac999fdcf))
* **ops:** add @trendpublish/ops — weixin relay server and systemd install helpers ([5541a4c](https://github.com/liyown/ai-trend-publish/commit/5541a4cf649433310b12fdbde379cd6f5f8a2fd6))
* **publishing:** add 34 publishing channels, official browser extension, and encrypted multi-account vault ([6a1200c](https://github.com/liyown/ai-trend-publish/commit/6a1200c436db931f70a12e1c00d729890fafb9e7))
* **publishing:** add channel adapter contracts and WeChat/DingTalk/Bark adapters ([9d0eb80](https://github.com/liyown/ai-trend-publish/commit/9d0eb80fd4d2da36077be3fe7f422d9ad9a889b8))
* **publishing:** add channel ReAct profiles and Weixin drafts ([3f76142](https://github.com/liyown/ai-trend-publish/commit/3f761422fc82a096749813a8342869b7734adfab))
* **publishing:** add deterministic WeChat layout templates ([970924e](https://github.com/liyown/ai-trend-publish/commit/970924e7b18a09897f7c14a3dac00c00ad8130da))
* **publishing:** add PublishApplication, channel account model and publish job runner ([3bb6f4b](https://github.com/liyown/ai-trend-publish/commit/3bb6f4b12dddde7fab85d0cdbe8681e1ab1633d8))
* **publishing:** add WritingStyle catalog, controlled adaptation, and live template activation ([bc4f85f](https://github.com/liyown/ai-trend-publish/commit/bc4f85f55edb1d0d34bd2040125584fc1f8814c0))
* **publishing:** enforce WeChat real-device HTML quality and add WritingStyle sample learning ([9f8dd18](https://github.com/liyown/ai-trend-publish/commit/9f8dd18e9f168de1fb05534594b33aa21d1e3eef))
* **publishing:** run multi-destination publication with bounded concurrency ([ecfd2b9](https://github.com/liyown/ai-trend-publish/commit/ecfd2b90f915ceb1e33418a794b3e0ef8e8fdb9b))
* **relay:** sync becomeopc entitlement to relay connections with auto-refresh ([18c7460](https://github.com/liyown/ai-trend-publish/commit/18c7460ed388b9616659b2fbd9ca0bfaf48f5047))
* **relay:** verify becomeopc entitlements and enforce relay-side quota ([0089b2b](https://github.com/liyown/ai-trend-publish/commit/0089b2b8ba9b478938b6879e0ddf50bcee96463d))
* Release v1.0.2 - Comprehensive System Improvements ([baec6f3](https://github.com/liyown/ai-trend-publish/commit/baec6f3aefcaad214bd8176f8f14e693e9239a34))
* release v2 platform overhaul ([277f1d6](https://github.com/liyown/ai-trend-publish/commit/277f1d67ee2d318e3cd76e8d8f36d24955cb9a60))
* **runtime:** add remaining runtime helpers (errors, clock, effect types) ([4245d81](https://github.com/liyown/ai-trend-publish/commit/4245d816dd4fcc9d962dbfa41e52a8acfb96273f))
* **runtime:** add RuntimeEventHub with bounded replay buffer ([b9102d0](https://github.com/liyown/ai-trend-publish/commit/b9102d0eb371aa239897839ade67afdc6ddc9e60))
* **runtime:** add TaskRunner with scope/run/checkpoint and idempotency model ([86ef07d](https://github.com/liyown/ai-trend-publish/commit/86ef07d02da3d9e8bcc52da1db080579b3a5bb10))
* **runtime:** export public API surface ([0cc2dbc](https://github.com/liyown/ai-trend-publish/commit/0cc2dbcc72e4f4540be0021c3689a68cec1187e3))
* **runtime:** persist ReAct run sessions and activities ([0daf1b8](https://github.com/liyown/ai-trend-publish/commit/0daf1b88338984e81685af69a090d637ff65d8b3))
* **scripts:** add trendpublish.mjs CLI entry for dev, build, deploy and relay tasks ([a1f7bc2](https://github.com/liyown/ai-trend-publish/commit/a1f7bc28b7f957c2a1b6979404da6963fab655a3))
* **server,contracts:** one-time pairing tickets, auto-bind and real tool-calling probe ([f7c2bb4](https://github.com/liyown/ai-trend-publish/commit/f7c2bb41809ccfabeb289683a149378acbc45d76))
* **server/cloudflare:** add Cloudflare Worker entry, D1 state store and dashboard asset binding ([55cb466](https://github.com/liyown/ai-trend-publish/commit/55cb466c866f803f802fd626bcfc9fba5b877f8c))
* **server/http:** add /api/connections CRUD endpoints ([7dbf960](https://github.com/liyown/ai-trend-publish/commit/7dbf960ac0e1fed76a858a67ef2910a713eb73c0))
* **server/http:** add /api/health and /api/workspace endpoints ([bec18ae](https://github.com/liyown/ai-trend-publish/commit/bec18aeae1ac9d954f41ddf4db1ce4b84fcba592))
* **server/http:** add automation management routes ([d7cef90](https://github.com/liyown/ai-trend-publish/commit/d7cef9062b0ea626e7712d5b8a340cd6210cfad8))
* **server/http:** add content config routes — identities, knowledge bases, source collections, content plans ([114189e](https://github.com/liyown/ai-trend-publish/commit/114189e644f914ba21025a2514026fa66e61b165))
* **server/http:** add dashboard routing and remaining HTTP infrastructure ([6fc0327](https://github.com/liyown/ai-trend-publish/commit/6fc0327b50023011284bc98db24bd3710146b476))
* **server/http:** add execution routes — jobs, articles, publications with SSE event streaming ([fb1a028](https://github.com/liyown/ai-trend-publish/commit/fb1a0285b0177d1cca53f5735c704c4010811f4d))
* **server/http:** add Hono app factory with auth middleware, error mapper and route mounting ([66949b8](https://github.com/liyown/ai-trend-publish/commit/66949b8970d8fde2fb10376bce00b00a52652173))
* **server/http:** add publishing config routes — channel accounts and publish targets ([fe85e32](https://github.com/liyown/ai-trend-publish/commit/fe85e320056d3040208dee43950c280ce777b56d))
* **server/http:** add request middleware — auth, error handling, request-id logger ([c002d4f](https://github.com/liyown/ai-trend-publish/commit/c002d4fa328e75926654fafbee73762c8a42f164))
* **server/http:** add Zod validation schemas for all API inputs ([5b31647](https://github.com/liyown/ai-trend-publish/commit/5b316475cea2b6cebdd7d6f3a3e9e1b3e0335eb3))
* **server/local:** add SQLite state store, task/job persistence and WAL configuration ([02c4a7c](https://github.com/liyown/ai-trend-publish/commit/02c4a7caab2726c141a8ad52de08a304c2d26fb9))
* **server:** add ApplicationRuntime — wires packages into a unified runtime with event bridge ([1a78b07](https://github.com/liyown/ai-trend-publish/commit/1a78b072e7dec20c51910d07868738049de857eb))
* **server:** add remaining server files (apps/weixin-relay, test helpers) ([2c4ed28](https://github.com/liyown/ai-trend-publish/commit/2c4ed2891e9be18080f92e40f1f442e6cf07fa9d))
* **server:** add server entrypoint and local runtime bootstrap ([20cd47d](https://github.com/liyown/ai-trend-publish/commit/20cd47d89f1e801b765befe04a3f7041e905f201))
* **server:** wire channel registry and run services ([3fa2b6c](https://github.com/liyown/ai-trend-publish/commit/3fa2b6c47ee90de1ed4a8333e18f1fd48315f05b))
* **sources:** add Data Sources v2 with trending feeds, multimodal fetchers, dedup memory, and extension capture/clipper ([51f89cf](https://github.com/liyown/ai-trend-publish/commit/51f89cf5907933789b2efc5ad86a8a31fda46588))
* **sources:** add SQLite source/signal storage, ResearchRouter, and SourceGatherer engine ([ed9ee15](https://github.com/liyown/ai-trend-publish/commit/ed9ee153ca0785683fa2dbcae43dde9804bfeba9))
* **sources:** replace SourceCollections with independent Data Sources v2 engine ([496f020](https://github.com/liyown/ai-trend-publish/commit/496f02080d3fc930a13b2ce60dca2585988202c1))
* **storage:** add local s3 and cloudflare object storage ([8934087](https://github.com/liyown/ai-trend-publish/commit/893408730d9b9bc97feee6f2a3dfd1e7a97f8a47))
* **storage:** migrate publication and ReAct run records ([d5c9b70](https://github.com/liyown/ai-trend-publish/commit/d5c9b70a5b3ba678b5e286d6908545e220d1540d))
* support account matrix and relay passthrough ([146f0e4](https://github.com/liyown/ai-trend-publish/commit/146f0e49a18cd1282cf1eb527f05998f8fbc8349))
* **templates:** add WeChat template authoring chatbot ([4b086b4](https://github.com/liyown/ai-trend-publish/commit/4b086b42f320061cc6aacef97a84089c4c08ddad))
* **twitter:** add explicit provider selector (twitterapi.io / official X API) and clear lint warnings ([e3e2fad](https://github.com/liyown/ai-trend-publish/commit/e3e2fadc1954b6a4aa2356772f617ccebb62574d))
* **twitter:** prefer twitterapi.io with official X API fallback & add Prism Sponsor placements (PR [#1](https://github.com/liyown/ai-trend-publish/issues/1)) ([5b5b2ba](https://github.com/liyown/ai-trend-publish/commit/5b5b2ba6cb0a786a18fae9a24d76a28d99f1714b))
* **twitter:** prefer twitterapi.io with official X API fallback and add Prism sponsor placements ([fd85176](https://github.com/liyown/ai-trend-publish/commit/fd8517604d634456a8f75b91fc22df502c5ef0ff))
* Update configuration files and documentation, add API key and JSON-RPC API support ([8f50592](https://github.com/liyown/ai-trend-publish/commit/8f50592c4e56771f8f078c00aac0526aa1a18abb))
* Update README.md, fix image links and add QQ group invitation link to ensure the documentation is more complete. ([59c242b](https://github.com/liyown/ai-trend-publish/commit/59c242bb439abc542a4ef5496d6bea2246aea8e9))
* Update README.md, replace image links and add QQ group invitation link, update JSON-RPC API documentation links for easier access. ([67e5d03](https://github.com/liyown/ai-trend-publish/commit/67e5d0302a530098890bde8441b09fda41d08ffc))
* Update README.md, simplify environment variable configuration section, remove redundant comments to improve readability. ([9edf045](https://github.com/liyown/ai-trend-publish/commit/9edf045585b19075a2934c4282ecea83fff10060))


### Bug Fixes

* add cloudflare logger upstream shim ([9337915](https://github.com/liyown/ai-trend-publish/commit/933791548d6249585988cd9c70ab9e8a0f5ecaeb))
* avoid cover fallback subrequests ([4680238](https://github.com/liyown/ai-trend-publish/commit/46802384530903f82843808e83ebfc76f4dbc3c8))
* **becomeopc:** align issuer/JWKS /auth path and detect active+trial_end trial badge ([aa727a3](https://github.com/liyown/ai-trend-publish/commit/aa727a3d8acb2a8757f35358a2e4b5efa44774da))
* bound cover generation timeout ([0f44b48](https://github.com/liyown/ai-trend-publish/commit/0f44b486177aa46174a53d0272741f8371a9ac4e))
* **chatbot:** continue truncated model replies ([305c120](https://github.com/liyown/ai-trend-publish/commit/305c12032124841ed4e43d2b937bd2dae4254188))
* **chatbot:** flush model events before tool execution ([cb0d5fa](https://github.com/liyown/ai-trend-publish/commit/cb0d5fa0128048968742d5e136b126b3dd4567b0))
* **chatbot:** recover interrupted turns and invalid questions ([3e2488d](https://github.com/liyown/ai-trend-publish/commit/3e2488d13a999a1208fdca2501ec860ec050d079))
* **chatbot:** stream complete tool call arguments ([3fdc0ec](https://github.com/liyown/ai-trend-publish/commit/3fdc0ec8053f4030f57ca76c7d9307da437ca1f2))
* **ci:** prepare WXT tsconfig before oxlint on clean checkouts ([90e0749](https://github.com/liyown/ai-trend-publish/commit/90e0749692671c04df8eeec74c7c04ec797d53cc))
* Clean up ID parsing in content ranking function ([5b2f252](https://github.com/liyown/ai-trend-publish/commit/5b2f2528b3c0c655a5269554d6583ef98bd4efb5))
* **cli,dashboard:** polish missing-connection callout, auto-login via ?token, fix bundled daemon and login port handoff (0.1.1) ([29cceee](https://github.com/liyown/ai-trend-publish/commit/29cceee469d86936e8995405d96e8bba3cb17d51))
* **cli:** auto-recover stale pm2 daemon, auto-start on open, bump 4.0.0-alpha.4 ([63b0dcd](https://github.com/liyown/ai-trend-publish/commit/63b0dcd0543a87e30a93c34880ef7474c49a63cf))
* **cli:** harden daemon lifecycle, autostart and log handling ([#79](https://github.com/liyown/ai-trend-publish/issues/79)) ([34486a0](https://github.com/liyown/ai-trend-publish/commit/34486a0f31072d5b67068ce5047083ee8d18049e))
* Correct PM2 start command syntax in deployment workflow ([7718b11](https://github.com/liyown/ai-trend-publish/commit/7718b1183e59b702c08c82d9656e2d5f13438338))
* Correct typos in README and enhance Weixin workflow with LLM integration ([e52ec13](https://github.com/liyown/ai-trend-publish/commit/e52ec13a9154d6c8bd59eeda32cb5b54e555f7ee))
* **dashboard/routes:** add - prefix to all non-route co-located files ([3dae476](https://github.com/liyown/ai-trend-publish/commit/3dae4765c60a2c1bc4190745318b5565dafee701))
* **dashboard:** break content-plans route nesting so editor is a sibling not child ([77a39ac](https://github.com/liyown/ai-trend-publish/commit/77a39ac61fb55879a54d75d1007a063098d3c6d5))
* **dashboard:** clear completed chatbot tool calls ([1d50a5b](https://github.com/liyown/ai-trend-publish/commit/1d50a5b803ede08b745effaf7e15fb028d8ae0bd))
* **dashboard:** persist tabs and stabilize animated layouts ([5c94b78](https://github.com/liyown/ai-trend-publish/commit/5c94b78f5bb09b4de9c7b91254dc94cf1ceee165))
* **dashboard:** render chatbot deltas progressively ([f0b3d13](https://github.com/liyown/ai-trend-publish/commit/f0b3d13d0699963bc66aa9e936f144c0d1de4cdf))
* **dashboard:** replace deprecated TanStackRouterVite with tanstackRouter ([df25013](https://github.com/liyown/ai-trend-publish/commit/df25013c02f1ec1af104d2555b6237c5f47cb910))
* **docker:** include apps/cli manifest and root filter for frozen lockfile & tsx ([8b0cf6a](https://github.com/liyown/ai-trend-publish/commit/8b0cf6a5c84a598eb4ec82a271b7e22673e886da))
* **extension:** harden WeChat token handling, DOM checks, and vault isolation ([4974636](https://github.com/liyown/ai-trend-publish/commit/4974636eb39287aedc79aca59a77f2ec7eb3e9b4))
* **extension:** recover WeChat editor navigation and verify drafts ([1f5b8b5](https://github.com/liyown/ai-trend-publish/commit/1f5b8b56885347c32b2f0c088c4bcedcd52dad53))
* **extension:** recover WeChat editor navigation and verify drafts ([71ca937](https://github.com/liyown/ai-trend-publish/commit/71ca937d5dcf4cb59788ea5e25db96401bcbe055))
* import name problem ([722f776](https://github.com/liyown/ai-trend-publish/commit/722f776f40ec1601aad9093a82a2e8b25393b803))
* keep docs package lock in sync ([3d825e2](https://github.com/liyown/ai-trend-publish/commit/3d825e22a59dfaae6311058efde4c3a7e3c70b76))
* keep release build dependencies locked ([7eb6284](https://github.com/liyown/ai-trend-publish/commit/7eb62840eaf9f6fdff01f6e1af82995f4d5afa0e))
* make config imports portable ([bac9870](https://github.com/liyown/ai-trend-publish/commit/bac9870faf8d39dd2a89c359ce096d9e13f07ef4))
* Redundant content in the title ([2fdc2be](https://github.com/liyown/ai-trend-publish/commit/2fdc2be2a67989747fd82c2244c649d7f386354e))
* remove deprecated tsconfig baseUrl ([7ccf13b](https://github.com/liyown/ai-trend-publish/commit/7ccf13b175ee2eba88f417f3b5cefcafdea43de0))
* remove obsolete relay config copy ([866dab1](https://github.com/liyown/ai-trend-publish/commit/866dab1eb30993303451266250668da4481aafef))
* Remove unintended characters in WeixinAIBenchWorkflow constructor ([f1975fd](https://github.com/liyown/ai-trend-publish/commit/f1975fd60081dcfe837e27c08c82b42d62d78c16))
* resolve v4 E2E bugs in WeChat publishing, MiniMax aspect ratio, publication revisions, and Dashboard UI ([db47d5f](https://github.com/liyown/ai-trend-publish/commit/db47d5f8562abfffe4db7db535830a9f2c51c02e))
* resolve versioned npm aliases for cloudflare ([393f5a1](https://github.com/liyown/ai-trend-publish/commit/393f5a12db77ac00b6de729ef0fbb82c02087d46))
* restart relay after systemd install ([95e9c86](https://github.com/liyown/ai-trend-publish/commit/95e9c8620eb10f6157aa9b03945a7bb71d1e1f0c))
* **security,runtime,dashboard,docs:** harden relay SSRF/limits, propagate SSE abort, fix UTF-8 auth & scheduler, persist dashboard login, update CLI docs ([f820a54](https://github.com/liyown/ai-trend-publish/commit/f820a54cf0ed8d5ecf88dd15db171c0f89f0712d))
* **server,cli:** report the real server version and accept a pasted endpoint as Base URL ([947c87f](https://github.com/liyown/ai-trend-publish/commit/947c87fe9070cdf2e606d25f63489bbe8b8289af))
* silence typescript baseUrl deprecation in ci ([cf275c9](https://github.com/liyown/ai-trend-publish/commit/cf275c9590509634ee30a52f6b0a427065d47054))
* Source .bashrc in deployment workflow for environment variable setup ([0cf3dde](https://github.com/liyown/ai-trend-publish/commit/0cf3dde936d9c98356d3d3d27ec1c81a1e9c7f42))
* stabilize release and cloudflare builds ([1331505](https://github.com/liyown/ai-trend-publish/commit/13315050fd5dd43fb1e19509fe674a74816001f6))
* stabilize rsshub cache for release build ([8de1713](https://github.com/liyown/ai-trend-publish/commit/8de1713c8468bd1bee2d975f4b2a07c66b681676))
* Suppress error output in PM2 delete command in deployment workflow ([0946380](https://github.com/liyown/ai-trend-publish/commit/0946380471d02f869dcbba12f7434b3243b9d02b))
* Update Deno path in PM2 start command for deployment workflow ([4c2e8a4](https://github.com/liyown/ai-trend-publish/commit/4c2e8a4220cfa793be7e9bbe74594081d582a1de))
* Update PM2 start command syntax in deployment workflow ([d472d37](https://github.com/liyown/ai-trend-publish/commit/d472d37104148c72c5a5ade0a2d948521a89f04a))
* Update Weixin article title and text for clarity ([6191199](https://github.com/liyown/ai-trend-publish/commit/619119943db6db51a43de11d9f1d7f174dc829dd))
* use current deno image for docker ([439dd59](https://github.com/liyown/ai-trend-publish/commit/439dd59b5ef6d6c087b06e2eb2ff07ee126ab943))
* **weixin:** optimize images before draft uploads ([ea3d7c1](https://github.com/liyown/ai-trend-publish/commit/ea3d7c193e36d7da6f35a725feb0854b0b26ba76))
* **weixin:** 修复超大图片导致的微信公众号草稿创建失败 ([4b5adba](https://github.com/liyown/ai-trend-publish/commit/4b5adba591cc363ddf6bb30d9dafb42777ecea21))

## [4.0.0-beta.3] - 2026-12-06

> 发布在 npm 的 `next` 标签下，配套浏览器扩展 `1.2.0`。

### 发布管线与渠道图片自适应

- **统一的渠道图片交付引擎**：新增渠道无关的 `ImageDeliverySpec` 与 `prepareImageForDelivery` 引擎，按各渠道对封面图与正文图的实际格式、尺寸与体积限制，自动执行缩放、透明底白底展平、质量二分压缩与回退处理，解决超大图片导致微信公众号草稿创建失败（如 45001 / 素材超限）等问题，且无需任何微信专属 `.env` 配置项。
- **领域层发布产物复用**：以 `PreparedPublication.preparationKey` 与 `ChannelAdapter.prepareFingerprint` 替代执行器级任务复用，在相同内容包与渲染指纹下幂等复用已上传素材与准备结果，避免重复上传图片与重复处理。

## [4.0.0-beta.2] - 2026-12-05

> 发布在 npm 的 `next` 标签下，配套浏览器扩展 `1.2.0`。

### 浏览器扩展 1.2.0（中英双语）

- **完整中英双语界面与清单**：新增 `src/public/_locales/{en,zh_CN}/messages.json` 与 `default_locale: "en"`，Manifest 名称、简短描述与工具栏标题随浏览器语言自动切换；新增 `src/i18n/` 文案目录，覆盖侧边栏、设置页、弹窗、选项页、后台通知、剪藏提示及全部 20 个平台驱动的元数据与进度提示。
- **可执行的双语一致性测试**：新增 `src/i18n/i18n.test.ts`，验证中英文键集合一致、英文文案零中文残留、占位符匹配、Chrome Web Store 132 字符描述上限及 20 个平台驱动动态本地化。

## [4.0.0-beta.1] - 2026-12-05

> 发布在 npm 的 `next` 标签下。`latest` 仍指向 `4.0.0-alpha.4`，它没有下面的配对接口，新版浏览器扩展无法与它一键配对。安装：`curl -fsSL https://becomeopc.com/trendpublish/install.sh | sh`，或 `npm i -g @becomeopc/trendpublish@next`。

### 降低安装、配对与首次配置的门槛

- **一次性配对码，不再手填令牌**：新增 `POST /api/connections/browser-extension/pair-ticket`（Dashboard 鉴权，签发 60 秒单次有效的配对码）与 `POST /api/executors/pair/exchange`（扩展用配对码换取配对令牌，重放返回 401）。本机 Dashboard 由内容脚本 `dashboard-bridge` 一键完成；远程服务器粘贴 60 秒配对码即可。
- **配对后自动建号**：新增 `POST /api/executors/auto-bind`，按导入的账号槽位幂等创建发布账号，默认仅存草稿，并写入账号槽位、平台用户 ID 与用户名三个防串号字段。
- **真实 Tool Calling 探针**：`openai-compatible` 的「测试连接」由 `GET /models` 改为带最小工具定义的 `chat/completions` 请求，模型名错误或模型不支持工具调用时明确失败。
- **3 步首次引导**：`/workspace` 上以 RiseSheet 展示：选模型预设并粘贴 Key、选免 Key 的 Starter Pack、配对浏览器扩展。内置 DeepSeek、Gemini、通义千问、智谱、OpenRouter、OpenAI 与自定义中转 / Ollama 七个预设，预填 Base URL 与推荐模型。在「Base URL」里粘贴完整接口地址（如 `.../v1/chat/completions`）也能正常使用，服务端会去掉末尾的接口段。引导不再覆盖 `/dashboard/publishing`、`/dashboard/connections` 等深链页面。
- **官网安装入口**：becomeopc.com 提供 `install.sh` / `install.ps1`（便携 Node、国内镜像、`better-sqlite3` 预编译包、开机自启、`--uninstall`）、扩展 ZIP 直链与中英文使用文档。

### 浏览器扩展 1.1.0

- 修复构建产物缺少图标导致无法加载的问题（补 `publicDir`）。
- 剪藏与反向采集在用户手势内按需申请站点权限，权限模式不再带端口号；新增 `activeTab`，并去掉被通配符覆盖的重复主机权限。
- 网页剪藏改为块级 DOM 遍历，压缩过的 HTML 不再把段落粘成一段，源码缩进不再混入正文。
- 平台登录检测先按本地 Cookie 预筛，再限并发校验，未登录的平台不发网络请求。
- 设置页的勾选框换成品牌色开关；默认服务端口改为 `53683`；选项页显示配对失败的错误横幅。
- 新增 `apps/extension/store/`：Chrome Web Store 与 Edge Add-ons 的上架文案、逐项权限说明与审核录屏脚本。

### Dashboard 与发布

- 全站布尔选项统一为品牌色开关；RiseSheet 改为内容区整体后退，与内容区同宽。
- `release.yml` 额外上传不带版本号的 `trendpublish-extension-chrome.zip`，供官网直链下载；官网读取公开的 `releases.atom`（含预发布）定位最新版，不消耗 GitHub API 额度。
- CLI 版本 `4.0.0-alpha.4` → `4.0.0-beta.1`。
- 配对响应里的 `serverVersion` 改为实际包版本（构建时写入），不再是固定的 `4.0.0`。

### 此前未记录的变更（`4.0.0-alpha.3` 至 `4.0.0-alpha.4`）

- **数据源 v2**：新增 SQLite 数据源与信号存储、`ResearchRouter`、`SourceGatherer`、热点触发与失败告警、Sources REST / Webhook API，Dashboard 的 Sources 界面支持标签绑定与去重历史，扩展支持一键剪藏到 Webhook 数据源。
- **CLI**：`service install/uninstall` 改为用户级注册（macOS LaunchAgent、Linux systemd 用户单元，无需 root），并发 `init` 原子写配置，自动恢复失效的 pm2 守护进程，`open` 在服务未运行时自动后台启动。

### 已知限制

- 官网安装脚本尚未在真实 Windows 机器上执行验证。

## [4.0.0-alpha.2] - 2026-12-04

### 34 个全渠道发布矩阵与连接器分类

- **连接器显式分类与 Dashboard Tab**：为全部 58 个内置连接器引入显式 `ConnectorCategory`（`model` / `source` / `notification` / `delivery` / `channel`），Dashboard **设置 → 连接** 升级为分类 Tab + 搜索分组选择器，并与 **发布 → 发布账号** 解耦。
- **14 个稳定官方 API 发布渠道**：在微信公众号（直连 / Relay）基础上新增 13 个服务端直发渠道——`github-markdown`（直推或自动提 PR）、`ghost`（Admin API JWT + Newsletter）、`wordpress`、`telegram-channel`、`discord`、`yuque`、`notion`、`webhook`（`X-Idempotency-Key` + HMAC-SHA256 签名）、`postiz`（含共享 `postiz-gateway`）、`bluesky`（AT Protocol）、`mastodon`、`devto`、`hashnode`。
- **模型与通知增强**：新增 `gemini` 原生连接器（支持 Google AI Studio API Key、SSE 流式、Tool Calling 与 Embeddings），`dingtalk` 新增自定义机器人加签（HMAC-SHA256 `timestamp + sign`）支持。

### 官方浏览器发布伴侣与本地加密多账号隔离（`apps/extension`）

- **生产级 WXT + React 19 + Tailwind v4 MV3 扩展**：新增独立应用 `apps/extension`，配套 SQLite `publish_executors` / `publish_deliveries` 投递队列表（Drizzle 迁移 `0002` / `0003`）与 `/api/executors/*` 配对令牌协议。
- **20 个主流平台驱动**：
  - Web API 直写（MV3 DNR 同源 Header）：知乎专栏、稀土掘金、哔哩哔哩专栏、简书、博客园；
  - 创作者 / Markdown 编辑器注入：小红书、今日头条、CSDN、微信公众号网页版、微博头条文章、抖音图文、百家号、搜狐号、思否 SegmentFault、开源中国 OSChina、豆瓣日记、雪球专栏、微信视频号图文、Medium、Substack。
- **双层多账号隔离与引导式扫码登录**：
  - 本地 WebCrypto AES-GCM-256 加密 Session Vault（Cookie 永不上传服务端）；
  - 按平台串行互斥锁事务切换（备份主会话 → 恢复目标槽位 → 强制 `platformUserId` 防串号校验 → 同步 → 自动续期 Cookie → 还原主会话）；
  - 支持一键导入当前浏览器账号、引导式添加新账号、过期重登，以及 Dashboard 发布账号向导一键下拉绑定隔离账号槽位；同时支持多 Chrome Profile 物理隔离高风控矩阵账号。

## [4.0.0] - 2026-12-02

> **Breaking Release**：v4 是一次面向自托管 Node + Docker 环境的完整架构现代化升级，移除 Cloudflare / Wrangler / D1 / R2 与 Vite+ (`vp`) 工具链，不提供旧版表结构与旧 API 兼容层。

### 架构与工程现代化

- **标准 pnpm + Vite 工具链**：移除 `vite-plus` (`vp`) 与 Cloudflare 栈，统一使用 `pnpm`、`vite 8`、`vitest 5`、`oxlint`、`oxfmt`、`tsx`、`TypeScript strict: true`。
- **模块化单体收口**：将分散的 8 个内部包收口至 `apps/server/src`（使用 Node `#imports` 子路径别名），保留 `packages/contracts` 单一契约包。
- **Drizzle ORM + better-sqlite3**：以 29 张规范化关系表与 `apps/server/drizzle` 迁移取代原 `node:sqlite` + JSON blob 存储。
- **Zod 单源契约 + Hono RPC**：请求/响应 Schema 全部收口至 `packages/contracts`，Dashboard 迁移至强类型 `hc<AppType>()` 客户端，清理非标准命名并统一使用 `hono/streaming` `streamSSE`。
- **CI / Docker 更新**：重写 `Dockerfile`、`.github/workflows/{ci,release,docs-pages}.yml` 与 `docker-compose.relay.yml`。

### 文章生产与多渠道发布升级

- **主流程 ReAct 加固与清理**：
  - 修复 `fetch_source` 缺少 `observe` 导致崩溃恢复丢失素材的问题；
  - `fetch_source` / `read_workspace_materials` 上下文自动摘要裁剪，长正文按需通过 `read_material_content` 分段读取；
  - `locate_material_quotes` 升级为精确子串 + 词元 + bigram 混合定位，改善跨语种引用召回；
  - 移除 `enhancementToolIds` 二次外部润色调用，内置自然写作与去 AI 味铁律；
  - 彻底移除旧固定流水线（`researcher / writer / transformer`）与主流程空转的 `assetRequests / resolveAssets`，`ContentPlanTemplate` 统一更名为 `ContentStrategy`。
- **`WritingStyle`（写作风格）与受控平台改写**：
  - 新增 `WritingStyle` 实体（含 5 套开箱内置预设 + 自定义 CRUD `/api/writing-styles` + Dashboard `/publishing/styles` 页面）；
  - `PublicationRunner` 在 `adapter.prepare` 之前接入带检查点的 `adapt` 受控改写步骤，强制使用 `ArticleCompiler` 对原冻结证据重校验；
  - 排版模板支持省略 `templateVersionId` 自动追踪 `activeVersionId`，并统一发布账号与内容方案目的地的呈现配置。
- **异步生图 `submit / poll` 拆解与多目的地并发**：
  - `ImageClient` 拆出一次性 `submit` / `poll` 能力，移除 `DashScopeImageClient` 内的阻塞轮询循环，改由 `generateImageWithPolling` 带检查点编排，崩溃恢复不重复扣费；
  - `PublicationRunner` 多目的地发布改为有界并发执行（默认并发度 3），保持结果顺序确定性与错误隔离。

### 核心业务可靠性加固

- 新增时区感知 `AutomationScheduler`（基于 `croner`，确定性 Job ID 保证幂等）。
- 新增 `TaskStore.resolve`、`(packageId, destinationId)` 回执台账与 `POST /api/runs/:runId/destinations/:destinationId/reconcile` 人工核销端点。
- 微信发布：歧义错误归 `Unknown`、token 单飞与 42001/40014 自动刷新重取、移除伪造草稿短链并标明 `draft` 阶段、动态 HTML 增加正文段落覆盖率门禁。
- 连接器：新增 SSRF URL 策略、凭据 query/body 覆盖保护、缓冲请求 120s 默认超时。
- ChatBot：上下文 checkpoint 累积、Turn 归属 CAS 结算、原子预览追加与独立预览回执 HMAC 密钥。

## [2.0.7] - 2026-06-04

### Cloudflare 发布稳定性

- 修复 Cloudflare 真实发布在封面生成失败后仍可能因子请求数耗尽而失败的问题。
- 封面生成失败或超时时改为直接使用内置默认封面 `mediaId` 兜底，不再通过
  relay/微信上传接口二次获取默认封面，避免在 Worker 子请求数接近上限时
  继续发起网络请求。
- 封面服务测试覆盖生成失败和生成 hang 住时都不再调用默认封面上传接口。

## [2.0.6] - 2026-06-04

### 发布稳定性

- 修复真实发布时可能卡在封面生成的问题：封面图片生成、封面上传和默认封面上传都增加
  明确超时预算，生成异常或超时会自动回退默认封面，避免卡住整个发布流程。
- 阿里云图片生成 provider 增加提交任务、查询任务、同步多模态请求和异步任务总等待
  超时，DashScope 长时间无响应时会尽快失败并交给上层兜底。
- 补充封面生成 hang 住时的回退单测，确保后续不会再次阻塞真实发布。
- 修正抓取服务单测中的固定日期和缺失 source 类型字段，避免测试随时间漂移误报。

## [2.0.5] - 2026-06-02

### 内容身份质量闭环

- 新增多身份矩阵能力，每个内容身份可以维护独立的定位、目标读者、语气风格、
  标题偏好、默认文章方案和来源分组。
- 新增身份级运行时解析，矩阵内容包
  会按内容身份读取专属画像、来源分组和默认参数，
  同一批素材可生成不同主线和不同文章形态。
- 新增账号学习快照
  artifact，记录本次生成前读取到的身份画像、历史文章、人工反馈、
  主题取舍和来源信号，便于解释系统为什么这样选题和写作。
- 新增身份洞察 API 和 Dashboard
  内容身份页，展示身份画像完整度、最近运行、质量趋势、 反馈统计、微信 relay
  检查状态和下一步建议。

### 选题、审稿与人工反馈

- 新增选题工作台，按主题聚类、评分、编辑决策和身份适配组织内容，支持将主题标记为
  `lead`、`adopt` 或 `skip`。
- 新增 run 级人工反馈，支持对每次生成结果标记 `good`、`ok`、`bad` 并记录原因。
- 主题反馈和 run
  反馈会按内容身份入账，下一次选题时用于提升相似主线、适度采用相似主题、
  或硬降级曾被跳过的重复主题。
- 质量复盘链路增强，文章会经历质量审稿、可控修订、质量门禁和最终发布决策；低质量
  真实发布可由配置或显式 force publish 覆盖。
- 发布后的文章记忆会记录标题、主论点、关键词、主题、来源 URL、质量分和发布状态，
  为后续身份级学习提供数据基础。

### 稳定性与数据获取

- LLM provider 错误分类更精确，网络、超时、鉴权、限流和配额错误不再被误判为普通
  JSON 结构错误，减少无效纠偏重试。
- 内容排序在 LLM 不可用时会回退到本地可解释排序，并优先选择近期、信息密度高的
  原始文章，降低列表页被误选为主线的概率。
- 普通数据源和列表页抓取增加截断、展开和候选过滤，OpenAI News 一类索引页会优先
  展开具体文章再参与选题。
- 草稿兜底逻辑会清理内部编辑字段，避免 `章节目标`、`待核对编辑要点`
  等内部标签泄漏 到最终公众号 HTML。

### Dashboard 与运行体验

- Dashboard 增强内容身份、运行阶段、质量复盘、运行反馈、身份学习依据和产物预览。
- 运行入口支持单身份运行和多身份矩阵内容包，矩阵批次会生成身份对比 artifact。
- 运行列表和详情页展示内容身份、文章方案、质量分、发布状态、步骤产物和人工反馈入口。
- 配置页补充质量门禁 force publish
  配置项，支持后续生产运行按配置决定是否强制发布。

### Cloudflare 与存储

- Cloudflare / D1 / SQLite 存储补齐账号作用域字段、账号 ops 状态和主题反馈表。
- Cloudflare Worker、本地服务和 Dashboard API
  对齐账号、矩阵运行、反馈、账号洞察和 runtime config 管理接口。
- 新增 migration：账号级编辑记忆字段、公众号 ops JSON、主题反馈表。

### 验证

- 已通过 `deno task verify`：类型检查、Dashboard 构建、架构边界检查和 194
  个测试全部通过。
- 已通过多账号真实 dry-run：`default` 与 `engineering-lab`
  两个账号均成功，质量分分别为 91 / 92，主线主题和文章形态均已拉开差异。

## [1.0.10] - 2026-05-22

### Dashboard 工程化

- 新增独立 `dashboard/` 前端工程，使用 React、Vite、TypeScript 和 Tailwind CSS
  构建运行看板，不再使用原来的内联 HTML 作为主实现。
- Dashboard 固定挂载到 `/dashboard`，本地服务、Docker 镜像和 Cloudflare Worker
  使用同一套构建产物。
- 新增 API key 登录页，密钥仅保存在浏览器 `sessionStorage`，后续请求通过
  `Authorization: Bearer <key>` 调用后端 API。
- 首页展示运行环境、健康状态、脱敏配置摘要、最近运行和当前存储 / workflow
  状态，便于快速判断部署是否可用。
- 运行列表支持状态筛选、手动刷新和自动刷新；运行详情展示步骤时间线、状态、耗时、
  attempt、错误信息、summary 和产物列表。
- Artifact 面板支持 HTML、JSON、文本和图片预览，所有产物仍通过认证 API 读取，
  不直接公开本地目录或 R2 bucket。
- 触发任务弹窗默认执行 dry-run；真实发布必须勾选确认并发送
  `forcePublish: true`，降低误发布风险。

### API 与服务端

- 本地服务新增 `GET /api/health`，与 Cloudflare Worker 健康检查接口保持一致。
- 新增 `GET /api/config/summary`，仅返回脱敏后的运行配置摘要，不暴露 provider
  secret。
- 本地服务新增 dashboard 静态资源托管。存在 `dist/dashboard`
  时直接读取；缺少构建产物时返回提示页。
- Cloudflare Worker 新增 Workers Static Assets 支持，`/dashboard` 和
  `/dashboard/*` 直接托管前端资源，`/api/*` 继续走 Worker 后端逻辑。
- Cloudflare Worker 同步支持 `/api/config/summary`，Dashboard 在本地、Docker 和
  Cloudflare 下使用一致 API。
- 微信文章 workflow 识别 `forcePublish`，Dashboard 二次确认后可以覆盖默认
  dry-run 配置并创建微信公众号草稿。

### 部署体验

- Dockerfile 在镜像构建阶段自动构建 dashboard，GHCR
  镜像内置控制台，部署后可直接访问 `/dashboard`。
- Docker 基础镜像固定为 Deno `2.7.14`，满足 Vite 8 对 Node 兼容 API 的要求。
- Docker 默认启动命令改为 `deno task dev`，避免引用已删除的旧 `start` 任务。
- `wrangler.jsonc` 增加 Workers Static Assets 绑定，Cloudflare 部署会同时上传
  dashboard 静态资源。
- `deno task cf dry-run` 和 `deno task cf deploy` 会自动先构建 dashboard，再执行
  Wrangler 打包或部署。
- 文档站构建改为 Deno 直接驱动 VitePress，GitHub Pages workflow 不再依赖
  Node/npm 安装步骤。
- 删除 `package.json` 和 `package-lock.json`，项目命令、文档站、Dashboard 和
  Wrangler 入口统一由 Deno task / npm compatibility 执行。
- 微信 relay 继续支持源码运行、Docker 运行和 systemd 保活安装；systemd 模板和
  compose 配置统一使用新的 `deno task relay` 入口。

### 命令行体验

- 新增基于 pnpm/Node 的统一任务入口 `scripts/trendpublish.mjs`。
- 任务入口由声明式命令树维护，不再手写 if/else 分发。
- 精简 `deno task` 公共命令，只保留日常入口：`dev`、`doctor`、`verify`、`test`、
  `article`、`preview`、`relay`、`docker`、`cf`、`build`、`dashboard`、`docs`。
- 将大量重复别名收敛为参数式子命令：
  - `deno task article --dry-run`
  - `deno task docker logs`
  - `deno task docker relay`
  - `deno task docker relay logs`
  - `deno task cf dry-run`
  - `deno task cf migrate`
  - `deno task cf deploy`
  - `deno task relay install`
  - `deno task relay systemd`
  - `deno task docs build`
  - `deno task dashboard build`
- 暂时保留 `deno task weixin:relay` 作为兼容别名，避免已经安装的旧 systemd
  服务立即失效。

### 文档

- 重写 README 常用命令和部署说明，突出 Deno-only、Docker、Cloudflare、relay 和
  dashboard 的推荐入口。
- 更新 `docs/deployment.md`，补充 Docker 推荐部署和 Cloudflare dashboard
  静态资源说明。
- 补充 relay 源码部署、Docker 部署、systemd 保活安装，以及新的参数式命令。
- 更新快速开始、配置说明、帮助文档和 JSON-RPC API 文档，统一使用
  `deno task article --dry-run`、`deno task cf deploy` 等新命令。
- 文档中不再推荐 npm 命令、旧 `article:dry`、旧 `cf:*`、旧 `docker:*` 或旧
  `relay:*` 任务。

### 验证

- 已通过 `deno task verify`：格式检查、lint、后端类型检查、dashboard 类型检查、
  dashboard 生产构建和 78 个测试全部通过。
- 已通过 `deno task doctor`：当前配置 0 个失败，提醒项仅为 Cloudflare
  绑定、通知渠道、未启用向量去重。
- 已通过 `deno task docs build`：VitePress 文档站可以正常构建。
- 已通过 `deno task cf dry-run`：Wrangler 能识别 Worker、Workflow、KV、D1 和
  Workers Static Assets 绑定。沙箱环境下 Wrangler 写本地日志会出现 EPERM 提示，
  但 dry-run 打包本身成功。

## [1.0.9] - 2026-05-21

### 架构与配置

- 重构项目为以 `src/app/weixin-article` 组装、`features/weixin-article`
  承载业务、 `integrations` 适配外部服务、`core/ports` 定义端口的模块化结构。
- 使用 `trendpublish.config.ts` 作为唯一运行配置入口，移除旧环境变量配置兼容，
  配置类型提供中文 TSDoc 和更完整的字段提示。
- 收敛配置模型：`providers` 只保留凭证和 provider 默认参数，功能开关与 provider
  选择统一放入 `features.article`。
- 新增 `features.article.notifications.channels`，通知渠道由 feature 显式启用，
  `providers.notify.*` 只保存 webhook / URL。
- 新增 URL 数据源前缀和 `fetchGroups` 抓取分组，支持按分组顺序 fallback。
- 将向量去重、图片生成、发布、通知和抓取能力通过 port / registry / app
  组装层注入，减少业务层对具体实现的依赖。

### 微信文章工作流

- 聚焦微信文章发布流程，移除旧的非文章工作流和按周 workflow 机制。
- 新增多套提示词风格：`technology`、`general`、`business`、`product`、
  `developer`、`research`，统一影响排序、摘要、标题、动态模板和配图提示词。
- 新增正文 AI 智能配图能力，可通过 `features.article.bodyImages` 开关控制。
- 优化 LLM 输出清理，统一兼容 `<think>`、Markdown fence、JSON 包裹文本等响应。
- 标题生成失败时使用本地兜底标题，降低发布链路失败率。
- 封面图和正文配图失败时保持 workflow 可继续，减少外部生图服务波动影响。

### 发布与文档

- 更新 `deno task`：推荐 `doctor`、`verify`、`preview`、`article:dry`。
- 更新 README、配置文档、架构文档、模板文档和快速开始，统一说明新配置结构。
- 新增 release readiness 静态检查，防止旧配置名、旧路径和已删除 workflow
  回流到文档或示例。
- 修复 GitHub Release workflow，改为编译 `src/index.ts` 并包含新的微信模板目录。
- 调整生产部署 workflow 为手动触发，避免 release tag 自动触发旧部署流程。

## [1.0.8] - 2026-05-21

### 微信文章模板

- 新增 `dynamic` 微信文章模板，支持根据文章内容调用 AI 实时生成公众号内联 HTML。
- 新增动态模板后处理与校验，清理公众号不兼容标签和属性，并在生成失败时回退
  `minimal`。
- 简化模型配置，内容排序、摘要、标题和动态模板默认统一使用 `providers.ai` 配置。
- 新增 `deno task doctor` 配置体检命令，方便快速定位缺失配置。
- 新增 `deno task preview:weixin` 微信模板预览命令。
- 新增 `deno task run:article:dry` 微信文章 dry-run 调试模式，跳过发布并输出本地
  HTML。
- 统一清理 LLM 输出中的 `<think>` 和 Markdown
  代码围栏，覆盖排序、摘要、标题、动态模板与内容润色。
- 拆分微信文章标题、封面、渲染和 dry-run 输出逻辑，降低 workflow 主流程复杂度。
- 新增 `longform`、`product`、`minimal`、`darktech` 四套微信文章模板。
- 优化 `default`、`modern`、`tech`、`mianpro` 模板的公众号兼容性与排版层级。
- 将微信模板结构统一调整为更适合公众号编辑器的内联样式与 `section` 标签。
- 更新模板预览测试，使用稳定占位图生成本地预览，避免示例图片失效。
- 更新模板展示文档，补充所有微信文章模板截图与
  `features.article.renderer.template` 可选值。

## [1.0.2] - 2024-03-11

### 内容排名和工作流优化

- 优化内容排名系统
  - 更新内容排名提示词，调整评分权重
  - 在用户提示中添加图片URL日志记录
  - 改进ID解析机制，提升内容排名结果的一致性
- 增强微信工作流程
  - 添加内容过滤功能
  - 实现动态文章数量配置
  - 增加调试日志记录
  - 优化内容处理的错误处理机制

### 文章渲染和图片处理增强

- 改进文章模板渲染系统
  - 新增`processArticleContent`方法，支持段落间自动插入图片
  - 更新基础模板渲染器，支持数据预处理
  - 优化文章模板，移除默认文本缩进
  - 重命名`ArticleTemplateRenderer`为`WeixinArticleTemplateRenderer`
- 微信图片处理优化
  - 实现`uploadContentImage`方法，支持微信图片上传
  - 重构`WeixinImageProcessor`，改进图片处理方法

### Twitter爬虫增强

- 增加媒体内容支持
  - 添加Media和Size接口定义
  - 实现推文媒体内容提取
  - 支持引用推文的内容和媒体提取
- 性能优化
  - 将推文获取限制从10条增加到20条
  - 改进错误日志记录
  - 优化配置刷新机制

### 配置管理

- 新增文章数量配置
  - 在旧配置示例中添加文章数量配置项
  - 更新README.md文档，添加相关配置说明

### 依赖更新

- 升级axios至1.8.2版本
- 更新npm源配置，优化包管理
- 移除husky包依赖

### 类型系统优化

- 重构模板类型定义
  - 将`template.type.ts`重命名为`article.type.ts`
  - 新增`GeneratedTemplate`和`WeixinTemplate`接口
  - 更新相关文件的导入路径

### 文档更新

- 更新环境变量配置说明
- 完善README文档

## [1.0.0] - 2024-03-05

### 架构优化

- 重构LLM工厂模式，提升代码复用性和可维护性
  - 实现统一的LLM提供者接口，支持多种AI服务商
  - 优化模型切换机制，支持动态指定模型名称
  - 增强错误处理和重试机制

- 增强模型配置灵活性
  - 多模型配置支持：可在配置中为同一提供商定义多个可用模型
    - 使用竖线分隔多个模型名称，例如：`DEEPSEEK_MODEL="deepseek-chat|deepseek-reasoner"`
    - 默认使用列表中的第一个模型
  - 指定特定模型支持：可在使用LLM提供商时指定特定模型
    - 使用格式：`提供商:模型名称`，例如：`DEEPSEEK:deepseek-reasoner`
    - 适用于所有支持指定模型的配置项

- LLM工厂类技术改进
  - 重构getLLMProvider方法，支持解析`PROVIDER:model`格式的配置
  - 优化提供商缓存机制，使用`PROVIDER:model`作为缓存键
  - 添加配置字符串解析方法

- OpenAI兼容LLM类增强
  - 添加多模型支持和管理
  - 新增模型选择和查询方法：
    - `setModel(model: string)`：设置当前使用的模型
    - `getModel()`：获取当前使用的模型
    - `getAvailableModels()`：获取所有可用模型列表
  - 支持在请求时通过options指定模型

### 功能增强

- 优化AISummarizer模块
  - 重构摘要生成接口，支持自定义语言和长度
  - 增加JSON格式响应支持，提升数据处理效率
  - 完善错误处理机制，提供更详细的错误信息

- 改进ContentRanker模块
  - 优化内容排名算法，提升准确性
  - 支持自定义排名规则和权重
  - 增加批量处理能力

### 工具类优化

- 封装RetryUtil工具类
  - 实现统一的重试机制，支持自定义重试策略
  - 添加指数退避算法，优化重试间隔
  - 提供详细的重试日志，便于问题排查

### 配置管理

- 重构环境变量配置
  - 优化配置项结构，提升可维护性
  - 支持多环境配置，便于开发和部署
  - 完善配置文档，提供详细的配置说明

### 其他改进

- 优化项目目录结构，提升代码组织性
- 更新依赖包版本，修复潜在安全问题
- 完善错误处理机制，提供更友好的错误提示
- 增加单元测试覆盖率，提升代码质量

### 文档更新

- 更新环境变量配置文档
- 完善API接口文档
- 添加开发指南和最佳实践

### 依赖更新

- 升级sharp至0.33.5
- 升级mysql2至3.12.0
- 升级typeorm至0.3.20
- 升级其他依赖包到最新稳定版本
