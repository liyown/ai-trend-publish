import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildDaemonEnv, resolveDaemonEntry } from "./daemon.ts";
import { serviceEnvPath, stateDir } from "./state.ts";

/**
 * User-level autostart registration.
 *
 * pm2's own `startup`/`unstartup` are unusable from the bundled ESM CLI (they read `require.main`
 * and require root), so TrendPublish writes a launchd LaunchAgent (macOS) or a systemd user unit
 * (Linux) that runs `trendpublish daemon start` at login. Neither needs elevated rights.
 */
export const LAUNCHD_LABEL = "com.becomeopc.trendpublish";
export const SYSTEMD_UNIT_NAME = "trendpublish.service";

export type ServicePlatform = "launchd" | "systemd" | "unsupported";

export interface ServiceEntry {
  program: string;
  args: string[];
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface ServiceDeps {
  platform?: NodeJS.Platform;
  homeDir?: string;
  uid?: number;
  entry?: ServiceEntry;
  env?: Record<string, string>;
  run?: (command: string, args: string[]) => Promise<CommandResult>;
}

export interface ServiceInstallResult {
  platform: ServicePlatform;
  installed: boolean;
  file?: string;
  detail?: string;
  instructions: string[];
}

export interface ServiceUninstallResult {
  platform: ServicePlatform;
  removed: boolean;
  file?: string;
  /** Set when the registration was removed only partially (e.g. the service is still loaded). */
  detail?: string;
}

const execFileAsync = promisify(execFile);

/** Runs `launchctl` / `systemctl`, reporting spawn failures (missing binary) instead of a bare exit code. */
export async function runServiceCommand(command: string, args: string[]): Promise<CommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, { timeout: 15_000 });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failure = error as { code?: number | string; stdout?: string; stderr?: string };
    // ENOENT ("spawn systemctl ENOENT") arrives in `message`, with an empty `stderr`.
    const stderr = failure.stderr?.trim()
      ? failure.stderr
      : error instanceof Error
        ? error.message
        : String(error);
    return {
      code: typeof failure.code === "number" ? failure.code : 1,
      stdout: failure.stdout ?? "",
      stderr,
    };
  }
}

export function resolveServicePlatform(deps: ServiceDeps = {}): ServicePlatform {
  const platform = deps.platform ?? process.platform;
  if (platform === "darwin") return "launchd";
  if (platform === "linux") return "systemd";
  return "unsupported";
}

function resolveHome(deps: ServiceDeps): string {
  return deps.homeDir ?? homedir();
}

function resolveEntry(deps: ServiceDeps): ServiceEntry {
  if (deps.entry) return deps.entry;
  const { script, interpreter } = resolveDaemonEntry();
  return { program: interpreter, args: [script] };
}

function resolveEnv(deps: ServiceDeps): Record<string, string> {
  if (deps.env) return deps.env;
  // Ignore a previous service.env snapshot so re-installing captures the current shell env.
  const env = buildDaemonEnv({ includeServiceEnv: false });
  // launchd/systemd start with a minimal environment; pm2 and its daemon need a usable PATH.
  if (process.env.PATH) env.PATH = process.env.PATH;
  return env;
}

/** Writes the forwarded daemon env to a user-only (0600) file read by the CLI at service start. */
export function writeServiceEnvFile(env: Record<string, string>): string {
  const file = serviceEnvPath();
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, formatServiceEnvFile(env), { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Best-effort on platforms/filesystems that ignore POSIX modes.
  }
  return file;
}

function formatEnvValue(value: string): string {
  if (/^[A-Za-z0-9_./:@%+,-]*$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"') && !/[\r\n]/.test(value)) return `"${value}"`;
  return `"${value.replaceAll("\\", "\\\\").replaceAll("\n", "\\n").replaceAll("\r", "\\r")}"`;
}

export function formatServiceEnvFile(env: Record<string, string>): string {
  return `${Object.entries(env)
    .map(([key, value]) => `${key}=${formatEnvValue(value)}`)
    .join("\n")}\n`;
}

/**
 * Only non-secret bootstrap variables stay in the plist/unit; everything else lives in the
 * 0600 env file so secrets (proxy credentials, receipt secret, S3 keys, OTEL token) never sit
 * in a world-readable 0644 unit definition.
 */
export function serviceUnitEnv(env: Record<string, string>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of ["TRENDPUBLISH_HOME", "PATH"]) {
    if (env[key] !== undefined) result[key] = env[key]!;
  }
  return result;
}

