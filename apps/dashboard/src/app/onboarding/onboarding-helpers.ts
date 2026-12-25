import {
  ChannelId,
  PublicationLayoutMode,
  type ChannelAccount,
  type ChannelDefinition,
  type PublicationDestinationSelection,
  type SaveChannelAccountPayload,
} from "#platform/api/types.ts";

export type WizardPhase = "model" | "starter" | "publish-account" | "first-publish";

export type WeixinOnboardingMode = "relay" | "direct";

export function resolveInitialWizardPhase(input: {
  hasModel: boolean;
  hasPlan: boolean;
  hasAccount: boolean;
}): WizardPhase {
  if (!input.hasModel) return "model";
  if (!input.hasPlan) return "starter";
  if (!input.hasAccount) return "publish-account";
  return "first-publish";
}

export function buildOnboardingWeixinAccountPayload(input: {
  mode: WeixinOnboardingMode;
  name: string;
  appId: string;
  appSecret: string;
  relayUrl?: string;
  relayToken?: string;
  usesManagedRelayToken?: boolean;
  httpProxy?: string;
}): SaveChannelAccountPayload {
  const name = input.name.trim() || "我的公众号";
  const appId = input.appId.trim();
  const appSecret = input.appSecret.trim();
  if (input.mode === "relay") {
    const relayUrl = (input.relayUrl ?? "").trim();
    const relayToken = (input.relayToken ?? "").trim();
    return {
      name,
      enabled: true,
      channel: ChannelId.WeixinOfficialAccount,
      connectorId: "weixin-relay",
      settings: { relayUrl },
      credentials: {
        appId,
        appSecret,
        ...(!input.usesManagedRelayToken && relayToken ? { relayToken } : {}),
      },
      publisher: {
        toolConnectionIds: [],
        layouts: { article: { mode: PublicationLayoutMode.Adaptive } },
        writingStyles: {},
      },
    };
  }
  const httpProxy = (input.httpProxy ?? "").trim();
  return {
    name,
    enabled: true,
    channel: ChannelId.WeixinOfficialAccount,
    connectorId: ChannelId.WeixinOfficialAccount,
    settings: {},
    credentials: {
      appId,
      appSecret,
      ...(httpProxy ? { proxyUrl: httpProxy } : {}),
    },
    publisher: {
      toolConnectionIds: [],
      layouts: { article: { mode: PublicationLayoutMode.Adaptive } },
      writingStyles: {},
    },
  };
}

export function buildOnboardingDestinations(
  selectedAccountIds: readonly string[],
  accounts: readonly ChannelAccount[],
  channels: readonly ChannelDefinition[],
): PublicationDestinationSelection[] {
  const channelById = new Map(channels.map((channel) => [channel.id, channel]));
  const selected = new Set(selectedAccountIds);
  return accounts
    .filter((account) => account.enabled !== false && selected.has(account.id))
    .map((account) => ({
      accountId: account.id,
      publicationType: channelById.get(account.channel)?.defaultPublicationType ?? "article",
    }));
}
