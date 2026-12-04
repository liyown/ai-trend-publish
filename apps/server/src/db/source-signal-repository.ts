import { and, desc, eq, gte, inArray, isNull, lt } from "drizzle-orm";
import type { SourceHealth, SourceSignal, SourceSignalOrigin } from "@trendpublish/contracts";
import type { DrizzleDatabase } from "./client.ts";
import { canonicalizeSourceUrl, hashCanonicalUrl } from "./consumed-source-repository.ts";
import { sourceSignals, sources } from "./schema.ts";

export interface UpsertSourceSignalInput {
  sourceId: string;
  sourceName: string;
  url: string;
  title: string;
  snippet?: string;
  content?: string;
  author?: string;
  publishedAt?: string;
  score?: number;
  mediaType?: "webpage" | "document" | "video" | "audio";
  origin: SourceSignalOrigin;
  embedding?: number[];
  fetchedAt?: string;
}

export interface StoredSourceSignal extends SourceSignal {
  embedding?: number[];
}

export interface SourceSignalStore {
  upsertMany(inputs: UpsertSourceSignalInput[]): Promise<StoredSourceSignal[]>;
  listBySource(
    sourceId: string,
    options?: { unconsumedOnly?: boolean; sinceIso?: string; limit?: number },
  ): Promise<StoredSourceSignal[]>;
  hasSeenUrlHashes(sourceId: string, urls: string[]): Promise<Set<string>>;
  findByUrlHashes?(sourceId: string, urls: string[]): Promise<Map<string, StoredSourceSignal>>;
  updateSourceHealth?(sourceId: string, health: SourceHealth): Promise<void>;
  markConsumed(sourceIds: string[], urls: string[], consumedAt?: string): Promise<void>;
  pruneOlderThan(cutoffIso: string): Promise<number>;
}

export class DrizzleSourceSignalStore implements SourceSignalStore {
  constructor(private readonly db: DrizzleDatabase) {}

