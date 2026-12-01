import { api, parseJson } from "./client.ts";
import type {
  ContentPackageRunContext,
  JobRecord,
  PublicationDestinationSelection,
  RunRecord,
  StoredContentPackage,
} from "./types.ts";
import type { PageResult } from "./content-plans.ts";

export const startArticleGeneration = (body: { planId: string; requestedTopic?: string }) =>
  parseJson<{ job: JobRecord; run: RunRecord }>(api.api.articles.$post({ json: body }));

export const startPublication = (body: {
  packageId: string;
  destinations: PublicationDestinationSelection[];
}) => parseJson<{ job: JobRecord; run: RunRecord }>(api.api.publications.$post({ json: body }));

export const contentPackageRunContextKey = (packageId: string | undefined) =>
  ["content-packages", packageId, "run-context"] as const;

export const listContentPackages = (
  page = 1,
  pageSize = 20,
): Promise<PageResult<StoredContentPackage>> =>
  parseJson(
    api.api["content-packages"].$get({
      query: { page: String(page), pageSize: String(pageSize) },
    }),
  );

export const getContentPackageRunContext = (packageId: string): Promise<ContentPackageRunContext> =>
  parseJson(api.api["content-packages"][":id"]["run-context"].$get({ param: { id: packageId } }));