function resolveRun(
  deps: ServiceDeps,
): (command: string, args: string[]) => Promise<CommandResult> {
  return deps.run ?? runServiceCommand;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Quotes one ExecStart/ExecStop argument for a systemd unit (`%` is a specifier prefix). */
function systemdQuote(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%")}"`;
}

export function launchdPlistPath(home: string): string {
  return path.join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
}

export function systemdUnitPath(home: string): string {
  return path.join(home, ".config", "systemd", "user", SYSTEMD_UNIT_NAME);
}

function systemdUserDir(home: string): string {
  return path.join(home, ".config", "systemd", "user");
}

/** `systemd enable` works by placing this symlink; written directly when no user manager is running. */
function systemdWantsLink(home: string): string {
  return path.join(systemdUserDir(home), "default.target.wants", SYSTEMD_UNIT_NAME);
}

/** Every wants-symlink that could enable the unit (the one we write plus any created by systemctl). */
function systemdWantsEntries(home: string): string[] {
  const userDir = systemdUserDir(home);
  if (!existsSync(userDir)) return [];
  return readdirSync(userDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith(".wants"))
    .map((entry) => path.join(userDir, entry.name, SYSTEMD_UNIT_NAME));
}

/** systemctl without a reachable user manager prints a bus error; anything else is a real failure. */
function isUserManagerUnavailable(result: CommandResult): boolean {
  return /failed to connect to bus|cannot autolaunch|cannot connect to bus/i.test(result.stderr);
}

function runDetail(result: CommandResult): string {
  return result.stderr.trim() || `退出码 ${result.code}`;
}

export function buildLaunchdPlist(options: {
  entry: ServiceEntry;
  env: Record<string, string>;
  logDir: string;
}): string {
  const programArguments = [...options.entry.args, "daemon", "start"]
    .map((value) => `    <string>${escapeXml(value)}</string>`)
    .join("\n");
  const environment = Object.entries(options.env)
    .map(
      ([key, value]) =>
        `    <key>${escapeXml(key)}</key>\n    <string>${escapeXml(value)}</string>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(options.entry.program)}</string>
${programArguments}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>EnvironmentVariables</key>
  <dict>
${environment}
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(path.join(options.logDir, "service.out.log"))}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(path.join(options.logDir, "service.err.log"))}</string>
</dict>
</plist>
`;
}

export function buildSystemdUnit(options: {
  entry: ServiceEntry;
  env: Record<string, string>;
}): string {
  const command = [options.entry.program, ...options.entry.args, "daemon"];
  const execStart = [...command, "start"].map(systemdQuote).join(" ");
  const execStop = [...command, "stop"].map(systemdQuote).join(" ");
  // Specifiers (`%h`, `%n`, ...) are expanded in Environment= too, so `%` must be doubled as well.
  const environment = Object.entries(options.env)
    .map(([key, value]) => `Environment=${systemdQuote(`${key}=${value}`)}`)
    .join("\n");
  return `[Unit]
Description=TrendPublish background service
After=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
${environment}
ExecStart=${execStart}
ExecStop=${execStop}
TimeoutStartSec=60
TimeoutStopSec=30

