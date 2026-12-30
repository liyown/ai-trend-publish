import { afterEach, beforeEach, expect, test } from "vitest";
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildDaemonEnv } from "./daemon.ts";
import {
  buildLaunchdPlist,
  buildSystemdUnit,
  LAUNCHD_LABEL,
  launchdPlistPath,
  formatServiceEnvFile,
  runServiceCommand,
  serviceInstall,
  serviceUninstall,
  SYSTEMD_UNIT_NAME,
  systemdUnitPath,
  type CommandResult,
  type ServiceDeps,
} from "./service.ts";

let home: string;
let stateHome: string;
let previousHome: string | undefined;

const entry = { program: "/usr/local/bin/node", args: ["/opt/my apps/trendpublish/dist/cli.js"] };
const env = { TRENDPUBLISH_HOME: "/home/me/.trendpublish", PATH: "/usr/bin:/bin" };

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "tp-service-home-"));
  stateHome = mkdtempSync(path.join(tmpdir(), "tp-service-state-"));
  previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = stateHome;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
  else process.env.TRENDPUBLISH_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(stateHome, { recursive: true, force: true });
});

function recorder(responses: Record<string, CommandResult> = {}): {
  run: NonNullable<ServiceDeps["run"]>;
  calls: string[][];
} {
  const calls: string[][] = [];
  const run = async (command: string, args: string[]): Promise<CommandResult> => {
    calls.push([command, ...args]);
    const key = args.find((arg) => arg in responses);
    return key ? responses[key] : { code: 0, stdout: "", stderr: "" };
  };
  return { run, calls };
}

test("buildLaunchdPlist escapes XML metacharacters in every interpolated value", () => {
  const plist = buildLaunchdPlist({
    entry: { program: "/bin/node", args: ["/tmp/a&b/<c>/cli.js"] },
    env: { TRENDPUBLISH_HOME: '/home/o"neil/.trendpublish', PATH: "/usr/bin" },
    logDir: "/logs/<dir>",
  });

  expect(plist).toContain("<string>/tmp/a&amp;b/&lt;c&gt;/cli.js</string>");
  expect(plist).toContain("<string>/home/o&quot;neil/.trendpublish</string>");
  expect(plist).toContain("<string>/logs/&lt;dir&gt;/service.out.log</string>");
  expect(plist).toContain("<key>RunAtLoad</key>\n  <true/>");
  expect(plist).toContain("<string>daemon</string>\n    <string>start</string>");
  expect(plist).not.toMatch(/&(?!amp;|lt;|gt;|quot;|apos;)/);
});

test("buildSystemdUnit quotes arguments and doubles percent specifiers", () => {
  const unit = buildSystemdUnit({
    entry: { program: "/usr/local/bin/node", args: ["/opt/my apps/100%/cli.js"] },
    env: { TRENDPUBLISH_HOME: '/home/o"neil/.trendpublish', PATH: "/opt/100%/bin" },
  });

  expect(unit).toContain(
    'ExecStart="/usr/local/bin/node" "/opt/my apps/100%%/cli.js" "daemon" "start"',
  );
  expect(unit).toContain(
    'ExecStop="/usr/local/bin/node" "/opt/my apps/100%%/cli.js" "daemon" "stop"',
  );
  expect(unit).toContain('Environment="TRENDPUBLISH_HOME=/home/o\\"neil/.trendpublish"');
  expect(unit).toContain('Environment="PATH=/opt/100%%/bin"');
  expect(unit).toContain("WantedBy=default.target");
});

test("serviceInstall writes forwarded env to a private env file instead of the plist", async () => {
  const { run } = recorder();
  const secretEnv = {
    TRENDPUBLISH_HOME: "/home/me/.trendpublish",
    PATH: "/usr/bin:/bin",
    HTTPS_PROXY: "http://user:pass@proxy.example.com:8080",
    TRENDPUBLISH_PREVIEW_RECEIPT_SECRET: "receipt-secret-value",
    OTEL_EXPORTER_OTLP_ENDPOINT: "https://otel.example.com",
  };
  const result = await serviceInstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    entry,
    env: secretEnv,
    run,
  });
  expect(result.installed).toBe(true);
  const envFile = path.join(stateHome, "service.env");
  expect(existsSync(envFile)).toBe(true);
  if (process.platform !== "win32") {
    expect(statSync(envFile).mode & 0o777).toBe(0o600);
  }
  const content = readFileSync(envFile, "utf8");
  expect(content).toContain("HTTPS_PROXY=http://user:pass@proxy.example.com:8080");
  expect(content).toContain("TRENDPUBLISH_PREVIEW_RECEIPT_SECRET=receipt-secret-value");
  expect(content).toContain("OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com");
  const plist = readFileSync(launchdPlistPath(home), "utf8");
  expect(plist).not.toContain("receipt-secret-value");
  expect(plist).not.toContain("user:pass");
  expect(plist).toContain("TRENDPUBLISH_HOME");
});

