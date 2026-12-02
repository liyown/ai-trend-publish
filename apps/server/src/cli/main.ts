import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import {
  applyConfigToEnv,
  CLI_PORT,
  dashboardUrl,
  initConfig,
  readConfig,
  stateDir,
} from "./state.ts";
import {
  daemonDelete,
  daemonLogs,
  daemonRestart,
  daemonStart,
  daemonStatus,
  daemonStop,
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
    "  open                 打开浏览器进入 Dashboard",
    "  doctor               检查配置与数据库",
    "  daemon start         后台启动（pm2）",
    "  daemon stop          停止后台服务",
    "  daemon restart       重启后台服务",
    "  daemon status        查看后台服务状态",
    "  daemon logs [n]      查看最近 n 行日志（默认 50）",
    "  daemon delete        移除后台服务",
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

export async function runCommand(argv: string[]): Promise<number> {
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
      const url = `${dashboardUrl(config)}?token=${encodeURIComponent(config.apiKey)}`;
      openBrowser(url);
      out(url);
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
