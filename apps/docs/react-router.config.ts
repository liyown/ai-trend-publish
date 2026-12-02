import type { Config } from "@react-router/dev/config";
import { cp, readdir, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";

function normalizeBasename(raw: string | undefined): string {
  if (!raw || raw === "/") return "/";
  const trimmed = raw.replace(/^\/+|\/+$/g, "");
  return trimmed ? `/${trimmed}/` : "/";
}

async function collectDocRoutes(dir: string, rootDir = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const routes: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      routes.push(...(await collectDocRoutes(fullPath, rootDir)));
      continue;
    }
    if (!entry.isFile() || (!entry.name.endsWith(".mdx") && !entry.name.endsWith(".md"))) {
      continue;
    }
    const rel = relative(rootDir, fullPath)
      .replace(/\\/g, "/")
      .replace(/\.(mdx|md)$/, "");
    if (rel === "index") {
      routes.push("/docs");
    } else if (rel.endsWith("/index")) {
      routes.push(`/docs/${rel.slice(0, -"/index".length)}`);
    } else {
      routes.push(`/docs/${rel}`);
    }
  }
  return routes.sort();
}

const basename = normalizeBasename(process.env.DOCS_BASE_PATH);

export default {
  ssr: false,
  basename,
  async prerender() {
    const docRoutes = await collectDocRoutes(join(process.cwd(), "content/docs"));
    return ["/", "/api/search", ...docRoutes];
  },
  async buildEnd({ reactRouterConfig }) {
    const trimmed = basename.replace(/^\/+|\/+$/g, "");
    if (!trimmed) return;
    const clientDir = join(reactRouterConfig.buildDirectory, "client");
    const nestedDir = join(clientDir, trimmed);
    try {
      await stat(nestedDir);
    } catch {
      return;
    }
    await cp(nestedDir, clientDir, { recursive: true, force: true });
    await rm(nestedDir, { recursive: true, force: true });
  },
} satisfies Config;
