import { api, parseJson } from "./client.ts";
import type { KnowledgeBase, SaveKnowledgeBasePayload } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listKnowledgeBases = (page = 1, pageSize = 20): Promise<PageResult<KnowledgeBase>> =>
  parseJson(
    api.api["knowledge-bases"].$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const createKnowledgeBase = (body: SaveKnowledgeBasePayload) =>
  parseJson<{ knowledgeBase: KnowledgeBase }>(api.api["knowledge-bases"].$post({ json: body }));

export const updateKnowledgeBase = (id: string, body: SaveKnowledgeBasePayload) =>
  parseJson<{ knowledgeBase: KnowledgeBase }>(
    api.api["knowledge-bases"][":id"].$patch({ param: { id }, json: body }),
  );

export const deleteKnowledgeBase = (id: string) =>
  parseJson<{ success: boolean }>(api.api["knowledge-bases"][":id"].$delete({ param: { id } }));
