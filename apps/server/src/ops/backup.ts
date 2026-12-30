import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

export interface BackupOptions {
  /** Path to the live SQLite database (WAL-safe online backup). */
  sqlitePath: string;
  /** Directory that receives the timestamped backup files. */
  outputDir: string;
  /** Optional local object storage directory to copy alongside the database backup. */
  objectStoragePath?: string;
  /** Timestamp override for deterministic tests. */
  now?: Date;
}

export interface BackupResult {
  timestamp: string;
  /** Timestamped, integrity-checked SQLite backup file. */
  sqliteBackupPath: string;
  /** Timestamped copy of the local object storage directory, when it existed. */
  objectsBackupPath?: string;
  /** Result of `PRAGMA integrity_check` on the backup file (always "ok" on success). */
  integrity: string;
}

/**
 * Creates a consistent online backup of the SQLite state database using better-sqlite3's
 * `backup()` API (safe while the server is running and writing in WAL mode), verifies the result
 * with `PRAGMA integrity_check`, and optionally copies the local object storage directory.
 */
export async function backupState(options: BackupOptions): Promise<BackupResult> {
  const sqlitePath = path.resolve(options.sqlitePath);
  const outputDir = path.resolve(options.outputDir);
  if (!existsSync(sqlitePath)) {
    throw new Error(`数据库不存在：${sqlitePath}`);
  }
  if (!statSync(sqlitePath).isFile()) {
    throw new Error(`数据库路径不是文件：${sqlitePath}`);
  }
  mkdirSync(outputDir, { recursive: true, mode: 0o700 });

  const baseTimestamp = backupTimestamp(options.now ?? new Date());
  const {
    timestamp,
    sqliteBackupPath,
    objectsBackupPath: reservedObjectsPath,
  } = reserveBackupPaths(outputDir, baseTimestamp);

  let source: Database.Database | undefined;
  let objectsCreated = false;
  try {
    source = new Database(sqlitePath, { fileMustExist: true });
    source.pragma("busy_timeout = 5000");
    await source.backup(sqliteBackupPath);
    source.close();
    source = undefined;

    const integrity = verifyBackupIntegrity(sqliteBackupPath);
    if (integrity !== "ok") {
      throw new Error(`备份完整性校验失败（${sqliteBackupPath}）：${integrity}`);
    }
    try {
      chmodSync(sqliteBackupPath, 0o600);
    } catch {
      // Best-effort on platforms/filesystems that ignore POSIX modes.
    }

    let objectsBackupPath: string | undefined;
    if (options.objectStoragePath) {
      const objectsSource = path.resolve(options.objectStoragePath);
      if (existsSync(objectsSource) && statSync(objectsSource).isDirectory()) {
        objectsCreated = true;
        cpSync(objectsSource, reservedObjectsPath, { recursive: true });
        objectsBackupPath = reservedObjectsPath;
      }
    }

    return {
      timestamp,
      sqliteBackupPath,
      ...(objectsBackupPath ? { objectsBackupPath } : {}),
      integrity,
    };
  } catch (error) {
    source?.close();
    rmSync(sqliteBackupPath, { force: true });
    if (objectsCreated) rmSync(reservedObjectsPath, { recursive: true, force: true });
    throw error;
  }
}

/** Runs `PRAGMA integrity_check` against a backup file and returns its first result row. */
export function verifyBackupIntegrity(sqlitePath: string): string {
  const database = new Database(sqlitePath, { readonly: true, fileMustExist: true });
  try {
    const result = database.pragma("integrity_check", { simple: true });
    return typeof result === "string" ? result : String(result);
  } finally {
    database.close();
  }
}

/** Filesystem-safe UTC timestamp, e.g. `2026-12-30T12-34-56-789Z`. */
export function backupTimestamp(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

function reserveBackupPaths(
  outputDir: string,
  baseTimestamp: string,
): { timestamp: string; sqliteBackupPath: string; objectsBackupPath: string } {
  for (let attempt = 0; attempt < 1_000; attempt += 1) {
    const timestamp = attempt === 0 ? baseTimestamp : `${baseTimestamp}-${attempt + 1}`;
    const sqliteBackupPath = path.join(outputDir, `trendpublish-${timestamp}.sqlite3`);
    const objectsBackupPath = path.join(outputDir, `objects-${timestamp}`);
    if (!existsSync(sqliteBackupPath) && !existsSync(objectsBackupPath)) {
      return { timestamp, sqliteBackupPath, objectsBackupPath };
    }
  }
  throw new Error(`无法在输出目录生成唯一备份文件名：${outputDir}`);
}
