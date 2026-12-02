import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCommand } from "./main.ts";
import { readConfig } from "./state.ts";

let home: string;
let previousHome: string | undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "tp-cli-cmd-"));
  previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
  else process.env.TRENDPUBLISH_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

test("help and no-command print usage and succeed", async () => {
  expect(await runCommand(["help"])).toBe(0);
  expect(await runCommand([])).toBe(0);
});

test("init creates config; doctor reports uninitialized before init", async () => {
  expect(await runCommand(["doctor"])).toBe(1);
  expect(readConfig()).toBeNull();
  expect(await runCommand(["init"])).toBe(0);
  expect(readConfig()).not.toBeNull();
  expect(await runCommand(["doctor"])).toBe(0);
});

test("unknown command and unknown daemon subcommand fail", async () => {
  expect(await runCommand(["bogus"])).toBe(1);
  expect(await runCommand(["daemon", "bogus"])).toBe(1);
});
