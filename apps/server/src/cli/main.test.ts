import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { browserOpenCommand, runCommand } from "./main.ts";
import { CLI_PORT, readConfig, stateDir } from "./state.ts";
import { writeRelayCredential } from "../relay/credential.ts";

let home: string;
let previousHome: string | undefined;
let stdout: string[];
let stderr: string[];

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "tp-cli-cmd-"));
  previousHome = process.env.TRENDPUBLISH_HOME;
  process.env.TRENDPUBLISH_HOME = home;
  stdout = [];
  stderr = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  if (previousHome === undefined) delete process.env.TRENDPUBLISH_HOME;
  else process.env.TRENDPUBLISH_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const output = (): string => stdout.join("");

test("Windows browser launch avoids cmd shell parsing of OAuth URLs", () => {
  const url = 'http://127.0.0.1:53683/dashboard/workspace?token=abc&next="x"';
  const win = browserOpenCommand(url, "win32");
  expect(win.command.toLowerCase()).not.toContain("cmd");
  expect(win.args.at(-1)).toBe(url);
  expect(browserOpenCommand(url, "darwin")).toEqual({ command: "open", args: [url] });
  expect(browserOpenCommand(url, "linux")).toEqual({ command: "xdg-open", args: [url] });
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

test("open auto-starts daemon when server is unreachable", async () => {
  const daemonStart = vi.fn().mockResolvedValue(undefined);
  const openBrowser = vi.fn();
  expect(
    await runCommand(["open"], {
      isServerReachable: async () => false,
      daemonStart,
      openBrowser,
    }),
  ).toBe(0);
  expect(daemonStart).toHaveBeenCalledTimes(1);
  expect(openBrowser).toHaveBeenCalledWith(expect.stringContaining("/dashboard/workspace?token="));
});

test("open skips daemon start when server is already reachable", async () => {
  const daemonStart = vi.fn().mockResolvedValue(undefined);
  const openBrowser = vi.fn();
  expect(
    await runCommand(["open"], {
      isServerReachable: async () => true,
      daemonStart,
      openBrowser,
    }),
  ).toBe(0);
  expect(daemonStart).not.toHaveBeenCalled();
  expect(openBrowser).toHaveBeenCalledTimes(1);
});

test("unknown command and unknown daemon subcommand fail", async () => {
  expect(await runCommand(["bogus"])).toBe(1);
  expect(await runCommand(["daemon", "bogus"])).toBe(1);
  expect(await runCommand(["service", "bogus"])).toBe(1);
});

test("daemon start reports when the service is already running", async () => {
  await runCommand(["daemon", "start"], { daemonStart: async () => "already-running" });
  expect(output()).toContain("已在运行");
  stdout = [];
  await runCommand(["daemon", "start"], { daemonStart: async () => "started" });
  expect(output()).toContain("已启动");
});

test("daemon stop and delete succeed when nothing is registered", async () => {
  expect(await runCommand(["daemon", "stop"], { daemonStop: async () => false })).toBe(0);
  expect(output()).toContain("未在运行");
  stdout = [];
  expect(await runCommand(["daemon", "delete"], { daemonDelete: async () => false })).toBe(0);
  expect(output()).toContain("未注册");
  stdout = [];
  expect(await runCommand(["daemon", "stop"], { daemonStop: async () => true })).toBe(0);
  expect(output()).toContain("已停止");
});

test("daemon logs sanitizes the line count", async () => {
  const daemonLogs = vi.fn().mockResolvedValue("log");
  await runCommand(["daemon", "logs"], { daemonLogs });
  expect(daemonLogs).toHaveBeenLastCalledWith(50);

  await runCommand(["daemon", "logs", "abc"], { daemonLogs });
  expect(daemonLogs).toHaveBeenLastCalledWith(50);
  expect(stderr.join("")).toContain("无效的行数");

  await runCommand(["daemon", "logs", "-3"], { daemonLogs });
  expect(daemonLogs).toHaveBeenLastCalledWith(50);

  await runCommand(["daemon", "logs", "120"], { daemonLogs });
  expect(daemonLogs).toHaveBeenLastCalledWith(120);
});

test("daemon status shows uptime and warns when health fails", async () => {
  await runCommand(["init"]);
  stdout = [];
  await runCommand(["daemon", "status"], { daemonStatus: async () => null });
  expect(output()).toContain("未运行");
  stdout = [];

  await runCommand(["daemon", "status"], {
    daemonStatus: async () => ({
      name: "trendpublish",
      status: "online",
      pid: 7,
      uptime: 3_600_000,
    }),
    isServerReachable: async () => true,
  });
  expect(output()).toContain("pid 7");
  expect(output()).toContain("已运行 1 小时");
  stdout = [];

  await runCommand(["daemon", "status"], {
    daemonStatus: async () => ({ name: "trendpublish", status: "online", pid: 7 }),
    isServerReachable: async () => false,
  });
  expect(output()).toContain("健康检查未通过");
});

test("service install starts the daemon, then registers autostart", async () => {
  const daemonStart = vi.fn().mockResolvedValue("started");
  const serviceInstall = vi.fn().mockResolvedValue({
    platform: "launchd",
    installed: true,
    file: "/home/me/Library/LaunchAgents/com.becomeopc.trendpublish.plist",
    instructions: [],
  });
  expect(await runCommand(["service", "install"], { daemonStart, serviceInstall })).toBe(0);
  expect(daemonStart).toHaveBeenCalledTimes(1);
  expect(serviceInstall).toHaveBeenCalledTimes(1);
  expect(output()).toContain("已注册开机自启");
});

test("service install shows notes when autostart takes effect later", async () => {
  const serviceInstall = vi.fn().mockResolvedValue({
    platform: "systemd",
    installed: true,
    file: "/home/me/.config/systemd/user/trendpublish.service",
    instructions: ["当前 systemd 用户会话不可用，开机自启将在下次登录时生效。"],
  });
  expect(
    await runCommand(["service", "install"], {
      daemonStart: async () => "started",
      serviceInstall,
    }),
  ).toBe(0);
  expect(output()).toContain("下次登录时生效");
});

test("service install fails with instructions when registration is not possible", async () => {
  const daemonStart = vi.fn().mockResolvedValue("started");
  const serviceInstall = vi.fn().mockResolvedValue({
    platform: "systemd",
    installed: false,
    detail: "systemd 用户会话不可用",
    instructions: ["在登录会话中执行：systemctl --user enable --now trendpublish.service"],
  });
  expect(await runCommand(["service", "install"], { daemonStart, serviceInstall })).toBe(1);
  expect(stderr.join("")).toContain("systemd 用户会话不可用");
  expect(output()).toContain("systemctl --user enable --now");
});

test("service install does not start a daemon on platforms without autostart support", async () => {
  const daemonStart = vi.fn().mockResolvedValue("started");
  const serviceInstall = vi.fn().mockResolvedValue({
    platform: "unsupported",
    installed: false,
    detail: "当前平台（win32）不支持自动注册开机自启。",
    instructions: ["请手动将 `trendpublish daemon start` 加入系统启动项。"],
  });
  const code = await runCommand(["service", "install"], {
    daemonStart,
    serviceInstall,
    servicePlatform: () => "unsupported",
  });
  expect(code).toBe(1);
  expect(daemonStart).not.toHaveBeenCalled();
  expect(output()).toContain("trendpublish daemon start");
});

test("service uninstall reports a partial removal", async () => {
  const serviceUninstall = vi.fn().mockResolvedValue({
    platform: "launchd",
    removed: true,
    file: "/tmp/a.plist",
    detail: "已删除 /tmp/a.plist，但卸载服务失败：Operation not permitted",
  });
  expect(await runCommand(["service", "uninstall"], { serviceUninstall })).toBe(1);
  expect(stderr.join("")).toContain("Operation not permitted");
});

test("service uninstall is idempotent", async () => {
  const serviceUninstall = vi
    .fn()
    .mockResolvedValueOnce({ platform: "launchd", removed: true, file: "/tmp/a.plist" })
    .mockResolvedValueOnce({ platform: "launchd", removed: false });
  expect(await runCommand(["service", "uninstall"], { serviceUninstall })).toBe(0);
  expect(output()).toContain("已移除开机自启");
  stdout = [];
  expect(await runCommand(["service", "uninstall"], { serviceUninstall })).toBe(0);
  expect(output()).toContain("无需移除");
});

test("doctor distinguishes a free port, a healthy service and a foreign process", async () => {
  await runCommand(["init"]);
  stdout = [];

  await runCommand(["doctor"], {
    isPortInUse: async () => false,
    isServerReachable: async () => false,
  });
  expect(output()).toContain("未运行");
  expect(output()).toContain("Relay 订阅: 未登录");
  stdout = [];

  await runCommand(["doctor"], {
    isPortInUse: async () => true,
    isServerReachable: async () => true,
  });
  expect(output()).toContain("服务: 运行中，API key 有效");
  stdout = [];

  await runCommand(["doctor"], {
    isPortInUse: async () => true,
    isServerReachable: async () => false,
  });
  expect(output()).toContain("被占用，但 API key 认证失败");
});

test("doctor summarises the stored relay subscription", async () => {
  await runCommand(["init"]);
  writeRelayCredential({
    token: "header.eyJhbGciOiJub25lIn0.signature",
    expiresAt: "2099-01-01T00:00:00.000Z",
    product: "trendpublish",
    plan: "trendpublish-monthly",
    status: "active",
  });
  stdout = [];

  await runCommand(["doctor"], {
    isPortInUse: async () => false,
    isServerReachable: async () => false,
  });
  expect(output()).toContain(
    "Relay 订阅: trendpublish-monthly，状态 active，到期 2099-01-01T00:00:00.000Z",
  );
});

test("doctor reports a corrupt config and a missing dashboard bundle", async () => {
  writeFileSync(path.join(stateDir(), "config.json"), "{ broken");
  expect(await runCommand(["doctor"])).toBe(1);

  await runCommand(["init"]);
  process.env.TRENDPUBLISH_DASHBOARD_DIR = path.join(home, "dashboard");
  stdout = [];
  await runCommand(["doctor"], {
    isPortInUse: async () => false,
    isServerReachable: async () => false,
  });
  expect(output()).toContain(`缺失 ${path.join(home, "dashboard", "index.html")}`);
  delete process.env.TRENDPUBLISH_DASHBOARD_DIR;
});

test("init prints the fixed port", async () => {
  await runCommand(["init"]);
  expect(output()).toContain(`端口: ${CLI_PORT}`);
});

test("backup creates an integrity-checked database backup and copies local objects", async () => {
  await runCommand(["init"]);
  stdout = [];
  const dbPath = path.join(stateDir(), "trendpublish.sqlite3");
  const live = new Database(dbPath);
  live.pragma("journal_mode = WAL");
  live.exec("CREATE TABLE notes (body TEXT)");
  live.prepare("INSERT INTO notes (body) VALUES (?)").run("keep-me");
  try {
    writeFileSync(path.join(stateDir(), "objects", "asset.bin"), "asset-bytes");
    expect(await runCommand(["backup"])).toBe(0);
    expect(output()).toContain("备份完成:");
    expect(output()).toContain("对象存储:");

    const backupsDir = path.join(stateDir(), "backups");
    const entries = readdirSync(backupsDir);
    const dbBackup = entries.find((name) => /^trendpublish-.*\.sqlite3$/.test(name));
    expect(dbBackup).toBeDefined();
    const backupDb = new Database(path.join(backupsDir, dbBackup!), { readonly: true });
    try {
      expect(backupDb.prepare("SELECT body FROM notes").all()).toEqual([{ body: "keep-me" }]);
      expect(backupDb.pragma("integrity_check", { simple: true })).toBe("ok");
    } finally {
      backupDb.close();
    }
    const objectsBackup = entries.find((name) => name.startsWith("objects-"));
    expect(objectsBackup).toBeDefined();
    expect(readFileSync(path.join(backupsDir, objectsBackup!, "asset.bin"), "utf8")).toBe(
      "asset-bytes",
    );

    stdout = [];
    const customDir = path.join(home, "custom-backups");
    expect(await runCommand(["backup", `--output=${customDir}`])).toBe(0);
    expect(output()).toContain(customDir);
  } finally {
    live.close();
  }
});

test("backup reports a missing database and invalid arguments", async () => {
  expect(await runCommand(["backup"])).toBe(1);
  expect(stderr.join("")).toContain("数据库不存在");
  stderr = [];
  expect(await runCommand(["backup", "--output"])).toBe(1);
  expect(stderr.join("")).toContain("--output");
  stderr = [];
  expect(await runCommand(["backup", "--unknown"])).toBe(1);
  expect(stderr.join("")).toContain("未知 backup 参数");
});
