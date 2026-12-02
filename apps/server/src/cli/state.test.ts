import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyConfigToEnv,
  CLI_PORT,
  configPath,
  initConfig,
  readConfig,
  stateDir,
} from "./state.ts";

let home: string;
let previousHome: string | undefined;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "tp-cli-"));
  previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
  else process.env.TRENDPUBLISH_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

test("initConfig creates a fixed-port config with a generated key, idempotently", () => {
  expect(readConfig()).toBeNull();
  const config = initConfig();
  expect(config.port).toBe(CLI_PORT);
  expect(config.apiKey.length).toBeGreaterThan(0);
  expect(stateDir()).toBe(home);
  expect(configPath()).toBe(path.join(home, "config.json"));

  const again = initConfig();
  expect(again.apiKey).toBe(config.apiKey);
  expect(readConfig()?.apiKey).toBe(config.apiKey);
});

test("applyConfigToEnv loads CLI config into the env-based app config", () => {
  const config = initConfig();
  applyConfigToEnv(config);
  expect(process.env.TRENDPUBLISH_API_KEY).toBe(config.apiKey);
  expect(process.env.TRENDPUBLISH_PORT).toBe(String(CLI_PORT));
  expect(process.env.TRENDPUBLISH_SQLITE_PATH).toBe(path.join(home, "trendpublish.sqlite3"));
  expect(process.env.TRENDPUBLISH_OBJECT_STORAGE).toBe("local");
});
