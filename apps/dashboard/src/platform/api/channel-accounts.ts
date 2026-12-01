import { api, parseJson } from "./client.ts";
import type { ChannelAccount, ConnectorCheckResult, SaveChannelAccountPayload } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listChannelAccounts = (
  page = 1,
  pageSize = 20,
  channel?: string,
): Promise<PageResult<ChannelAccount>> =>
  parseJson(
    api.api["channel-accounts"].$get({
      query: {
        page: String(page),
        pageSize: String(pageSize),
        ...(channel ? { channel } : {}),
      },
    }),
  );

export const getChannelAccount = (id: string) =>
  parseJson<{ channelAccount: ChannelAccount }>(
    api.api["channel-accounts"][":id"].$get({ param: { id } }),
  );

export const createChannelAccount = (body: SaveChannelAccountPayload) =>
  parseJson<{ channelAccount: ChannelAccount }>(api.api["channel-accounts"].$post({ json: body }));

export const updateChannelAccount = (id: string, body: SaveChannelAccountPayload) =>
  parseJson<{ channelAccount: ChannelAccount }>(
    api.api["channel-accounts"][":id"].$patch({ param: { id }, json: body }),
  );

export const deleteChannelAccount = (id: string) =>
  parseJson<{ success: boolean }>(api.api["channel-accounts"][":id"].$delete({ param: { id } }));

export const testChannelAccount = (body: SaveChannelAccountPayload, accountId?: string) =>
  parseJson<{ test: ConnectorCheckResult }>(
    api.api["channel-accounts"].test.$post({
      json: { ...body, accountId },
    }),
  );
