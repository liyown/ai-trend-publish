import { desc, eq, lt, and } from "drizzle-orm";
import type { ConnectionRecord, ConnectionStore, CredentialStore, JsonObject } from "#connectors";
import type { DrizzleDatabase } from "./client.ts";
import { connectionCredentials, connections } from "./schema.ts";

function toConnectionRecord(row: typeof connections.$inferSelect): ConnectionRecord {
  return {
    id: row.id,
    connectorId: row.connectorId,
    connectorVersion: row.connectorVersion,
    name: row.name,
    enabled: row.enabled,
    settings: row.settings,
    credentialRef: row.credentialRef,
    ...(row.overrides ? { overrides: row.overrides } : {}),
    metadata: row.metadata,
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export class DrizzleConnectionStore implements ConnectionStore {
  constructor(private readonly db: DrizzleDatabase) {}

  list(): Promise<ConnectionRecord[]> {
    const rows = this.db.select().from(connections).orderBy(desc(connections.updatedAt)).all();
    return Promise.resolve(rows.map((row) => structuredClone(toConnectionRecord(row))));
  }

  get(id: string): Promise<ConnectionRecord | null> {
    const row = this.db.select().from(connections).where(eq(connections.id, id)).get();
    return Promise.resolve(row ? structuredClone(toConnectionRecord(row)) : null);
  }

  save(connection: ConnectionRecord): Promise<ConnectionRecord> {
    const existing = this.db
      .select({ revision: connections.revision })
      .from(connections)
      .where(eq(connections.id, connection.id))
      .get();

    if (existing && connection.revision <= existing.revision) {
      throw new Error(`连接 ${connection.id} 写入冲突`);
    }

    const values = {
      id: connection.id,
      connectorId: connection.connectorId,
      connectorVersion: connection.connectorVersion,
      name: connection.name,
      enabled: connection.enabled,
      settings: connection.settings,
      credentialRef: connection.credentialRef,
      overrides: connection.overrides ?? null,
      metadata: connection.metadata,
      revision: connection.revision,
      createdAt: connection.createdAt,
      updatedAt: connection.updatedAt,
    };

    if (existing) {
      const updated = this.db
        .update(connections)
        .set(values)
        .where(
          and(eq(connections.id, connection.id), lt(connections.revision, connection.revision)),
        )
        .run();
      if (!updated.changes) throw new Error(`连接 ${connection.id} 写入冲突`);
    } else {
      this.db.insert(connections).values(values).run();
    }

    return Promise.resolve(structuredClone(connection));
  }

  remove(id: string): Promise<void> {
    this.db.delete(connections).where(eq(connections.id, id)).run();
    return Promise.resolve();
  }
}

export class DrizzleCredentialStore implements CredentialStore {
  constructor(private readonly db: DrizzleDatabase) {}

  get(ref: string): Promise<JsonObject | null> {
    const row = this.db
      .select()
      .from(connectionCredentials)
      .where(eq(connectionCredentials.credentialRef, ref))
      .get();
    return Promise.resolve(row ? structuredClone(row.credentials) : null);
  }

  set(ref: string, credentials: JsonObject): Promise<void> {
    const now = new Date().toISOString();
    this.db
      .insert(connectionCredentials)
      .values({ credentialRef: ref, credentials, updatedAt: now })
      .onConflictDoUpdate({
        target: connectionCredentials.credentialRef,
        set: { credentials, updatedAt: now },
      })
      .run();
    return Promise.resolve();
  }

  remove(ref: string): Promise<void> {
    this.db.delete(connectionCredentials).where(eq(connectionCredentials.credentialRef, ref)).run();
    return Promise.resolve();
  }
}