test("serviceInstall keeps secrets out of the systemd unit and preserves env on next login", async () => {
  const { run } = recorder();
  const secretEnv = {
    TRENDPUBLISH_HOME: "/home/me/.trendpublish",
    PATH: "/usr/bin:/bin",
    HTTPS_PROXY: "http://proxy with space:8080",
    S3_SECRET_ACCESS_KEY: "s3-secret",
  };
  await serviceInstall({ platform: "linux", homeDir: home, entry, env: secretEnv, run });
  const unit = readFileSync(systemdUnitPath(home), "utf8");
  expect(unit).not.toContain("s3-secret");
  expect(unit).not.toContain("proxy with space");
  const envFile = path.join(stateHome, "service.env");
  expect(existsSync(envFile)).toBe(true);

  // The daemon CLI picks the snapshot up at next login for variables not set in its shell.
  const previousProxy = process.env.HTTPS_PROXY;
  delete process.env.HTTPS_PROXY;
  try {
    const env = buildDaemonEnv();
    expect(env.HTTPS_PROXY).toBe("http://proxy with space:8080");
    expect(env.S3_SECRET_ACCESS_KEY).toBe("s3-secret");
  } finally {
    if (previousProxy === undefined) delete process.env.HTTPS_PROXY;
    else process.env.HTTPS_PROXY = previousProxy;
  }
});

test("formatServiceEnvFile quotes values with spaces and single quotes", () => {
  const formatted = formatServiceEnvFile({
    PLAIN: "hello",
    SPACED: "hello world",
    QUOTED: "it's fine",
  });
  expect(formatted).toContain("PLAIN=hello");
  expect(formatted).toContain("SPACED='hello world'");
  expect(formatted).toContain('QUOTED="it\'s fine"');
});

test("serviceInstall writes a LaunchAgent and loads it on macOS", async () => {
  const { run, calls } = recorder();
  const result = await serviceInstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    entry,
    env,
    run,
  });

  expect(result).toMatchObject({ platform: "launchd", installed: true });
  const file = launchdPlistPath(home);
  expect(result.file).toBe(file);
  expect(readFileSync(file, "utf8")).toContain(LAUNCHD_LABEL);
  expect(calls).toEqual([
    ["launchctl", "bootout", "gui/501", file],
    ["launchctl", "bootstrap", "gui/501", file],
    ["launchctl", "enable", `gui/501/${LAUNCHD_LABEL}`],
  ]);
});

test("serviceInstall keeps the plist and explains when launchctl cannot load it", async () => {
  const { run, calls } = recorder({
    bootstrap: { code: 5, stdout: "", stderr: "Could not find domain for user" },
    load: { code: 5, stdout: "", stderr: "Load failed: 5: Input/output error" },
  });
  const result = await serviceInstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    entry,
    env,
    run,
  });

  expect(result.installed).toBe(false);
  expect(result.detail).toContain("bootstrap: Could not find domain for user");
  expect(result.detail).toContain("load: Load failed");
  expect(result.instructions.join("\n")).toContain("launchctl bootstrap gui/501");
  expect(existsSync(launchdPlistPath(home))).toBe(true);
  expect(calls.map((call) => call[1])).toEqual(["bootout", "bootstrap", "load"]);
});

test("serviceInstall writes a systemd user unit and enables it on Linux", async () => {
  const { run, calls } = recorder();
  const result = await serviceInstall({ platform: "linux", homeDir: home, entry, env, run });

  expect(result).toMatchObject({ platform: "systemd", installed: true });
  const file = systemdUnitPath(home);
  expect(readFileSync(file, "utf8")).toContain("ExecStart=");
  expect(calls).toEqual([
    ["systemctl", "--user", "daemon-reload"],
    ["systemctl", "--user", "enable", SYSTEMD_UNIT_NAME],
    ["systemctl", "--user", "start", SYSTEMD_UNIT_NAME],
  ]);
});

test("serviceInstall registers the unit offline when no systemd user session exists", async () => {
  const { run } = recorder({
    "daemon-reload": { code: 1, stdout: "", stderr: "Failed to connect to bus" },
  });
  const result = await serviceInstall({ platform: "linux", homeDir: home, entry, env, run });

  expect(result.installed).toBe(true);
  expect(result.instructions.join("\n")).toContain("下次登录时生效");
  expect(existsSync(systemdUnitPath(home))).toBe(true);
  const link = path.join(
    home,
    ".config",
    "systemd",
    "user",
    "default.target.wants",
    SYSTEMD_UNIT_NAME,
  );
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
});