  async upsertMany(inputs: UpsertSourceSignalInput[]): Promise<StoredSourceSignal[]> {
    if (!inputs.length) return [];
    const results: StoredSourceSignal[] = [];
    for (const input of inputs) {
      const trimmedUrl = input.url.trim();
      if (!trimmedUrl) continue;
      const canonicalUrl = canonicalizeSourceUrl(trimmedUrl);
      const urlHash = hashCanonicalUrl(canonicalUrl);
      const fetchedAt = input.fetchedAt ?? new Date().toISOString();
      const existing = this.db
        .select()
        .from(sourceSignals)
        .where(and(eq(sourceSignals.sourceId, input.sourceId), eq(sourceSignals.urlHash, urlHash)))
        .get();

      if (existing) {
        const nextScore =
          typeof input.score === "number" && Number.isFinite(input.score)
            ? Math.round(input.score)
            : existing.score;
        // Preserve original discovery timestamp for site-monitor so old links age out naturally.
        const nextFetchedAt =
          input.origin === "site-monitor" && existing.origin === "site-monitor"
            ? existing.fetchedAt
            : fetchedAt;
        this.db
          .update(sourceSignals)
          .set({
            sourceName: input.sourceName,
            title: input.title || existing.title,
            snippet: input.snippet ?? existing.snippet,
            content: input.content ?? existing.content,
            author: input.author ?? existing.author,
            publishedAt: input.publishedAt ?? existing.publishedAt,
            score: nextScore,
            mediaType: input.mediaType ?? existing.mediaType,
            embedding: input.embedding ?? existing.embedding,
            fetchedAt: nextFetchedAt,
          })
          .where(eq(sourceSignals.id, existing.id))
          .run();
        const updated = this.db
          .select()
          .from(sourceSignals)
          .where(eq(sourceSignals.id, existing.id))
          .get();
        if (updated) results.push(toStoredSignal(updated));
      } else {
        const id = `sig_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
        const row: typeof sourceSignals.$inferInsert = {
          id,
          sourceId: input.sourceId,
          sourceName: input.sourceName,
          url: trimmedUrl,
          canonicalUrl,
          urlHash,
          title: input.title.trim() || trimmedUrl,
          snippet: input.snippet ?? null,
          content: input.content ?? null,
          author: input.author ?? null,
          publishedAt: input.publishedAt ?? null,
          score:
            typeof input.score === "number" && Number.isFinite(input.score)
              ? Math.round(input.score)
              : null,
          mediaType: input.mediaType ?? null,
          origin: input.origin,
          embedding: input.embedding ?? null,
          fetchedAt,
          consumedAt: null,
        };
        this.db.insert(sourceSignals).values(row).run();
        results.push(
          toStoredSignal({
            ...row,
            snippet: row.snippet ?? null,
            content: row.content ?? null,
            author: row.author ?? null,
            publishedAt: row.publishedAt ?? null,
            score: row.score ?? null,
            mediaType: row.mediaType ?? null,
            embedding: row.embedding ?? null,
            consumedAt: null,
          }),
        );
      }
    }
    return results;
  }

  async listBySource(
    sourceId: string,
    options: { unconsumedOnly?: boolean; sinceIso?: string; limit?: number } = {},
  ): Promise<StoredSourceSignal[]> {
    const conditions = [eq(sourceSignals.sourceId, sourceId)];
    if (options.unconsumedOnly) {
      conditions.push(isNull(sourceSignals.consumedAt));
    }
    if (options.sinceIso) {
      conditions.push(gte(sourceSignals.fetchedAt, options.sinceIso));
    }
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
    return this.db
      .select()
      .from(sourceSignals)
      .where(and(...conditions))
      .orderBy(desc(sourceSignals.fetchedAt))
      .limit(limit)
      .all()
      .map(toStoredSignal);
  }

  async hasSeenUrlHashes(sourceId: string, urls: string[]): Promise<Set<string>> {
    const map = await this.findByUrlHashes(sourceId, urls);
    return new Set(map.keys());
  }

  async findByUrlHashes(
    sourceId: string,
    urls: string[],
  ): Promise<Map<string, StoredSourceSignal>> {
    const found = new Map<string, StoredSourceSignal>();
    if (!urls.length) return found;
    const hashes = [...new Set(urls.map((url) => hashCanonicalUrl(url)))];
    const rows = this.db
      .select()
      .from(sourceSignals)
      .where(and(eq(sourceSignals.sourceId, sourceId), inArray(sourceSignals.urlHash, hashes)))
      .all();
    for (const row of rows) found.set(row.urlHash, toStoredSignal(row));
    return found;
  }

  async updateSourceHealth(sourceId: string, health: SourceHealth): Promise<void> {
    // Update health in-place without incrementing revision or updatedAt so background checks
    // never cause 409 optimistic-lock conflicts or reorder user-edited sources.
    this.db.update(sources).set({ health }).where(eq(sources.id, sourceId)).run();
  }

  async markConsumed(
    sourceIds: string[],
    urls: string[],
    consumedAt = new Date().toISOString(),
  ): Promise<void> {
    if (!sourceIds.length || !urls.length) return;
    const hashes = [...new Set(urls.map((url) => hashCanonicalUrl(url)))];
    this.db
      .update(sourceSignals)
      .set({ consumedAt })
      .where(
        and(inArray(sourceSignals.sourceId, sourceIds), inArray(sourceSignals.urlHash, hashes)),
      )
      .run();
  }

  async pruneOlderThan(cutoffIso: string): Promise<number> {
    return this.db.delete(sourceSignals).where(lt(sourceSignals.fetchedAt, cutoffIso)).run()
      .changes;
  }
}

function toStoredSignal(row: typeof sourceSignals.$inferSelect): StoredSourceSignal {
  return {
    id: row.id,
    sourceId: row.sourceId,
    sourceName: row.sourceName,
    url: row.url,
    canonicalUrl: row.canonicalUrl,
    urlHash: row.urlHash,
    title: row.title,
    ...(row.snippet ? { snippet: row.snippet } : {}),
    ...(row.content ? { content: row.content } : {}),
    ...(row.author ? { author: row.author } : {}),
    ...(row.publishedAt ? { publishedAt: row.publishedAt } : {}),
    ...(typeof row.score === "number" ? { score: row.score } : {}),
    ...(row.mediaType ? { mediaType: row.mediaType } : {}),
    origin: row.origin,
    ...(row.embedding ? { embedding: row.embedding } : {}),
    fetchedAt: row.fetchedAt,
    ...(row.consumedAt ? { consumedAt: row.consumedAt } : {}),
  };
}
