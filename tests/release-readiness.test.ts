import { readFile, stat } from "node:fs/promises";
import { expect, test } from "vitest";

test("deployment config contains infrastructure only", async () => {
  const definition = await readFile("apps/server/src/shared/utils/config/define-config.ts", "utf8");
  for (const required of ["ServerConfig", "DatabaseConfig", "ObservabilityConfig"]) {
    expect(definition.includes(required)).toBe(true);
  }
  for (const forbidden of ["ProviderConfig", "features:", "storage:", "publisher:"]) {
    expect(definition.includes(forbidden), `${forbidden} must remain web-managed`).toBe(false);
  }
});

test("package graph and tooling contain no removed architecture or vp", async () => {
  const files = ["package.json", "tsconfig.json", "vitest.config.ts"];
  for (const file of files) {
    const content = await readFile(file, "utf8");
    for (const removed of [
      "@trendpublish/workflow",
      "@trendpublish/integrations",
      "@trendpublish/agents",
      "vite-plus",
    ]) {
      expect(content.includes(removed), `${file}: ${removed}`).toBe(false);
    }
  }
});

test("temporary outputs and local data directories are ignored", async () => {
  const gitignore = await readFile(".gitignore", "utf8");
  expect(gitignore.includes("data/")).toBe(true);
  expect(await exists("ENV_CONFIGURATION.md")).toBe(false);
  expect(await exists("wrangler.jsonc")).toBe(false);
});

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}
