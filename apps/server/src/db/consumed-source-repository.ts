import { createHash } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { DrizzleDatabase } from "./client.ts";
import { consumedSources } from "./schema.ts";

export type ConsumedSourceScopeKind = "identity" | "plan";

export interface ConsumedSourceRecord {
  id: string;
  scopeKind: ConsumedSourceScopeKind;
  scopeId: string;
  urlHash: string;
  canonicalUrl: string;
  title?: string;
  embedding?: number[];
  jobId: string;
  packageId: string;
  consumedAt: string;
}

export interface ConsumedSourceStore {
  record(input: {
    scopes: Array<{ kind: ConsumedSourceScopeKind; id: string }>;
    urls: Array<{ url: string; title?: string; embedding?: number[] }>;
    jobId: string;
    packageId: string;
    consumedAt?: string;
  }): Promise<void>;
  findCoveredUrlHashes(
    scopes: Array<{ kind: ConsumedSourceScopeKind; id: string }>,
    urls: string[],
  ): Promise<Set<string>>;
  listRecent(
    scopeKind: ConsumedSourceScopeKind,
    scopeId: string,
    limit?: number,
  ): Promise<ConsumedSourceRecord[]>;
  listAllRecent?(limit?: number): Promise<ConsumedSourceRecord[]>;
  removeById?(id: string): Promise<boolean>;
  clearAll?(): Promise<number>;
}

const TRACKING_PARAM_PREFIXES = [
  "utm_",
  "spm",
  "from",
  "ref",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
];

export function canonicalizeSourceUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    parsed.hash = "";
    parsed.hostname = parsed.hostname.toLowerCase();
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (TRACKING_PARAM_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(prefix))) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    parsed.pathname = pathname;
    return parsed.toString();
  } catch {
    return trimmed.toLowerCase();
  }
}

export function hashCanonicalUrl(rawUrl: string): string {
  return createHash("sha256").update(canonicalizeSourceUrl(rawUrl)).digest("hex").slice(0, 32);
}

export class DrizzleConsumedSourceStore implements ConsumedSourceStore {
  constructor(private readonly db: DrizzleDatabase) {}

  async record(input: {
    scopes: Array<{ kind: ConsumedSourceScopeKind; id: string }>;
    urls: Array<{ url: string; title?: string; embedding?: number[] }>;
    jobId: string;
    packageId: string;
    consumedAt?: string;
  }): Promise<void> {
    if (!input.scopes.length || !input.urls.length) return;
    const consumedAt = input.consumedAt ?? new Date().toISOString();
    const dedupedUrls = new Map<
      string,
      { canonicalUrl: string; title?: string; embedding?: number[] }
    >();
    for (const item of input.urls) {
      if (!item.url.trim()) continue;
      const canonicalUrl = canonicalizeSourceUrl(item.url);
      const urlHash = hashCanonicalUrl(canonicalUrl);
      if (!dedupedUrls.has(urlHash)) {
        dedupedUrls.set(urlHash, {
          canonicalUrl,
          title: item.title,
          embedding: item.embedding,
        });
      }
    }
    for (const scope of input.scopes) {
      if (!scope.id.trim()) continue;
      for (const [urlHash, meta] of dedupedUrls.entries()) {
        const existing = this.db
          .select({ id: consumedSources.id })
          .from(consumedSources)
          .where(
            and(
              eq(consumedSources.scopeKind, scope.kind),
              eq(consumedSources.scopeId, scope.id),
              eq(consumedSources.urlHash, urlHash),
            ),
          )
          .get();
        if (existing) {
          this.db
            .update(consumedSources)
            .set({
              title: meta.title ?? null,
              embedding: meta.embedding ?? null,
              jobId: input.jobId,
              packageId: input.packageId,
              consumedAt,
            })
            .where(eq(consumedSources.id, existing.id))
            .run();
        } else {
          this.db
            .insert(consumedSources)
            .values({
              id: `cs_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`,
              scopeKind: scope.kind,
              scopeId: scope.id,
              urlHash,
              canonicalUrl: meta.canonicalUrl,
              title: meta.title ?? null,
              embedding: meta.embedding ?? null,
              jobId: input.jobId,
              packageId: input.packageId,
              consumedAt,
            })
            .run();
        }
      }
    }
  }

  async findCoveredUrlHashes(
    scopes: Array<{ kind: ConsumedSourceScopeKind; id: string }>,
    urls: string[],
  ): Promise<Set<string>> {
    const result = new Set<string>();
    if (!scopes.length || !urls.length) return result;
    const hashes = [...new Set(urls.map((url) => hashCanonicalUrl(url)))];
    for (const scope of scopes) {
      if (!scope.id.trim()) continue;
      const rows = this.db
        .select({ urlHash: consumedSources.urlHash })
        .from(consumedSources)
        .where(
          and(
            eq(consumedSources.scopeKind, scope.kind),
            eq(consumedSources.scopeId, scope.id),
            inArray(consumedSources.urlHash, hashes),
          ),
        )
        .all();
      for (const row of rows) {
        result.add(row.urlHash);
      }
    }
    return result;
  }

  async listRecent(
    scopeKind: ConsumedSourceScopeKind,
    scopeId: string,
    limit = 100,
  ): Promise<ConsumedSourceRecord[]> {
    return this.db
      .select()
      .from(consumedSources)
      .where(and(eq(consumedSources.scopeKind, scopeKind), eq(consumedSources.scopeId, scopeId)))
      .orderBy(desc(consumedSources.consumedAt))
      .limit(Math.min(Math.max(limit, 1), 500))
      .all()
      .map(toConsumedRecord);
  }

  async listAllRecent(limit = 200): Promise<ConsumedSourceRecord[]> {
    return this.db
      .select()
      .from(consumedSources)
      .orderBy(desc(consumedSources.consumedAt))
      .limit(Math.min(Math.max(limit, 1), 500))
      .all()
      .map(toConsumedRecord);
  }

  async removeById(id: string): Promise<boolean> {
    return this.db.delete(consumedSources).where(eq(consumedSources.id, id)).run().changes > 0;
  }

  async clearAll(): Promise<number> {
    return this.db.delete(consumedSources).run().changes;
  }
}

function toConsumedRecord(row: typeof consumedSources.$inferSelect): ConsumedSourceRecord {
  return {
    id: row.id,
    scopeKind: row.scopeKind,
    scopeId: row.scopeId,
    urlHash: row.urlHash,
    canonicalUrl: row.canonicalUrl,
    ...(row.title ? { title: row.title } : {}),
    ...(row.embedding ? { embedding: row.embedding } : {}),
    jobId: row.jobId,
    packageId: row.packageId,
    consumedAt: row.consumedAt,
  };
}
