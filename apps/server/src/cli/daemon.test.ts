import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { resolveDaemonEntry } from "./daemon.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("resolveDaemonEntry", () => {
  test("uses dist/cli.js with node when running from the published bundle", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "tp-daemon-bundle-"));
    tempDirs.push(dir);
    writeFileSync(path.join(dir, "cli.js"), "#!/usr/bin/env node\n");

    const entry = resolveDaemonEntry(dir);
    expect(entry.script).toBe(path.join(dir, "cli.js"));
    expect(entry.interpreter).toBe(process.execPath);
  });

  test("falls back to main.ts with tsx when running from source", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "tp-daemon-src-"));
    tempDirs.push(dir);

    const entry = resolveDaemonEntry(dir);
    expect(entry.script).toBe(path.join(dir, "main.ts"));
    expect(entry.interpreter).toContain("tsx");
  });
});
