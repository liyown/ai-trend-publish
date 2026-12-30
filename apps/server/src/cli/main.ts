import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  backupsDir,
  CLI_PORT,
  dashboardUrl,
  dotenvPath,
  initConfig,
  loadEnvFileIfExists,
  objectsPath,
  prepareStartEnv,
  readConfig,
  sqlitePath,
  stateDir,
  writeRelayCredential,
} from "./state.ts";
import {
  buildAuthorizeUrl,
  createPkce,
  createState,
  DEFAULT_ISSUER,
  exchangeCode,
  fetchEntitlement,
} from "../relay/oauth.ts";
import { inspectRelayCredential, readRelayCredential } from "../relay/credential.ts";
import {
  DEFAULT_LOG_LINES,
  daemonDelete,
  daemonLogs,
  daemonRestart,
  daemonStart,
  daemonStatus,
  daemonStop,
  detectPortInUse,
  isServerReachable,
  normalizeLogLines,
} from "./daemon.ts";
import { resolveServicePlatform, serviceInstall, serviceUninstall } from "./service.ts";
import { backupState } from "../ops/backup.ts";

const out = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const err = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function usage(): string {
  return [
    "TrendPublish — 自托管内容发布服务",
    "",
    "用法: trendpublish <命令>",
    "",
    "  init                 初始化 ~/.trendpublish（生成 API key、固定端口）",
    "  start                前台启动服务",
    "  open                 打开浏览器进入 Dashboard（未运行时自动后台启动）",
    "  login                登录 becomeopc 获取 relay 订阅凭证（OAuth loopback）",
    "  doctor               检查配置、端口、服务与订阅状态",
    "  backup [--output <dir>]  在线备份 SQLite 数据库与本地对象存储（默认 ~/.trendpublish/backups）",
    "  daemon start         后台启动（pm2；已在健康运行时不会重启）",
    "  daemon stop          停止后台服务",
    "  daemon restart       重启后台服务",
    "  daemon status        查看后台服务状态",
    "  daemon logs [n]      查看最近 n 行日志（默认 50）",
    "  daemon delete        移除后台服务",
    "  service install      注册开机自启（macOS launchd / Linux systemd 用户单元）",
    "  service uninstall    移除开机自启",
    "  help                 显示本帮助",
  ].join("\n");
}

/**
 * Returns the OS command used to open a URL in the default browser. On Windows we avoid
 * `cmd /c start` entirely because cmd parses `&`/quotes in the URL and enables command
 * injection; `rundll32 url.dll,FileProtocolHandler` receives the URL as a single argv.
 */
export function browserOpenCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "win32") {
    return { command: "rundll32.exe", args: ["url.dll,FileProtocolHandler", url] };
  }
  return { command: "xdg-open", args: [url] };
}

function openBrowser(url: string): void {
  let spec: { command: string; args: string[] };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("unsupported protocol");
    }
    spec = browserOpenCommand(url);
  } catch {
    err(`无法自动打开浏览器，请手动访问 ${url}`);
    return;
  }
  const child = spawn(spec.command, spec.args, { stdio: "ignore", detached: true });
  child.on("error", () => err(`无法自动打开浏览器，请手动访问 ${url}`));
  child.unref();
}

/** Runs the RFC 8252 loopback redirect: listens on the fixed port, opens the browser, awaits the code. */
function waitForLoopbackCode(
  port: number,
  expectedState: string,
  authorizeUrl: string,
  timeoutMs = 180_000,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "", `http://127.0.0.1:${port}`);
      if (url.pathname !== "/callback") {
        res.writeHead(404);
        res.end();
        return;
      }
      const oauthError = url.searchParams.get("error");
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const finish = (status: number, body: string) => {
        res.writeHead(status, { "content-type": "text/html; charset=utf-8" });
        res.end(body);
        cleanup();
      };
      if (oauthError) {
        finish(400, "<html><body><h2>登录失败，可关闭此页面。</h2></body></html>");
        reject(new Error(`OAuth 错误：${oauthError}`));
        return;
      }
      if (!code || state !== expectedState) {
        finish(400, "<html><body><h2>state 不匹配，登录已拒绝。</h2></body></html>");
        reject(new Error("OAuth state 不匹配"));
        return;
      }
      finish(200, "<html><body><h2>登录成功，可关闭此页面返回 TrendPublish。</h2></body></html>");
      resolve(code);
    });
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("登录超时（180 秒未收到回调）"));
    }, timeoutMs);
    function cleanup(): void {
      clearTimeout(timer);
      server.close();
      // Keep-alive sockets from the browser would otherwise hold the listener open.
      server.closeIdleConnections?.();
    }
    server.on("error", (error) => {
      cleanup();
      // Preserve `code` so the caller can still detect EADDRINUSE and hand off to a running server.
      const wrapped = new Error(`无法监听本地回调端口 ${port}：${messageOf(error)}`) as Error & {
        code?: string;
      };
      wrapped.code = (error as NodeJS.ErrnoException).code;
      reject(wrapped);
    });
    server.listen(port, "127.0.0.1", () => openBrowser(authorizeUrl));
  });
}

