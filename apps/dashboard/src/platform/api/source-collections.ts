import { api, parseJson } from "./client.ts";
import type { SaveSourceCollectionPayload, SourceCollection } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listSourceCollections = (
  page = 1,
  pageSize = 20,
): Promise<PageResult<SourceCollection>> =>
  parseJson(
    api.api["source-collections"].$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const createSourceCollection = (body: SaveSourceCollectionPayload) =>
  parseJson<{ sourceCollection: SourceCollection }>(
    api.api["source-collections"].$post({ json: body }),
  );

export const updateSourceCollection = (id: string, body: SaveSourceCollectionPayload) =>
  parseJson<{ sourceCollection: SourceCollection }>(
    api.api["source-collections"][":id"].$patch({ param: { id }, json: body }),
  );

export const deleteSourceCollection = (id: string) =>
  parseJson<{ success: boolean }>(api.api["source-collections"][":id"].$delete({ param: { id } }));