test("serviceInstall fails with instructions when systemctl is not installed", async () => {
  const { run } = recorder({
    "daemon-reload": { code: 1, stdout: "", stderr: "spawn systemctl ENOENT" },
  });
  const result = await serviceInstall({ platform: "linux", homeDir: home, entry, env, run });
  expect(result.installed).toBe(false);
  expect(result.detail).toContain("没有可用的 systemctl");
  expect(result.instructions.join("\n")).toContain("trendpublish daemon start");
});

test("serviceInstall reports when the unit cannot be started", async () => {
  const { run } = recorder({
    start: { code: 1, stdout: "", stderr: "Job failed" },
  });
  const result = await serviceInstall({ platform: "linux", homeDir: home, entry, env, run });
  expect(result.installed).toBe(true);
  expect(result.instructions.join("\n")).toContain("启动单元失败");
});

test("runServiceCommand reports a missing binary instead of a bare exit code", async () => {
  const result = await runServiceCommand("trendpublish-missing-command-xyz", []);
  expect(result.code).toBe(1);
  expect(result.stderr).toContain("ENOENT");
});

test("serviceInstall refuses unsupported platforms without touching the filesystem", async () => {
  const { run, calls } = recorder();
  const result = await serviceInstall({ platform: "win32", homeDir: home, entry, env, run });

  expect(result.installed).toBe(false);
  expect(result.instructions.join("\n")).toContain("trendpublish daemon start");
  expect(calls).toEqual([]);
});

test("serviceUninstall removes an existing registration and is idempotent", async () => {
  const { run, calls } = recorder();
  await serviceInstall({ platform: "darwin", homeDir: home, uid: 501, entry, env, run });

  const first = await serviceUninstall({ platform: "darwin", homeDir: home, uid: 501, run });
  expect(first).toMatchObject({ platform: "launchd", removed: true });
  expect(existsSync(launchdPlistPath(home))).toBe(false);
  expect(calls.at(-1)).toEqual(["launchctl", "bootout", `gui/501/${LAUNCHD_LABEL}`]);

  const second = await serviceUninstall({ platform: "darwin", homeDir: home, uid: 501, run });
  expect(second.removed).toBe(false);
});

test("serviceUninstall flags a real unload failure but ignores a stale file", async () => {
  const failing = recorder({
    bootout: { code: 1, stdout: "", stderr: "Operation not permitted" },
  });
  await serviceInstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    entry,
    env,
    run: failing.run,
  });
  const failed = await serviceUninstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    run: failing.run,
  });
  expect(failed).toMatchObject({ removed: true });
  expect(failed.detail).toContain("Operation not permitted");

  const stale = recorder({
    bootout: { code: 3, stdout: "", stderr: "Boot-out failed: 3: No such process" },
  });
  await serviceInstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    entry,
    env,
    run: stale.run,
  });
  const benign = await serviceUninstall({
    platform: "darwin",
    homeDir: home,
    uid: 501,
    run: stale.run,
  });
  expect(benign.removed).toBe(true);
  expect(benign.detail).toBeUndefined();
});

test("serviceUninstall removes an offline wants symlink without a user manager", async () => {
  const link = path.join(
    home,
    ".config",
    "systemd",
    "user",
    "default.target.wants",
    SYSTEMD_UNIT_NAME,
  );
  const offline = recorder({
    "daemon-reload": { code: 1, stdout: "", stderr: "Failed to connect to bus" },
  });
  await serviceInstall({ platform: "linux", homeDir: home, entry, env, run: offline.run });
  expect(existsSync(link)).toBe(true);

  const removed = await serviceUninstall({
    platform: "linux",
    homeDir: home,
    run: offline.run,
  });
  expect(removed).toMatchObject({ removed: true, detail: undefined });
  expect(existsSync(link)).toBe(false);
  expect(existsSync(systemdUnitPath(home))).toBe(false);
});

test("serviceUninstall disables the systemd unit before deleting it", async () => {
  const { run, calls } = recorder();
  await serviceInstall({ platform: "linux", homeDir: home, entry, env, run });
  const result = await serviceUninstall({ platform: "linux", homeDir: home, run });

  expect(result).toMatchObject({ platform: "systemd", removed: true });
  expect(existsSync(systemdUnitPath(home))).toBe(false);
  expect(calls.slice(-2)).toEqual([
    ["systemctl", "--user", "disable", SYSTEMD_UNIT_NAME],
    ["systemctl", "--user", "daemon-reload"],
  ]);
});
