import { build } from "esbuild";
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const serverRoot = resolve(repoRoot, "apps/server");
const cliPackage = JSON.parse(readFileSync(resolve(here, "package.json"), "utf8"));

// 1. Dashboard static assets (served by the bundled server).
execSync("pnpm --filter @trendpublish/dashboard build", { cwd: repoRoot, stdio: "inherit" });

// 2. Bundle the CLI + server + contracts into a single ESM file. Native / process-managing
//    deps stay external (resolved from the package's node_modules at runtime).
mkdirSync(resolve(here, "dist"), { recursive: true });
await build({
  entryPoints: [resolve(serverRoot, "src/cli/main.ts")],
  outfile: resolve(here, "dist/app.js"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "esm",
  external: ["better-sqlite3", "pm2", "sharp", "undici", "@aws-sdk/client-s3"],
  // The bundle has no package.json next to it at runtime, so bake the version in.
  define: { __TRENDPUBLISH_VERSION__: JSON.stringify(cliPackage.version) },
  sourcemap: false,
  logLevel: "info",
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});

// 3. Ship fresh migrations + dashboard alongside the bundle.
rmSync(resolve(here, "dashboard"), { recursive: true, force: true });
rmSync(resolve(here, "drizzle"), { recursive: true, force: true });
cpSync(resolve(repoRoot, "dist/dashboard"), resolve(here, "dashboard"), { recursive: true });
cpSync(resolve(serverRoot, "drizzle"), resolve(here, "drizzle"), { recursive: true });

// 4. Bin wrapper: point the app at the shipped assets, then dispatch the command.
writeFileSync(
  resolve(here, "dist/cli.js"),
  `#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dist = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(dist);
process.env.TRENDPUBLISH_MIGRATIONS_DIR ||= join(pkgRoot, "drizzle");
process.env.TRENDPUBLISH_DASHBOARD_DIR ||= join(pkgRoot, "dashboard");
const { runCommand } = await import("./app.js");
runCommand(process.argv.slice(2))
  .then((code) => { process.exitCode = code ?? 0; })
  .catch((error) => { process.stderr.write((error?.message ?? String(error)) + "\\n"); process.exitCode = 1; });
`,
);

console.log("CLI package built: dist/cli.js + dist/app.js + dashboard/ + drizzle/");
