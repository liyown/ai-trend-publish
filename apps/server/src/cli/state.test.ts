import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  applyConfigToEnv,
  CLI_PORT,
  configPath,
  initConfig,
  isValidPort,
  prepareStartEnv,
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
  vi.restoreAllMocks();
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
  const prevHost = process.env.TRENDPUBLISH_HOST;
  delete process.env.TRENDPUBLISH_HOST;
  try {
    const config = initConfig();
    applyConfigToEnv(config);
    expect(process.env.TRENDPUBLISH_API_KEY).toBe(config.apiKey);
    expect(process.env.TRENDPUBLISH_PORT).toBe(String(CLI_PORT));
    expect(process.env.TRENDPUBLISH_HOST).toBe("127.0.0.1");
    expect(process.env.TRENDPUBLISH_SQLITE_PATH).toBe(path.join(home, "trendpublish.sqlite3"));
    expect(process.env.TRENDPUBLISH_OBJECT_STORAGE).toBe("local");

    process.env.TRENDPUBLISH_HOST = "0.0.0.0";
    applyConfigToEnv(config);
    expect(process.env.TRENDPUBLISH_HOST).toBe("0.0.0.0");
  } finally {
    if (prevHost === undefined) delete process.env.TRENDPUBLISH_HOST;
    else process.env.TRENDPUBLISH_HOST = prevHost;
  }
});

test("prepareStartEnv loads <stateDir>/.env without overriding explicit env or CLI config", () => {
  const config = initConfig();
  const keys = [
    "HTTPS_PROXY",
    "TRENDPUBLISH_HOST",
    "TRENDPUBLISH_API_KEY",
    "TRENDPUBLISH_PORT",
    "TRENDPUBLISH_SQLITE_PATH",
    "TRENDPUBLISH_OBJECT_STORAGE",
    "TRENDPUBLISH_OBJECT_STORAGE_PATH",
    "S3_BUCKET",
  ];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  try {
    writeFileSync(
      path.join(home, ".env"),
      [
        "HTTPS_PROXY=http://file-proxy.example.com:8080",
        "TRENDPUBLISH_HOST=0.0.0.0",
        "TRENDPUBLISH_API_KEY=from-file",
        "TRENDPUBLISH_OBJECT_STORAGE=s3",
        "S3_BUCKET=trendpublish-bucket",
        "",
      ].join("\n"),
    );
    delete process.env.HTTPS_PROXY;
    delete process.env.TRENDPUBLISH_HOST;
    delete process.env.TRENDPUBLISH_OBJECT_STORAGE;
    delete process.env.TRENDPUBLISH_OBJECT_STORAGE_PATH;
    prepareStartEnv(config);
    expect(process.env.HTTPS_PROXY).toBe("http://file-proxy.example.com:8080");
    expect(process.env.TRENDPUBLISH_HOST).toBe("0.0.0.0");
    expect(process.env.TRENDPUBLISH_API_KEY).toBe(config.apiKey);
    expect(process.env.TRENDPUBLISH_PORT).toBe(String(CLI_PORT));
    expect(process.env.TRENDPUBLISH_OBJECT_STORAGE).toBe("s3");
    expect(process.env.S3_BUCKET).toBe("trendpublish-bucket");

    // Explicit process env still wins over the file on the next invocation.
    writeFileSync(
      path.join(home, ".env"),
      "HTTPS_PROXY=http://second-file-proxy.example.com:8080\n",
    );
    process.env.HTTPS_PROXY = "http://explicit.example.com:8080";
    prepareStartEnv(config);
    expect(process.env.HTTPS_PROXY).toBe("http://explicit.example.com:8080");
  } finally {
    for (const key of keys) {
      const value = previous.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("readConfig keeps the key but falls back to the fixed port when the port is invalid", () => {
  expect(isValidPort(53683)).toBe(true);
  for (const port of [0, -1, 70_000, 53683.5, "53683", null]) {
    writeFileSync(configPath(), JSON.stringify({ apiKey: "key-1", port }));
    expect(readConfig()).toEqual({ apiKey: "key-1", port: CLI_PORT });
  }
  writeFileSync(configPath(), JSON.stringify({ apiKey: "   " }));
  expect(readConfig()).toBeNull();
});

test("readConfig trims a hand-edited key and stateDir resolves relative overrides", () => {
  writeFileSync(configPath(), JSON.stringify({ apiKey: "  key-1\n", port: CLI_PORT }));
  expect(readConfig()?.apiKey).toBe("key-1");

  process.env.TRENDPUBLISH_HOME = "relative-state";
  expect(stateDir()).toBe(path.resolve("relative-state"));
  process.env.TRENDPUBLISH_HOME = home;
});

test("initConfig quarantines a corrupt config instead of destroying it", () => {
  writeFileSync(configPath(), "{ not json");
  const warnings: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    warnings.push(String(chunk));
    return true;
  });

  const config = initConfig();

  expect(config.apiKey.length).toBeGreaterThan(0);
  expect(readConfig()).toEqual(config);
  const backups = readdirSync(home).filter((name) => name.startsWith("config.json.corrupt-"));
  expect(backups).toHaveLength(1);
  expect(readFileSync(path.join(home, backups[0]), "utf8")).toBe("{ not json");
  expect(warnings.join("")).toContain(backups[0]);
});

test("concurrent initConfig invocations agree on one API key", async () => {
  // Every child blocks on a barrier file so all of them race through `initConfig` together.
  const stateModule = new URL("./state.ts", import.meta.url).href;
  const script = `
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { initConfig } from ${JSON.stringify(stateModule)};
const home = process.env.TRENDPUBLISH_HOME;
writeFileSync(path.join(home, "ready-" + process.pid), "");
while (!existsSync(path.join(home, "go"))) await new Promise((resolve) => setTimeout(resolve, 5));
process.stdout.write(initConfig().apiKey);
`;
  const childCount = 8;
  const spawnChild = (): Promise<string> =>
    new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script], {
        env: { ...process.env, TRENDPUBLISH_HOME: home },
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (chunk: Buffer) => (stdout += chunk));
      child.stderr.on("data", (chunk: Buffer) => (stderr += chunk));
      child.on("error", reject);
      child.on("close", (code) =>
        code === 0 ? resolve(stdout) : reject(new Error(`child exited ${code}: ${stderr}`)),
      );
    });

  const children = Array.from({ length: childCount }, spawnChild);
  const deadline = Date.now() + 10_000;
  while (readdirSync(home).filter((name) => name.startsWith("ready-")).length < childCount) {
    if (Date.now() > deadline) throw new Error("children did not reach the barrier");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  writeFileSync(path.join(home, "go"), "");

  const keys = await Promise.all(children);
  expect(new Set(keys).size).toBe(1);
  expect(readConfig()?.apiKey).toBe(keys[0]);
});

test("initConfig keeps the config file private", () => {
  initConfig();
  if (process.platform !== "win32") {
    expect(fs.statSync(configPath()).mode & 0o777).toBe(0o600);
    expect(fs.statSync(home).mode & 0o777).toBe(0o700);
  }
});
