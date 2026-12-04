import { api, parseJson } from "./client.ts";
import type {
  ConsumedSourceItem,
  SaveSourcePayload,
  Source,
  SourcePackDefinition,
  SourcePreviewResult,
  SourceProbeResult,
  SourceSignal,
} from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export interface SourceListResponse extends PageResult<Source> {
  allTags: string[];
  packs: SourcePackDefinition[];
}

export const listSources = (
  page = 1,
  pageSize = 20,
  filters: { tag?: string; kind?: string; q?: string } = {},
): Promise<SourceListResponse> =>
  parseJson(
    api.api.sources.$get({
      query: {
        page: String(page),
        pageSize: String(pageSize),
        ...(filters.tag ? { tag: filters.tag } : {}),
        ...(filters.kind && filters.kind !== "all" ? { kind: filters.kind } : {}),
        ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
      },
    }),
  );

export const createSource = (body: SaveSourcePayload) =>
  parseJson<{ source: Source }>(api.api.sources.$post({ json: body }));

export const updateSource = (id: string, body: SaveSourcePayload) =>
  parseJson<{ source: Source }>(api.api.sources[":id"].$patch({ param: { id }, json: body }));

export const deleteSource = (id: string) =>
  parseJson<{ success: boolean }>(api.api.sources[":id"].$delete({ param: { id } }));

export const probeSource = (input: string) =>
  parseJson<{ probe: SourceProbeResult }>(api.api.sources.probe.$post({ json: { input } }));

export const previewDraftSource = (body: SaveSourcePayload) =>
  parseJson<{ preview: SourcePreviewResult }>(api.api.sources.preview.$post({ json: body }));

export const previewSavedSource = (id: string) =>
  parseJson<{ preview: SourcePreviewResult }>(
    api.api.sources[":id"].preview.$post({ param: { id } }),
  );

export const listSourceSignals = (id: string) =>
  parseJson<{ items: SourceSignal[] }>(
    api.api.sources[":id"].signals.$get({
      param: { id },
    }),
  );

export const applySourcePack = (packId: string) =>
  parseJson<{ created: Source[]; skipped: number; packName: string }>(
    api.api.sources.packs.apply.$post({ json: { packId } }),
  );

export const importOpml = (opml: string, tags: string[] = []) =>
  parseJson<{ created: Source[]; skipped: number; totalParsed: number }>(
    api.api.sources["import-opml"].$post({ json: { opml, tags } }),
  );

export const listConsumedSources = (q?: string) =>
  parseJson<{ items: ConsumedSourceItem[]; total: number }>(
    api.api.sources.consumed.$get({
      query: q?.trim() ? { q: q.trim() } : {},
    }),
  );

export const deleteConsumedSource = (id: string) =>
  parseJson<{ success: boolean }>(api.api.sources.consumed[":id"].$delete({ param: { id } }));

export const clearConsumedSources = () =>
  parseJson<{ success: boolean; removed: number }>(api.api.sources.consumed.$delete());