/** Falls back to delegating /callback through an already-running local TrendPublish server. */
async function waitForRunningServerCallback(
  port: number,
  expectedState: string,
  authorizeUrl: string,
  timeoutMs = 180_000,
): Promise<string> {
  const config = readConfig();
  if (!config) {
    throw new Error(
      `端口 ${port} 已被占用，且未找到本地 TrendPublish 配置。请先释放端口 ${port} 后重试。`,
    );
  }
  const baseUrl = `http://127.0.0.1:${port}`;
  const headers = {
    authorization: `Bearer ${config.apiKey}`,
    "content-type": "application/json",
  };
  const registerResponse = await fetch(`${baseUrl}/api/cli/oauth-callback/register`, {
    method: "POST",
    headers,
    body: JSON.stringify({ state: expectedState, timeoutMs }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!registerResponse?.ok) {
    const reason =
      registerResponse?.status === 401
        ? "本地服务的 API key 与当前配置不一致（可运行 trendpublish daemon restart 重新同步）。"
        : "当前运行的服务不支持接管 OAuth 回调。";
    throw new Error(
      `端口 ${port} 已被占用。${reason}请先停止占用 ${port} 的进程后再执行 trendpublish login。`,
    );
  }
  openBrowser(authorizeUrl);
  const waitResponse = await fetch(
    `${baseUrl}/api/cli/oauth-callback/wait?state=${encodeURIComponent(expectedState)}`,
    { headers, signal: AbortSignal.timeout(timeoutMs + 10_000) },
  ).catch((error: unknown) => {
    throw new Error(`等待 OAuth 回调时与本地服务的连接中断：${messageOf(error)}`);
  });
  const body = (await waitResponse.json().catch(() => ({}))) as {
    code?: string;
    error?: string;
  };
  if (!waitResponse.ok || !body.code) {
    throw new Error(body.error || `等待 OAuth 回调失败（HTTP ${waitResponse.status}）`);
  }
  return body.code;
}

async function acquireOAuthCode(
  port: number,
  expectedState: string,
  authorizeUrl: string,
): Promise<string> {
  try {
    return await waitForLoopbackCode(port, expectedState, authorizeUrl);
  } catch (error) {
    const errno = (error as NodeJS.ErrnoException | null)?.code;
    if (errno !== "EADDRINUSE") throw error;
    return waitForRunningServerCallback(port, expectedState, authorizeUrl);
  }
}

async function notifyRunningServerRelaySync(port: number): Promise<void> {
  const config = readConfig();
  if (!config) return;
  await fetch(`http://127.0.0.1:${port}/api/cli/relay-sync`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

function formatUptime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  if (minutes > 0) return `${minutes} 分`;
  return `${totalSeconds} 秒`;
}

function formatExpiry(value: string | null | undefined): string {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : "未知";
}

export interface RunCommandDeps {
  isServerReachable?: typeof isServerReachable;
  isPortInUse?: typeof detectPortInUse;
  daemonStart?: typeof daemonStart;
  daemonStop?: typeof daemonStop;
  daemonDelete?: typeof daemonDelete;
  daemonStatus?: typeof daemonStatus;
  daemonLogs?: typeof daemonLogs;
  serviceInstall?: typeof serviceInstall;
  serviceUninstall?: typeof serviceUninstall;
  servicePlatform?: typeof resolveServicePlatform;
  openBrowser?: (url: string) => void;
  backupState?: typeof backupState;
}

function parseBackupArgs(args: string[]): { output?: string; error?: string } {
  let output: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--output") {
      const value = args[index + 1];
      if (!value || value.startsWith("--")) return { error: "--output 需要一个目录参数" };
      output = value;
      index += 1;
    } else if (arg.startsWith("--output=")) {
      const value = arg.slice("--output=".length);
      if (!value) return { error: "--output 需要一个目录参数" };
      output = value;
    } else {
      return { error: `未知 backup 参数: ${arg}` };
    }
  }
  return { output };
}

export async function runCommand(argv: string[], deps: RunCommandDeps = {}): Promise<number> {
  const [command, ...rest] = argv;
  const isReachable = deps.isServerReachable ?? isServerReachable;
  const isPortInUse = deps.isPortInUse ?? detectPortInUse;
  const startDaemon = deps.daemonStart ?? daemonStart;
  const stopDaemon = deps.daemonStop ?? daemonStop;
  const deleteDaemon = deps.daemonDelete ?? daemonDelete;
  const getDaemonStatus = deps.daemonStatus ?? daemonStatus;
  const readDaemonLogs = deps.daemonLogs ?? daemonLogs;
  const installService = deps.serviceInstall ?? serviceInstall;
  const uninstallService = deps.serviceUninstall ?? serviceUninstall;
  const servicePlatform = deps.servicePlatform ?? resolveServicePlatform;

  switch (command) {
    case "init": {
      const config = initConfig();
      out(`已初始化 ${stateDir()}`);
      out(`端口: ${config.port}  Dashboard: ${dashboardUrl(config)}`);
      out(`API key: ${config.apiKey}`);
      return 0;
    }
    case "start": {
      const config = initConfig();
      prepareStartEnv(config);
      const { initializeAppConfig } = await import("#shared/config");
      initializeAppConfig({ envFile: false });
      const { default: startServer } = await import("../server.ts");
      await startServer(config.port);
      return 0;
    }
    case "open": {
      const config = readConfig() ?? initConfig();
      if (!(await isReachable(config))) {
        out("后台服务未运行，正在自动启动…");
        await startDaemon();
      }
      const url = `${dashboardUrl(config)}/workspace?token=${encodeURIComponent(config.apiKey)}`;
      (deps.openBrowser ?? openBrowser)(url);
      out(url);
      return 0;
    }
    case "login": {
      const issuer = process.env.TRENDPUBLISH_BECOMEOPC_ISSUER?.trim() || DEFAULT_ISSUER;
      const redirectUri = `http://127.0.0.1:${CLI_PORT}/callback`;
      const pkce = createPkce();
      const state = createState();
      const authorizeUrl = buildAuthorizeUrl({
        issuer,
        redirectUri,
        challenge: pkce.challenge,
        state,
      });
      out("正在打开浏览器登录 becomeopc…");
      const code = await acquireOAuthCode(CLI_PORT, state, authorizeUrl);
      const tokens = await exchangeCode({ issuer, redirectUri, code, verifier: pkce.verifier });
      const entitlement = await fetchEntitlement({ issuer, accessToken: tokens.access_token });
      writeRelayCredential({
        token: entitlement.token,
        refreshToken: tokens.refresh_token,
        expiresAt: entitlement.expires_at,
        product: entitlement.product,
        plan: entitlement.plan,
        status: entitlement.status,
        periodEnd: entitlement.period_end,
        trialEnd: entitlement.trial_end,
      });
      // The running server must pick up the new token now rather than at its next 6-hour sync.
      // On macOS the loopback listener wins over the server's wildcard bind, so this cannot be
      // conditional on the callback having been delegated. A missing server simply fails fast.
      await notifyRunningServerRelaySync(readConfig()?.port ?? CLI_PORT);
      out(
        `已登录，relay 凭证已保存（${entitlement.plan || "未知套餐"}，到期 ${formatExpiry(entitlement.expires_at)}）`,
      );
      return 0;
    }
    case "doctor": {
      const config = readConfig();
      if (!config) {
        err("尚未初始化，请先运行 trendpublish init");
        return 1;
      }
      const dbPath = path.join(stateDir(), "trendpublish.sqlite3");
      out(`状态目录: ${stateDir()}`);
      out(`端口: ${config.port}`);
      out(`数据库: ${dbPath} ${existsSync(dbPath) ? "（存在）" : "（尚未创建，首次启动时生成）"}`);
      out(`配置: ${existsSync(path.join(stateDir(), "config.json")) ? "OK" : "缺失"}`);

      const [portInUse, reachable] = await Promise.all([
        isPortInUse(config.port),
        isReachable(config),
      ]);
      if (!portInUse) {
        out(`服务: 未运行（端口 ${config.port} 空闲）`);
      } else if (reachable) {
        out("服务: 运行中，API key 有效");
      } else {
        out(
          `服务: 端口 ${config.port} 被占用，但 API key 认证失败` +
            "（可能是其他进程，或配置与服务不一致；可运行 trendpublish daemon restart 重新同步）",
        );
      }

      const credential = readRelayCredential();
      if (!credential) {
        out("Relay 订阅: 未登录（运行 trendpublish login）");
      } else {
        const summary = inspectRelayCredential(credential);
        const plan = summary.plan ?? "未知套餐";
        const status = summary.expired
          ? "已过期"
          : `状态 ${summary.status ?? "未知"}，到期 ${formatExpiry(summary.expiresAt)}`;
        out(`Relay 订阅: ${plan}，${status}`);
      }

      const dashboardDir = process.env.TRENDPUBLISH_DASHBOARD_DIR?.trim();
      if (dashboardDir) {
        out(
          `Dashboard: ${existsSync(path.join(dashboardDir, "index.html")) ? "OK" : `缺失 ${path.join(dashboardDir, "index.html")}`}`,
        );
      }
      return 0;
    }
    case "backup": {
      const parsed = parseBackupArgs(rest);
      if (parsed.error) {
        err(parsed.error);
        return 1;
      }
      const dbPath = sqlitePath();
      if (!existsSync(dbPath)) {
        err(`数据库不存在：${dbPath}（请先运行 trendpublish start 生成数据）`);
        return 1;
      }
      // Respect an explicit/.env object storage directory the same way `start` does; the CLI
      // SQLite path always lives in the state directory.
      loadEnvFileIfExists(dotenvPath());
      const objectStoragePath =
        process.env.TRENDPUBLISH_OBJECT_STORAGE_PATH?.trim() || objectsPath();
      const outputDir = parsed.output ? path.resolve(parsed.output) : backupsDir();
      const runBackup = deps.backupState ?? backupState;
      try {
        const result = await runBackup({
          sqlitePath: dbPath,
          outputDir,
          objectStoragePath,
        });
        out(`备份完成: ${result.sqliteBackupPath}`);
        if (result.objectsBackupPath) out(`对象存储: ${result.objectsBackupPath}`);
        return 0;
      } catch (error) {
        err(`备份失败：${messageOf(error)}`);
        return 1;
      }
    }
    case "daemon": {
      const sub = rest[0];
      switch (sub) {
        case "start": {
          const result = await startDaemon();
          out(result === "already-running" ? "后台服务已在运行" : "后台服务已启动（pm2）");
          return 0;
        }
        case "stop": {
          const stopped = await stopDaemon();
          out(stopped ? "后台服务已停止" : "后台服务未在运行，无需停止");
          return 0;
        }
        case "restart": {
          await daemonRestart();
          out("后台服务已重启");
          return 0;
        }
        case "delete": {
          const removed = await deleteDaemon();
          out(removed ? "后台服务已移除" : "后台服务未注册，无需移除");
          return 0;
        }
        case "status": {
          const status = await getDaemonStatus();
          if (!status) {
            out("后台服务未运行");
            return 0;
          }
          const details: string[] = [];
          if (status.pid) details.push(`pid ${status.pid}`);
          if (typeof status.uptime === "number")
            details.push(`已运行 ${formatUptime(status.uptime)}`);
          let line = `${status.name}: ${status.status}`;
          if (details.length > 0) line += ` (${details.join(", ")})`;
          const config = readConfig();
          if (status.status === "online" && config && !(await isReachable(config))) {
            line +=
              "\n警告：PM2 进程在线，但健康检查未通过（运行 trendpublish daemon logs 查看详情）。";
          }
          out(line);
          return 0;
        }
        case "logs": {
          const raw = rest[1];
          const requested = raw === undefined ? DEFAULT_LOG_LINES : Number(raw);
          const valid = Number.isFinite(requested) && requested >= 1;
          if (raw !== undefined && !valid) {
            err(`无效的行数 "${raw}"，已改用默认 ${DEFAULT_LOG_LINES} 行。`);
          }
          out(await readDaemonLogs(valid ? normalizeLogLines(requested) : DEFAULT_LOG_LINES));
          return 0;
        }
        default:
          err(`未知 daemon 子命令: ${sub ?? "(缺失)"}`);
          out(usage());
          return 1;
      }
    }
    case "service": {
      const sub = rest[0];
      if (sub === "install") {
        // Start first so the autostart entry's own `daemon start` (launchd runs it on load) is a no-op.
        if (servicePlatform() !== "unsupported") await startDaemon();
        const result = await installService();
        if (result.installed) {
          out(`已注册开机自启（${result.file}）`);
          // e.g. "takes effect at next login" or "the unit could not be started".
          for (const line of result.instructions) out(`  ${line}`);
          return 0;
        }
        err(result.detail ?? "注册开机自启失败");
        for (const line of result.instructions) out(line);
        return 1;
      }
      if (sub === "uninstall") {
        const result = await uninstallService();
        if (result.detail) {
          out(result.removed ? `已移除开机自启（${result.file}）` : "未注册开机自启，无需移除");
          err(result.detail);
          return 1;
        }
        if (result.platform === "unsupported") {
          out("当前平台不支持开机自启，无需移除");
          return 0;
        }
        out(result.removed ? `已移除开机自启（${result.file}）` : "未注册开机自启，无需移除");
        return 0;
      }
      err(`未知 service 子命令: ${sub ?? "(缺失)"}（可用 install / uninstall）`);
      return 1;
    }
    case "help":
    case undefined:
      out(usage());
      return 0;
    default:
      err(`未知命令: ${command}`);
      out(usage());
      return 1;
  }
}

/** True when this module is the process entry point (argv[1] may be a symlink or contain spaces). */
function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

// Run only when invoked directly (not when imported by tests).
if (isDirectRun()) {
  runCommand(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((error) => {
      err(messageOf(error));
      process.exitCode = 1;
    });
}

export { CLI_PORT };
