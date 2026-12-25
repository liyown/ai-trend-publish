import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { initializeAppConfig } from "#shared/config";
import { createSqliteDatabase } from "#db";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

export async function main(): Promise<void> {
  const config = initializeAppConfig({ envFile: resolve(REPO_ROOT, ".env") });
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  checks.push({
    name: "server.apiKey",
    ok: Boolean(config.server.apiKey.trim()),
    detail: config.server.apiKey.trim() ? "configured" : "missing",
  });
  const sqlitePath = resolve(REPO_ROOT, config.database.sqlitePath);
  try {
    const database = createSqliteDatabase(sqlitePath);
    await database.ensureSchema();
    database.close();
    checks.push({ name: "database", ok: true, detail: sqlitePath });
  } catch (error) {
    checks.push({
      name: "database",
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
  for (const file of [
    "apps/server/src/connectors/index.ts",
    "apps/server/src/domain/article/index.ts",
    "apps/server/src/domain/publishing/index.ts",
    "apps/server/src/runtime/index.ts",
  ]) {
    try {
      await access(resolve(REPO_ROOT, file));
      checks.push({ name: file, ok: true, detail: "present" });
    } catch {
      checks.push({ name: file, ok: false, detail: "missing" });
    }
  }
  for (const check of checks) console.log(`${check.ok ? "✓" : "✗"} ${check.name}: ${check.detail}`);
  if (checks.some((check) => !check.ok)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
