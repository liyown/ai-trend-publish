import { api, parseJson } from "./client.ts";
import type { ContentPlan, SaveContentPlanPayload } from "./types.ts";

export interface PageResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export const listContentPlans = (page = 1, pageSize = 20): Promise<PageResult<ContentPlan>> =>
  parseJson(
    api.api["content-plans"].$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const createContentPlan = (body: SaveContentPlanPayload) =>
  parseJson<{ contentPlan: ContentPlan }>(api.api["content-plans"].$post({ json: body }));

export const updateContentPlan = (id: string, body: SaveContentPlanPayload) =>
  parseJson<{ contentPlan: ContentPlan }>(
    api.api["content-plans"][":id"].$patch({ param: { id }, json: body }),
  );

export const deleteContentPlan = (id: string) =>
  parseJson<{ success: boolean }>(api.api["content-plans"][":id"].$delete({ param: { id } }));
