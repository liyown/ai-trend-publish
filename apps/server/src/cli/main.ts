import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import {
  applyConfigToEnv,
  CLI_PORT,
  dashboardUrl,
  initConfig,
  readConfig,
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
import {
  daemonDelete,
  daemonLogs,
  daemonRestart,
  daemonStart,
  daemonStatus,
  daemonStop,
  isServerReachable,
  serviceInstall,
  serviceUninstall,
} from "./daemon.ts";

const out = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const err = (text: string): void => {
  process.stderr.write(`${text}\n`);
};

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
    "  doctor               检查配置与数据库",
    "  daemon start         后台启动（pm2）",
    "  daemon stop          停止后台服务",
    "  daemon restart       重启后台服务",
    "  daemon status        查看后台服务状态",
    "  daemon logs [n]      查看最近 n 行日志（默认 50）",
    "  daemon delete        移除后台服务",
    "  service install      注册开机自启（systemd / launchd）",
    "  service uninstall    移除开机自启",
    "  help                 显示本帮助",
  ].join("\n");
}

function openBrowser(url: string): void {
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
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
    }
    server.on("error", (error) => {
      cleanup();
      reject(error);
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
  }).catch(() => null);
  if (!registerResponse?.ok) {
    throw new Error(
      `端口 ${port} 已被占用（当前运行的服务不支持接管 OAuth 回调）。请先停止占用 ${port} 的进程后再执行 trendpublish login。`,
    );
  }
  openBrowser(authorizeUrl);
  const waitResponse = await fetch(
    `${baseUrl}/api/cli/oauth-callback/wait?state=${encodeURIComponent(expectedState)}`,
    { headers },
  );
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
): Promise<{ code: string; viaRunningServer: boolean }> {
  try {
    const code = await waitForLoopbackCode(port, expectedState, authorizeUrl);
    return { code, viaRunningServer: false };
  } catch (error) {
    const errno = (error as NodeJS.ErrnoException | null)?.code;
    if (errno !== "EADDRINUSE") throw error;
    const code = await waitForRunningServerCallback(port, expectedState, authorizeUrl);
    return { code, viaRunningServer: true };
  }
}

async function notifyRunningServerRelaySync(port: number): Promise<void> {
  const config = readConfig();
  if (!config) return;
  await fetch(`http://127.0.0.1:${port}/api/cli/relay-sync`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}` },
  }).catch(() => undefined);
}

export interface RunCommandDeps {
  isServerReachable?: typeof isServerReachable;
  daemonStart?: typeof daemonStart;
  openBrowser?: (url: string) => void;
}

export async function runCommand(argv: string[], deps: RunCommandDeps = {}): Promise<number> {
  const [command, ...rest] = argv;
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
      applyConfigToEnv(config);
      const { default: startServer } = await import("../server.ts");
      await startServer(config.port);
      return 0;
    }
    case "open": {
      const config = readConfig() ?? initConfig();
      const checkReachable = deps.isServerReachable ?? isServerReachable;
      if (!(await checkReachable(config))) {
        out("后台服务未运行，正在自动启动…");
        await (deps.daemonStart ?? daemonStart)();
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
      const { code, viaRunningServer } = await acquireOAuthCode(CLI_PORT, state, authorizeUrl);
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
      if (viaRunningServer) {
        await notifyRunningServerRelaySync(CLI_PORT);
      }
      out(`已登录，relay 凭证已保存（${entitlement.plan}，到期 ${entitlement.expires_at}）`);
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
      return 0;
    }
    case "daemon": {
      const sub = rest[0];
      switch (sub) {
        case "start":
          await daemonStart();
          out("后台服务已启动（pm2）");
          return 0;
        case "stop":
          await daemonStop();
          out("后台服务已停止");
          return 0;
        case "restart":
          await daemonRestart();
          out("后台服务已重启");
          return 0;
        case "delete":
          await daemonDelete();
          out("后台服务已移除");
          return 0;
        case "status": {
          const status = await daemonStatus();
          out(
            status
              ? `${status.name}: ${status.status}${status.pid ? ` (pid ${status.pid})` : ""}`
              : "后台服务未运行",
          );
          return 0;
        }
        case "logs": {
          const lines = Number(rest[1]) || 50;
          out(await daemonLogs(lines));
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
        await serviceInstall();
        out("已注册开机自启（Linux systemd 可能需 sudo；macOS launchd 用户级）");
        return 0;
      }
      if (sub === "uninstall") {
        await serviceUninstall();
        out("已移除开机自启");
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

// Run only when invoked directly (not when imported by tests).
if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  runCommand(process.argv.slice(2))
    .then((code) => {
      if (code !== 0) process.exitCode = code;
    })
    .catch((error) => {
      err(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    });
}

export { CLI_PORT };