[Install]
WantedBy=default.target
`;
}

export async function serviceInstall(deps: ServiceDeps = {}): Promise<ServiceInstallResult> {
  const platform = resolveServicePlatform(deps);
  if (platform === "unsupported") {
    return {
      platform,
      installed: false,
      detail: `当前平台（${deps.platform ?? process.platform}）不支持自动注册开机自启。`,
      instructions: ["请手动将 `trendpublish daemon start` 加入系统启动项。"],
    };
  }
  const entry = resolveEntry(deps);
  const env = resolveEnv(deps);
  const home = resolveHome(deps);
  return platform === "launchd"
    ? installLaunchd({ deps, entry, env, home })
    : installSystemd({ deps, entry, env, home });
}

export async function serviceUninstall(deps: ServiceDeps = {}): Promise<ServiceUninstallResult> {
  const platform = resolveServicePlatform(deps);
  if (platform === "unsupported") return { platform, removed: false };
  const home = resolveHome(deps);
  const run = resolveRun(deps);
  const file = platform === "launchd" ? launchdPlistPath(home) : systemdUnitPath(home);
  const existed = existsSync(file);

  let unloaded: CommandResult;
  if (platform === "launchd") {
    const domain = `gui/${deps.uid ?? process.getuid?.() ?? 0}`;
    unloaded = await run("launchctl", ["bootout", `${domain}/${LAUNCHD_LABEL}`]);
  } else {
    // Only stop the autostart registration; `--now` would also stop a service the user is using.
    unloaded = await run("systemctl", ["--user", "disable", SYSTEMD_UNIT_NAME]);
    // Drop the wants symlinks even if systemctl could not run (no user manager): that is the
    // registration itself, so removing it offline is equivalent to `disable`.
    for (const link of systemdWantsEntries(home)) rmSync(link, { force: true });
  }
  rmSync(file, { force: true });
  rmSync(serviceEnvPath(), { force: true });
  if (platform === "systemd") await run("systemctl", ["--user", "daemon-reload"]);

  // Only flag a real failure: "nothing was loaded" and "no user manager" are normal for a stale file.
  const failed =
    unloaded.code !== 0 &&
    !isUserManagerUnavailable(unloaded) &&
    !/no such process|not find|not loaded|does not exist/i.test(unloaded.stderr);
  return {
    platform,
    removed: existed,
    file,
    detail:
      existed && failed ? `已删除 ${file}，但卸载服务失败：${runDetail(unloaded)}` : undefined,
  };
}

async function installLaunchd(context: {
  deps: ServiceDeps;
  entry: ServiceEntry;
  env: Record<string, string>;
  home: string;
}): Promise<ServiceInstallResult> {
  const { deps, entry, env, home } = context;
  const run = resolveRun(deps);
  const file = launchdPlistPath(home);
  const logDir = path.join(stateDir(), "logs");
  mkdirSync(path.dirname(file), { recursive: true });
  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  writeServiceEnvFile(env);
  writeFileSync(file, buildLaunchdPlist({ entry, env: serviceUnitEnv(env), logDir }), {
    mode: 0o644,
  });

  const domain = `gui/${deps.uid ?? process.getuid?.() ?? 0}`;
  // Drop any previous registration so re-installing picks up a new node/CLI path.
  await run("launchctl", ["bootout", domain, file]);
  const bootstrap = await run("launchctl", ["bootstrap", domain, file]);
  if (bootstrap.code === 0) {
    await run("launchctl", ["enable", `${domain}/${LAUNCHD_LABEL}`]);
    return { platform: "launchd", installed: true, file, instructions: [] };
  }
  // Older macOS releases (and some non-GUI sessions) only understand `load`.
  const legacy = await run("launchctl", ["load", "-w", file]);
  if (legacy.code === 0) {
    return { platform: "launchd", installed: true, file, instructions: [] };
  }
  const failures = [
    `bootstrap: ${bootstrap.stderr.trim() || `退出码 ${bootstrap.code}`}`,
    `load: ${legacy.stderr.trim() || `退出码 ${legacy.code}`}`,
  ];
  return {
    platform: "launchd",
    installed: false,
    file,
    detail: `已写入 ${file}，但 launchctl 加载失败（${failures.join("；")}）`,
    instructions: [
      `登录桌面会话后执行：launchctl bootstrap ${domain} ${file}`,
      "或直接重新登录 macOS，LaunchAgent 会在登录时自动加载。",
    ],
  };
}

async function installSystemd(context: {
  deps: ServiceDeps;
  entry: ServiceEntry;
  env: Record<string, string>;
  home: string;
}): Promise<ServiceInstallResult> {
  const { deps, entry, env, home } = context;
  const run = resolveRun(deps);
  const file = systemdUnitPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  writeServiceEnvFile(env);
  writeFileSync(file, buildSystemdUnit({ entry, env: serviceUnitEnv(env) }), { mode: 0o644 });

  const reloaded = await run("systemctl", ["--user", "daemon-reload"]);
  const enabled =
    reloaded.code === 0
      ? await run("systemctl", ["--user", "enable", SYSTEMD_UNIT_NAME])
      : reloaded;
  if (enabled.code !== 0) {
    // A missing systemctl means this is not a systemd host; the unit file alone cannot autostart.
    if (enabled.stderr.includes("ENOENT")) {
      return {
        platform: "systemd",
        installed: false,
        file,
        detail: `已写入 ${file}，但当前系统没有可用的 systemctl：${runDetail(enabled)}`,
        instructions: [
          "请改用发行版自带的服务管理器注册开机自启，命令为：trendpublish daemon start",
        ],
      };
    }
    // No user manager is running (ssh/container): `enable` is only a symlink, so write it directly.
    // It takes effect at the next login, when systemd starts the user manager.
    if (isUserManagerUnavailable(enabled)) {
      const link = systemdWantsLink(home);
      mkdirSync(path.dirname(link), { recursive: true });
      rmSync(link, { force: true });
      symlinkSync(`../${SYSTEMD_UNIT_NAME}`, link);
      return {
        platform: "systemd",
        installed: true,
        file,
        instructions: ["当前 systemd 用户会话不可用，开机自启将在下次登录时生效。"],
      };
    }
    return {
      platform: "systemd",
      installed: false,
      file,
      detail: `已写入 ${file}，但注册开机自启失败：${runDetail(enabled)}`,
      instructions: [`在登录会话中执行：systemctl --user enable ${SYSTEMD_UNIT_NAME}`],
    };
  }

  // Activate the unit so `systemctl --user stop/start` reflects reality right away. ExecStart is
  // `trendpublish daemon start`, which is a no-op here because the daemon is already running.
  const started = await run("systemctl", ["--user", "start", SYSTEMD_UNIT_NAME]);
  if (started.code !== 0) {
    return {
      platform: "systemd",
      installed: true,
      file,
      instructions: [
        `开机自启已注册，但启动单元失败：${runDetail(started)}`,
        `可手动执行：systemctl --user start ${SYSTEMD_UNIT_NAME}`,
      ],
    };
  }
  return { platform: "systemd", installed: true, file, instructions: [] };
}
