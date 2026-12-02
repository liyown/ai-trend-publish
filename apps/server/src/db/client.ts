import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "./schema.ts";

export type DrizzleDatabase = BetterSQLite3Database<typeof schema>;

export interface SqliteDatabaseHandle {
  readonly sqlite: Database.Database;
  readonly db: DrizzleDatabase;
  ensureSchema(): Promise<void>;
  close(): void;
}

const MIGRATIONS_FOLDER =
  process.env.TRENDPUBLISH_MIGRATIONS_DIR?.trim() || resolve(import.meta.dirname, "../../drizzle");

export function openSqliteDatabase(databasePath: string): SqliteDatabaseHandle {
  if (databasePath !== ":memory:") {
    mkdirSync(dirname(databasePath), { recursive: true });
  }
  const sqlite = new Database(databasePath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  let migrated = false;

  return {
    sqlite,
    db,
    ensureSchema(): Promise<void> {
      if (!migrated) {
        migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
        migrated = true;
      }
      return Promise.resolve();
    },
    close(): void {
      sqlite.close();
    },
  };
}
