import { expect, test } from "vitest";
import { ChannelId, ChannelSupportTier, ChannelTransport } from "@trendpublish/contracts";
import { createCoreChannelRegistrations } from "./core-channels.ts";
import { createExtendedChannelRegistrations } from "./extended-channels.ts";
import { createExtensionChannelRegistrations } from "./extension-channels.ts";
import { createGlobalChannelRegistrations } from "./global-channels.ts";
import { WEIXIN_CHANNEL_DEFINITION } from "./weixin-profile.ts";

const EXPECTED_STABLE_API_IDS = [
  ChannelId.WeixinOfficialAccount,
  ChannelId.GitHubMarkdown,
  ChannelId.Ghost,
  ChannelId.WordPress,
  ChannelId.Webhook,
  ChannelId.TelegramChannel,
  ChannelId.Discord,
  ChannelId.Yuque,
  ChannelId.Notion,
  ChannelId.Postiz,
  ChannelId.Bluesky,
  ChannelId.Mastodon,
  ChannelId.Devto,
  ChannelId.Hashnode,
].sort();

const EXPECTED_STABLE_EXTENSION_IDS = [
  ChannelId.Zhihu,
  ChannelId.Juejin,
  ChannelId.Jianshu,
  ChannelId.Cnblogs,
  ChannelId.Bilibili,
  ChannelId.Xiaohongshu,
  ChannelId.Toutiao,
  ChannelId.Csdn,
].sort();

const EXPECTED_EXPERIMENTAL_EXTENSION_IDS = [
  ChannelId.WeixinWeb,
  ChannelId.Weibo,
  ChannelId.Douyin,
  ChannelId.Baijiahao,
  ChannelId.Sohu,
  ChannelId.Segmentfault,
  ChannelId.Oschina,
  ChannelId.Douban,
  ChannelId.Xueqiu,
  ChannelId.WeixinChannels,
  ChannelId.Medium,
  ChannelId.Substack,
].sort();

test("all 34 channels declare explicit support tiers: 22 stable (14 API + 8 dedicated extension) and 12 experimental", () => {
  const noop = async () => {
    throw new Error("not invoked in catalog test");
  };
  const definitions = [
    WEIXIN_CHANNEL_DEFINITION,
    ...createCoreChannelRegistrations({
      resolveWebhookClient: noop,
      resolveGitHubClient: noop,
      resolveGhostClient: noop,
      resolveWordPressClient: noop,
      assetLoader: { load: noop },
    }).map((item) => item.definition),
    ...createExtendedChannelRegistrations({
      resolveTelegramClient: noop,
      resolveDiscordClient: noop,
      resolveYuqueClient: noop,
      resolveNotionClient: noop,
      resolvePostizClient: noop,
      assetLoader: { load: noop },
    }).map((item) => item.definition),
    ...createGlobalChannelRegistrations({
      resolveBlueskyClient: noop,
      resolveMastodonClient: noop,
      resolveDevtoClient: noop,
      resolveHashnodeClient: noop,
      assetLoader: { load: noop },
    }).map((item) => item.definition),
    ...createExtensionChannelRegistrations({
      resolveClient: noop,
      dispatcher: { resolveExecutorConnectionId: noop, enqueue: noop },
    }).map((item) => item.definition),
  ];

  expect(definitions).toHaveLength(34);
  for (const def of definitions) {
    expect([ChannelSupportTier.Stable, ChannelSupportTier.Experimental]).toContain(def.tier);
  }

  const stableApi = definitions
    .filter(
      (def) =>
        def.tier === ChannelSupportTier.Stable && def.transports?.includes(ChannelTransport.Api),
    )
    .map((def) => def.id)
    .sort();
  const stableExtension = definitions
    .filter(
      (def) =>
        def.tier === ChannelSupportTier.Stable &&
        def.transports?.includes(ChannelTransport.Extension),
    )
    .map((def) => def.id)
    .sort();
  const experimentalExtension = definitions
    .filter((def) => def.tier === ChannelSupportTier.Experimental)
    .map((def) => def.id)
    .sort();

  expect(stableApi).toEqual(EXPECTED_STABLE_API_IDS);
  expect(stableExtension).toEqual(EXPECTED_STABLE_EXTENSION_IDS);
  expect(experimentalExtension).toEqual(EXPECTED_EXPERIMENTAL_EXTENSION_IDS);
  expect(stableApi.length + stableExtension.length).toBe(22);
  expect(experimentalExtension.length).toBe(12);
});
