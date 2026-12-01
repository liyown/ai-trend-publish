import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";

const ROOT = process.cwd();

test("legacy fragmented package trees are physically removed", async () => {
  for (const dir of [
    "src",
    "packages/workflow",
    "packages/integrations",
    "packages/agents",
    "packages/agent",
    "packages/article",
    "packages/connectors",
    "packages/core",
    "packages/ops",
    "packages/publishing",
    "packages/runtime",
    "packages/storage",
  ]) {
    expect(await pathExists(join(ROOT, dir)), `${dir} must not exist`).toBe(false);
  }
});

test("runtime module is business agnostic", async () => {
  expect(
    await findTextViolations("apps/server/src/runtime", [
      "#article",
      "#publishing",
      "#connectors",
      "#chatbot",
      "#automation",
      "#workspace",
      "ContentPackage",
      "Connector",
    ]),
  ).toEqual([]);
});

test("connectors module is independent from domain and HTTP layers", async () => {
  expect(
    await findTextViolations("apps/server/src/connectors", [
      "#article",
      "#publishing",
      "#chatbot",
      "#automation",
      "#workspace",
      "../http/",
      "../domain/",
    ]),
  ).toEqual([]);
});

test("article domain is independent from publishing and HTTP delivery", async () => {
  expect(
    await findTextViolations("apps/server/src/domain/article", [
      "#publishing",
      "#chatbot",
      "#automation",
      "../../http/",
    ]),
  ).toEqual([]);
});

test("publishing domain is independent from HTTP delivery and chatbot", async () => {
  expect(
    await findTextViolations("apps/server/src/domain/publishing", [
      "#chatbot",
      "#automation",
      "../../http/",
    ]),
  ).toEqual([]);
});

test("dashboard only talks to the HTTP contract and never imports server runtime code", async () => {
  expect(
    await findTextViolations("apps/dashboard/src", [
      "@trendpublish/core",
      "@trendpublish/connectors",
      "@trendpublish/runtime",
      "@trendpublish/article",
      'from "node:',
      "from 'node:",
      'from "@trendpublish/server/server"',
      "from '@trendpublish/server/server'",
    ]),
  ).toEqual([]);
  const runtimeServerImports: string[] = [];
  for await (const path of walkSourceFiles(join(ROOT, "apps/dashboard/src"))) {
    const content = await readFile(path, "utf8");
    for (const line of content.split("\n")) {
      if (line.includes("@trendpublish/server") && !line.trimStart().startsWith("import type ")) {
        runtimeServerImports.push(`${path.replace(`${ROOT}/`, "")}: ${line.trim()}`);
      }
    }
  }
  expect(runtimeServerImports).toEqual([]);
});

test("server HTTP routes depend on one application runtime boundary", async () => {
  const deps = await readFile("apps/server/src/http/deps.ts", "utf8");
  expect(deps.includes("ApplicationRuntime")).toBe(true);
  expect(deps.includes("getRuntime()")).toBe(true);
  expect(deps.includes("getStores()")).toBe(false);
  expect(deps.includes("triggerRun()")).toBe(false);
});

test("packages expose only named public entry points", async () => {
  for (const packageJson of ["packages/contracts/package.json", "apps/server/package.json"]) {
    const manifest = JSON.parse(await readFile(packageJson, "utf8")) as {
      exports?: Record<string, unknown>;
    };
    expect(
      Object.hasOwn(manifest.exports ?? {}, "./*"),
      `${packageJson} must not expose arbitrary source subpaths`,
    ).toBe(false);
  }
  const tsconfig = JSON.parse(await readFile("tsconfig.json", "utf8")) as {
    compilerOptions?: { paths?: Record<string, unknown> };
  };
  expect(
    Object.keys(tsconfig.compilerOptions?.paths ?? {}).filter((specifier) =>
      specifier.endsWith("/*"),
    ),
  ).toEqual([]);
});

async function findTextViolations(relativeDir: string, forbidden: string[]): Promise<string[]> {
  const violations: string[] = [];
  for await (const path of walkSourceFiles(join(ROOT, relativeDir))) {
    const content = await readFile(path, "utf8");
    for (const text of forbidden) {
      if (content.includes(text)) violations.push(`${path.replace(`${ROOT}/`, "")}: ${text}`);
    }
  }
  return violations.sort();
}

async function* walkSourceFiles(dir: string): AsyncGenerator<string> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkSourceFiles(path);
    else if (entry.isFile() && (path.endsWith(".ts") || path.endsWith(".tsx"))) yield path;
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}
