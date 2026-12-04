import { ConnectorRegistry } from "../registry.ts";
import { browserExtensionConnector, extensionChannelConnectors } from "./browser-extension.ts";
import { dashScopeConnector } from "./dashscope.ts";
import { geminiConnector } from "./gemini.ts";
import { openAICompatibleConnector } from "./openai-compatible.ts";
import { miniMaxConnector } from "./minimax.ts";
import { barkConnector, dingTalkConnector, feishuConnector } from "./notifications.ts";
import {
  ghostPublishConnector,
  githubMarkdownConnector,
  webhookPublishConnector,
  wordpressPublishConnector,
} from "./publishing-core.ts";
import {
  discordPublishConnector,
  notionPublishConnector,
  postizGatewayConnector,
  postizPublishConnector,
  telegramChannelConnector,
  yuquePublishConnector,
} from "./publishing-extended.ts";
import {
  blueskyPublishConnector,
  devtoPublishConnector,
  hashnodePublishConnector,
  mastodonPublishConnector,
} from "./publishing-global.ts";
import { weixinOfficialAccountConnector, weixinRelayConnector } from "./weixin.ts";
import { sourceConnectors } from "./sources.ts";
import { feedConnectors } from "./source-feeds.ts";
import { multimodalSourceConnectors } from "./source-multimodal.ts";

export * from "./browser-extension.ts";
export * from "./openai-compatible.ts";
export * from "./gemini.ts";
export * from "./dashscope.ts";
export * from "./minimax.ts";
export * from "./notifications.ts";
export * from "./publishing-core.ts";
export * from "./publishing-extended.ts";
export * from "./publishing-global.ts";
export * from "./weixin.ts";
export * from "./sources.ts";
export * from "./source-feeds.ts";
export * from "./source-multimodal.ts";
export * from "./source-parsers.ts";

export const builtInConnectors = [
  openAICompatibleConnector,
  geminiConnector,
  dashScopeConnector,
  miniMaxConnector,
  barkConnector,
  dingTalkConnector,
  feishuConnector,
  browserExtensionConnector,
  postizGatewayConnector,
  weixinOfficialAccountConnector,
  weixinRelayConnector,
  githubMarkdownConnector,
  ghostPublishConnector,
  wordpressPublishConnector,
  devtoPublishConnector,
  hashnodePublishConnector,
  webhookPublishConnector,
  telegramChannelConnector,
  discordPublishConnector,
  blueskyPublishConnector,
  mastodonPublishConnector,
  yuquePublishConnector,
  notionPublishConnector,
  postizPublishConnector,
  ...extensionChannelConnectors,
  ...sourceConnectors,
  ...feedConnectors,
  ...multimodalSourceConnectors,
];

export function createBuiltInConnectorRegistry(): ConnectorRegistry {
  return new ConnectorRegistry(builtInConnectors);
}
