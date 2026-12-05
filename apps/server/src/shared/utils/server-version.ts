import { readFileSync } from "node:fs";

declare const __TRENDPUBLISH_VERSION__: string | undefined;

/**
 * Version of the running server. The CLI bundler bakes the published package
 * version in through esbuild's `define`, so an installed server reports what
 * `npm view` shows. Running from source (tests, `pnpm dev`) has no such define and
 * reads the root package.json instead.
 */
export const SERVER_VERSION: string = resolveServerVersion();

function resolveServerVersion(): string {
  if (typeof __TRENDPUBLISH_VERSION__ === "string" && __TRENDPUBLISH_VERSION__.length > 0) {
    return __TRENDPUBLISH_VERSION__;
  }
  try {
    const raw = readFileSync(new URL("../../../../../package.json", import.meta.url), "utf8");
    const version = (JSON.parse(raw) as { version?: unknown }).version;
    if (typeof version === "string" && version.length > 0) return version;
  } catch {
    // Fall through: a missing manifest must never stop the server from starting.
  }
  return "0.0.0-unknown";
}
