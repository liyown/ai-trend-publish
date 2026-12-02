import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pm2 from "pm2";
import { CLI_PROCESS_NAME, initConfig, stateDir } from "./state.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

function call<T>(method: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    (pm2 as unknown as Record<string, (...a: unknown[]) => void>)[method](
      ...args,
      (error: Error | null, result: T) => (error ? reject(error) : resolve(result)),
    );
  });
}

function resolveInterpreter(): string {
  // Prefer the workspace tsx binary so the TS entry runs without a build step.
  let dir = here;
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, "node_modules", ".bin", "tsx");
    if (existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  return "tsx";
}

export interface DaemonStatus {
  name: string;
  status: string;
  pid?: number;
  restarts?: number;
  uptime?: number;
}

async function withConnection<T>(run: () => Promise<T>): Promise<T> {
  await call("connect");
  try {
    return await run();
  } finally {
    pm2.disconnect();
  }
}

export async function daemonStart(): Promise<void> {
  initConfig();
  const script = path.join(here, "main.ts");
  await withConnection(async () => {
    const existing = await call<DaemonStatus[]>("describe", CLI_PROCESS_NAME);
    if (Array.isArray(existing) && existing.length > 0) {
      await call("restart", CLI_PROCESS_NAME);
      return;
    }
    await call("start", {
      name: CLI_PROCESS_NAME,
      script,
      args: ["start"],
      interpreter: resolveInterpreter(),
      env: { TRENDPUBLISH_HOME: stateDir() },
      autorestart: true,
      max_restarts: 10,
    });
  });
}

export async function daemonStop(): Promise<void> {
  await withConnection(() => call("stop", CLI_PROCESS_NAME));
}

export async function daemonRestart(): Promise<void> {
  await withConnection(() => call("restart", CLI_PROCESS_NAME));
}

export async function daemonDelete(): Promise<void> {
  await withConnection(() => call("delete", CLI_PROCESS_NAME));
}

export async function daemonStatus(): Promise<DaemonStatus | null> {
  return withConnection(async () => {
    const described = await call<DaemonStatus[]>("describe", CLI_PROCESS_NAME);
    if (!Array.isArray(described) || described.length === 0) return null;
    const process = described[0] as DaemonStatus & { pm2_env?: Record<string, unknown> };
    const env = process.pm2_env ?? {};
    const status = typeof env.status === "string" ? env.status : (process.status ?? "unknown");
    return {
      name: CLI_PROCESS_NAME,
      status,
      pid: process.pid,
      restarts: typeof env.restart_time === "number" ? env.restart_time : undefined,
      uptime: typeof env.pm_uptime === "number" ? env.pm_uptime : undefined,
    };
  });
}

function startupPlatform(): string {
  return process.platform === "darwin" ? "launchd" : "systemd";
}

/** Registers autostart: ensures the daemon exists, saves the process list, installs the init service. */
export async function serviceInstall(): Promise<void> {
  await daemonStart();
  await withConnection(async () => {
    await call("save");
    await call("startup", startupPlatform());
  });
}

export async function serviceUninstall(): Promise<void> {
  await withConnection(() => call("unstartup", startupPlatform()));
}

export async function daemonLogs(lines = 50): Promise<string> {
  // pm2 stores per-process log files under ~/.pm2/logs; read the tail directly.
  const { readFileSync } = await import("node:fs");
  const { homedir } = await import("node:os");
  const logPath = path.join(homedir(), ".pm2", "logs", `${CLI_PROCESS_NAME}-out.log`);
  const errPath = path.join(homedir(), ".pm2", "logs", `${CLI_PROCESS_NAME}-error.log`);
  const tail = (file: string): string[] => {
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").split("\n").slice(-lines);
  };
  return [...tail(logPath), ...tail(errPath)].join("\n");
}
