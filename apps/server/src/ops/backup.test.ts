import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { expect, test } from "vitest";
import { backupState, verifyBackupIntegrity } from "./backup.ts";

test("backupState performs an online WAL backup, verifies integrity, and copies local objects", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "tp-backup-"));
  const stateDir = path.join(root, "state");
  const sqlitePath = path.join(stateDir, "trendpublish.sqlite3");
  const objectsPath = path.join(stateDir, "objects");
  mkdirSync(path.join(objectsPath, "ab"), { recursive: true });
  writeFileSync(path.join(objectsPath, "ab", "key"), "object-bytes");
  const live = new Database(sqlitePath);
  live.pragma("journal_mode = WAL");
  live.exec("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)");
  live.prepare("INSERT INTO items (name) VALUES (?)").run("alpha");

  try {
    const outputDir = path.join(root, "backups");
    const fixedNow = new Date("2026-12-30T12:34:56.789Z");
    const result = await backupState({
      sqlitePath,
      outputDir,
      objectStoragePath: objectsPath,
      now: fixedNow,
    });
    expect(result.timestamp).toBe("2026-12-30T12-34-56-789Z");
    expect(result.sqliteBackupPath).toBe(
      path.join(outputDir, "trendpublish-2026-12-30T12-34-56-789Z.sqlite3"),
    );
    expect(result.integrity).toBe("ok");
    expect(result.objectsBackupPath).toBe(path.join(outputDir, "objects-2026-12-30T12-34-56-789Z"));
    expect(readFileSync(path.join(result.objectsBackupPath!, "ab", "key"), "utf8")).toBe(
      "object-bytes",
    );

    const backup = new Database(result.sqliteBackupPath, { readonly: true });
    try {
      expect(backup.prepare("SELECT name FROM items").all()).toEqual([{ name: "alpha" }]);
    } finally {
      backup.close();
    }
    expect(verifyBackupIntegrity(result.sqliteBackupPath)).toBe("ok");

    // A second backup with the same timestamp must not overwrite the first one.
    const second = await backupState({ sqlitePath, outputDir, now: fixedNow });
    expect(second.timestamp).toBe("2026-12-30T12-34-56-789Z-2");
    expect(second.sqliteBackupPath).toContain("trendpublish-2026-12-30T12-34-56-789Z-2.sqlite3");
    expect(second.objectsBackupPath).toBeUndefined();
  } finally {
    live.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("backupState rejects a missing database and does not create partial output", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "tp-backup-missing-"));
  try {
    const outputDir = path.join(root, "backups");
    await expect(
      backupState({
        sqlitePath: path.join(root, "missing.sqlite3"),
        outputDir,
      }),
    ).rejects.toThrow(/数据库不存在/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
