import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { SERVER_VERSION } from "./server-version.ts";

describe("SERVER_VERSION", () => {
  test("running from source reports the root package.json version, never a stale constant", () => {
    const root = JSON.parse(
      readFileSync(new URL("../../../../../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    expect(SERVER_VERSION).toBe(root.version);
    expect(SERVER_VERSION).not.toBe("0.0.0-unknown");
  });

  test("looks like a semver version", () => {
    expect(SERVER_VERSION).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
  });
});
