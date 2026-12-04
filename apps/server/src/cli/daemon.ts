import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pm2 from "pm2";
import { type CliConfig, CLI_PROCESS_NAME, initConfig, stateDir } from "./state.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

const READY_POLL_INTERVAL_MS = 250;
const READY_TIMEOUT_MS = 8_000;
const HEALTH_REQUEST_TIMEOUT_MS = 1_500;

function call<T>(method: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    (pm2 as unknown as Record<string, (...a: unknown[]) => void>)[method](
      ...args,
      (error: Error | null, result: T) => (error ? reject(error) : resolve(result)),
    );
  });
}

function resolveInterpreter(startDir = here): string {
  // Prefer the workspace tsx binary so the TS entry runs without a build step.
  let dir = startDir;
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(dir, "node_modules", ".bin", "tsx");
    if (existsSync(candidate)) return candidate;
    dir = path.dirname(dir);
  }
  return "tsx";
}

/**
 * Resolves the script + interpreter for pm2:
 * - Published single-bin package (`dist/app.js` next to `dist/cli.js`): run `dist/cli.js` with `node`.
 * - Monorepo source (`apps/server/src/cli/main.ts`): run `main.ts` with `tsx`.
 */
export function resolveDaemonEntry(dir = here): { script: string; interpreter: string } {
  const bundledCli = path.join(dir, "cli.js");
  if (existsSync(bundledCli)) {
    return { script: bundledCli, interpreter: process.execPath };
  }
  return { script: path.join(dir, "main.ts"), interpreter: resolveInterpreter(dir) };
}

export interface DaemonStatus {
  name: string;
  status: string;
  pid?: number;
  restarts?: number;
  uptime?: number;
}

export interface Pm2ProcessDescription {
  name?: string;
  pid?: number;
  status?: string;
  pm2_env?: {
    status?: string;
    pm_exec_path?: string;
    exec_interpreter?: string;
    restart_time?: number;
    pm_uptime?: number;
  };
}

export interface Pm2Client {
  connect(): Promise<void>;
  disconnect(): void;
  describe(name: string): Promise<Pm2ProcessDescription[]>;
  list(): Promise<Pm2ProcessDescription[]>;
  start(options: Record<string, unknown>): Promise<unknown>;
  restart(name: string): Promise<unknown>;
  delete(name: string): Promise<unknown>;
  stop(name: string): Promise<unknown>;
  killDaemon(): Promise<void>;
  update(): Promise<void>;
  save(): Promise<void>;
  startup(platform: string): Promise<void>;
  unstartup(platform: string): Promise<void>;
}

const defaultPm2Client: Pm2Client = {
  connect: () => call<void>("connect"),
  disconnect: () => pm2.disconnect(),
  describe: (name) => call<Pm2ProcessDescription[]>("describe", name),
  list: () => call<Pm2ProcessDescription[]>("list"),
  start: (options) => call("start", options),
  restart: (name) => call("restart", name),
  delete: (name) => call("delete", name),
  stop: (name) => call("stop", name),
  killDaemon: async () => {
    await call("killDaemon");
    delete process.env.PM2_STATUS;
  },
  update: () => call<void>("update"),
  save: () => call<void>("save"),
  startup: (platform) => call<void>("startup", platform),
  unstartup: (platform) => call<void>("unstartup", platform),
};

export interface DaemonControlDeps {
  pm2?: Pm2Client;
  entry?: { script: string; interpreter: string };
  isReachable?: (config: CliConfig) => Promise<boolean>;
  delay?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  readyTimeoutMs?: number;
}

