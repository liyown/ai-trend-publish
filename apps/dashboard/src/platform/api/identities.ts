import { api, parseJson } from "./client.ts";
import type { ContentIdentity, SaveIdentityPayload } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listIdentities = (page = 1, pageSize = 20): Promise<PageResult<ContentIdentity>> =>
  parseJson(
    api.api.identities.$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const createIdentity = (body: SaveIdentityPayload) =>
  parseJson<{ identity: ContentIdentity }>(api.api.identities.$post({ json: body }));

export const updateIdentity = (id: string, body: SaveIdentityPayload) =>
  parseJson<{ identity: ContentIdentity }>(
    api.api.identities[":id"].$patch({ param: { id }, json: body }),
  );

export const deleteIdentity = (id: string) =>
  parseJson<{ success: boolean }>(api.api.identities[":id"].$delete({ param: { id } }));
