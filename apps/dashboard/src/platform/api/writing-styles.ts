import { api, parseJson } from "./client.ts";
import type { PageResult } from "./content-plans.ts";
import type { SaveWritingStylePayload, WritingStyle } from "./types.ts";

export const listWritingStyles = (
  page = 1,
  pageSize = 50,
  channel?: string,
): Promise<PageResult<WritingStyle>> =>
  parseJson<PageResult<WritingStyle>>(
    api.api["writing-styles"].$get({
      query: {
        page: String(page),
        pageSize: String(pageSize),
        ...(channel ? { channel } : {}),
      },
    }),
  );

export const createWritingStyle = (
  body: SaveWritingStylePayload,
): Promise<{ writingStyle: WritingStyle }> =>
  parseJson<{ writingStyle: WritingStyle }>(api.api["writing-styles"].$post({ json: body }));

export const updateWritingStyle = (
  id: string,
  body: SaveWritingStylePayload,
): Promise<{ writingStyle: WritingStyle }> =>
  parseJson<{ writingStyle: WritingStyle }>(
    api.api["writing-styles"][":id"].$patch({ param: { id }, json: body }),
  );

export const deleteWritingStyle = (id: string): Promise<{ success: true }> =>
  parseJson<{ success: true }>(api.api["writing-styles"][":id"].$delete({ param: { id } }));