function defaultDelay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Checks whether the local TrendPublish server is accepting authenticated health requests. */
export async function isServerReachable(
  config: CliConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const response = await fetchImpl(`http://127.0.0.1:${config.port}/api/health`, {
      headers: { authorization: `Bearer ${config.apiKey}` },
      signal: AbortSignal.timeout(HEALTH_REQUEST_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function withConnection<T>(client: Pm2Client, run: () => Promise<T>): Promise<T> {
  await client.connect();
  try {
    return await run();
  } finally {
    client.disconnect();
  }
}

function readProcessStatus(proc: Pm2ProcessDescription | undefined): string {
  if (!proc) return "stopped";
  return typeof proc.pm2_env?.status === "string"
    ? proc.pm2_env.status
    : (proc.status ?? "unknown");
}

function buildDaemonEnv(): Record<string, string> {
  const env: Record<string, string> = { TRENDPUBLISH_HOME: stateDir() };
  for (const key of [
    "TRENDPUBLISH_MIGRATIONS_DIR",
    "TRENDPUBLISH_DASHBOARD_DIR",
    "TRENDPUBLISH_BECOMEOPC_ISSUER",
  ]) {
    if (process.env[key]?.trim()) env[key] = process.env[key]!.trim();
  }
  return env;
}

function buildStartOptions(
  entry: { script: string; interpreter: string },
  env: Record<string, string>,
): Record<string, unknown> {
  return {
    name: CLI_PROCESS_NAME,
    script: entry.script,
    args: ["start"],
    interpreter: entry.interpreter,
    env,
    autorestart: true,
    max_restarts: 10,
  };
}

async function startOrReplaceProcess(
  client: Pm2Client,
  entry: { script: string; interpreter: string },
  env: Record<string, string>,
): Promise<void> {
  const existing = await client.describe(CLI_PROCESS_NAME);
  if (Array.isArray(existing) && existing.length > 0) {
    const execPath = existing[0]?.pm2_env?.pm_exec_path;
    const execInterpreter = existing[0]?.pm2_env?.exec_interpreter;
    const matchesScript = execPath === entry.script;
    const matchesInterpreter = !execInterpreter || execInterpreter === entry.interpreter;
    if (matchesScript && matchesInterpreter) {
      await client.restart(CLI_PROCESS_NAME);
      return;
    }
    // Replace stale process definition (e.g. upgrading or switching npm <-> bun).
    await client.delete(CLI_PROCESS_NAME);
  }
  await client.start(buildStartOptions(entry, env));
}

async function waitForDaemonReady(
  client: Pm2Client,
  config: CliConfig,
  deps: {
    isReachable: (config: CliConfig) => Promise<boolean>;
    delay: (ms: number) => Promise<void>;
    pollIntervalMs: number;
    readyTimeoutMs: number;
  },
): Promise<"ready" | "errored" | "timeout"> {
  const attempts = Math.max(1, Math.ceil(deps.readyTimeoutMs / deps.pollIntervalMs));
  for (let i = 0; i < attempts; i += 1) {
    const described = await client.describe(CLI_PROCESS_NAME);
    const status = readProcessStatus(described[0]);
    if (status === "errored" || status === "stopped") {
      return "errored";
    }
    if (status === "online" && (await deps.isReachable(config))) {
      return "ready";
    }
    if (i < attempts - 1) {
      await deps.delay(deps.pollIntervalMs);
    }
  }
  return "timeout";
}

/**
 * Rebuilds a stale PM2 God Daemon (e.g. after upgrading or switching npm <-> bun removed the
 * old `node_modules/pm2` path still referenced by the in-memory daemon).
 */
async function refreshStalePm2Daemon(
  client: Pm2Client,
  entry: { script: string; interpreter: string },
  env: Record<string, string>,
): Promise<void> {
  const running = await client.list().catch(() => []);
  const hasOtherApps = running.some((proc) => proc.name && proc.name !== CLI_PROCESS_NAME);
  if (hasOtherApps) {
    await client.delete(CLI_PROCESS_NAME).catch(() => undefined);
    await client.update();
    await client.start(buildStartOptions(entry, env));
    return;
  }
  await client.killDaemon();
  client.disconnect();
  await client.connect();
  await client.start(buildStartOptions(entry, env));
}

export async function daemonStart(deps: DaemonControlDeps = {}): Promise<void> {
  const config = initConfig();
  const client = deps.pm2 ?? defaultPm2Client;
  const entry = deps.entry ?? resolveDaemonEntry();
  const env = buildDaemonEnv();
  const isReachable = deps.isReachable ?? isServerReachable;
  const delay = deps.delay ?? defaultDelay;
  const pollIntervalMs = deps.pollIntervalMs ?? READY_POLL_INTERVAL_MS;
  const readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS;

  await withConnection(client, async () => {
    await startOrReplaceProcess(client, entry, env);
    let state = await waitForDaemonReady(client, config, {
      isReachable,
      delay,
      pollIntervalMs,
      readyTimeoutMs,
    });
    if (state === "ready") return;

    if (state === "errored") {
      await refreshStalePm2Daemon(client, entry, env);
      state = await waitForDaemonReady(client, config, {
        isReachable,
        delay,
        pollIntervalMs,
        readyTimeoutMs,
      });
      if (state === "ready") return;
    }

    throw new Error(
      `后台服务未能正常就绪（状态: ${state}），请运行 trendpublish daemon logs 查看详情。`,
    );
  });
}

export async function daemonStop(deps: DaemonControlDeps = {}): Promise<void> {
  const client = deps.pm2 ?? defaultPm2Client;
  await withConnection(client, () => client.stop(CLI_PROCESS_NAME));
}

export async function daemonRestart(deps: DaemonControlDeps = {}): Promise<void> {
  // Reuse daemonStart so restarts reconcile changed script/interpreter paths and stale PM2 daemons.
  await daemonStart(deps);
}

export async function daemonDelete(deps: DaemonControlDeps = {}): Promise<void> {
  const client = deps.pm2 ?? defaultPm2Client;
  await withConnection(client, () => client.delete(CLI_PROCESS_NAME));
}

export async function daemonStatus(deps: DaemonControlDeps = {}): Promise<DaemonStatus | null> {
  const client = deps.pm2 ?? defaultPm2Client;
  return withConnection(client, async () => {
    const described = await client.describe(CLI_PROCESS_NAME);
    if (!Array.isArray(described) || described.length === 0) return null;
    const proc = described[0];
    const env = proc.pm2_env ?? {};
    return {
      name: CLI_PROCESS_NAME,
      status: readProcessStatus(proc),
      pid: proc.pid,
      restarts: typeof env.restart_time === "number" ? env.restart_time : undefined,
      uptime: typeof env.pm_uptime === "number" ? env.pm_uptime : undefined,
    };
  });
}

function startupPlatform(): string {
  return process.platform === "darwin" ? "launchd" : "systemd";
}

/** Registers autostart: ensures the daemon exists, saves the process list, installs the init service. */
export async function serviceInstall(deps: DaemonControlDeps = {}): Promise<void> {
  const client = deps.pm2 ?? defaultPm2Client;
  await daemonStart(deps);
  await withConnection(client, async () => {
    await client.save();
    await client.startup(startupPlatform());
  });
}

export async function serviceUninstall(deps: DaemonControlDeps = {}): Promise<void> {
  const client = deps.pm2 ?? defaultPm2Client;
  await withConnection(client, () => client.unstartup(startupPlatform()));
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
