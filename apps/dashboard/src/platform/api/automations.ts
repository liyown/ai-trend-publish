import { api, parseJson } from "./client.ts";
import type { Automation, JobRecord, RunRecord, SaveAutomationPayload } from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const listAutomations = (page = 1, pageSize = 20): Promise<PageResult<Automation>> =>
  parseJson(
    api.api.automations.$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const createAutomation = (body: SaveAutomationPayload) =>
  parseJson<{ automation: Automation }>(api.api.automations.$post({ json: body }));

export const updateAutomation = (id: string, body: SaveAutomationPayload) =>
  parseJson<{ automation: Automation }>(
    api.api.automations[":id"].$patch({ param: { id }, json: body }),
  );

export const deleteAutomation = (id: string) =>
  parseJson<{ success: boolean }>(api.api.automations[":id"].$delete({ param: { id } }));

export const startAutomationRun = (id: string, body: { requestedTopic?: string } = {}) =>
  parseJson<{ job: JobRecord; run: RunRecord }>(
    api.api.automations[":id"].run.$post({ param: { id }, json: body }),
  );
