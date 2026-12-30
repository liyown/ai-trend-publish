import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import pm2 from "pm2";
import { type CliConfig, CLI_PROCESS_NAME, initConfig, serviceEnvPath, stateDir } from "./state.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

const READY_POLL_INTERVAL_MS = 250;
const READY_TIMEOUT_MS = 8_000;
const HEALTH_REQUEST_TIMEOUT_MS = 1_500;
const RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_MS = 300;
/** Must exceed the server's own graceful-shutdown budget; pm2 SIGKILLs after `kill_timeout` (1.6s by default). */
const PM2_KILL_TIMEOUT_MS = 10_000;
export const DEFAULT_LOG_LINES = 50;
export const MAX_LOG_LINES = 5_000;
/** Upper bound per log line when deciding how many bytes to read from the tail of a log file. */
const LOG_LINE_BYTES = 1_024;
const MAX_LOG_TAIL_BYTES = 8 * 1024 * 1024;

function call<T>(method: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    (pm2 as unknown as Record<string, (...a: unknown[]) => void>)[method](
      ...args,
      (error: Error | null, result: T) => (error ? reject(error) : resolve(result)),
    );
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
  /** Milliseconds since the process last (re)started. */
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
    TRENDPUBLISH_HOME?: string;
    [key: string]: unknown;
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
};

export interface DaemonControlDeps {
  pm2?: Pm2Client;
  entry?: { script: string; interpreter: string };
  isReachable?: (config: CliConfig) => Promise<boolean>;
  isPortInUse?: (port: number) => Promise<boolean>;
  delay?: (ms: number) => Promise<void>;
  pollIntervalMs?: number;
  readyTimeoutMs?: number;
  /** Restart even when the registered process is already online and healthy (`daemon restart`). */
  force?: boolean;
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

/**
 * True when something accepts connections on the loopback port (regardless of what it is).
 * Probing by connecting works on every platform; trying to bind does not, because macOS lets a
 * specific address bind next to an existing wildcard listener.
 */
export function detectPortInUse(port: number, timeoutMs = 1_000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    const settle = (inUse: boolean): void => {
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}

async function withConnection<T>(client: Pm2Client, run: () => Promise<T>): Promise<T> {
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `无法连接 PM2 守护进程：${messageOf(error)}。可尝试运行 pm2 kill 后重试，或改用 trendpublish start 前台启动。`,
    );
  }
  try {
    return await run();
  } finally {
    try {
      client.disconnect();
    } catch {
      // Already disconnected (e.g. after a daemon restart); nothing to clean up.
    }
  }
}

function readProcessStatus(proc: Pm2ProcessDescription | undefined): string {
  if (!proc) return "stopped";
  return typeof proc.pm2_env?.status === "string"
    ? proc.pm2_env.status
    : (proc.status ?? "unknown");
}

/** Matches pm2's own "nothing is registered under this name" errors for stop / delete by name. */
function isMissingProcessError(error: unknown): boolean {
  return /process (?:name|or namespace) not found/i.test(messageOf(error));
}

/** `describe` returns `[]` for unknown names, but a dying daemon can also reject: treat both as "absent". */
async function describeProcess(client: Pm2Client): Promise<Pm2ProcessDescription[]> {
  try {
    const described = await client.describe(CLI_PROCESS_NAME);
    return Array.isArray(described) ? described : [];
  } catch {
    return [];
  }
}

/**
 * Variables the daemon must agree with the invoking CLI on. pm2 merges its own environment into the
 * child, so this is an explicit override rather than a whitelist.
 */
const DAEMON_ENV_KEYS = [
  "TRENDPUBLISH_MIGRATIONS_DIR",
  "TRENDPUBLISH_DASHBOARD_DIR",
  "TRENDPUBLISH_BECOMEOPC_ISSUER",
  "TRENDPUBLISH_BECOMEOPC_JWKS_URL",
  "TRENDPUBLISH_RELAY_AUDIENCE",
  "TRENDPUBLISH_MANAGED_RELAY_URL",
  "TRENDPUBLISH_HOST",
  "TRENDPUBLISH_PREVIEW_RECEIPT_SECRET",
  "TRENDPUBLISH_ENV",
  "PM2_HOME",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
  "NODE_EXTRA_CA_CERTS",
] as const;
const DAEMON_ENV_PREFIXES = ["OTEL_", "S3_", "AXIOM_", "BETTERSTACK_"] as const;

function isDaemonEnvKey(key: string): boolean {
  return (
    (DAEMON_ENV_KEYS as readonly string[]).includes(key) ||
    DAEMON_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))
  );
}

/** Reads the env snapshot written by `service install` without mutating process.env. */
export function readServiceEnvSnapshot(): Record<string, string> {
  const file = serviceEnvPath();
  if (!existsSync(file)) return {};
  try {
    const parsed = parseEnv(readFileSync(file, "utf8"));
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

export function buildDaemonEnv(
  options: { includeServiceEnv?: boolean } = {},
): Record<string, string> {
  const env: Record<string, string> = { TRENDPUBLISH_HOME: stateDir() };
  const snapshot = options.includeServiceEnv === false ? {} : readServiceEnvSnapshot();
  for (const [key, raw] of Object.entries(process.env)) {
    if (typeof raw !== "string" || !isDaemonEnvKey(key)) continue;
    if (raw.trim()) env[key] = raw.trim();
  }
  // Values persisted by `service install` fill in anything the invoking shell did not set.
  for (const [key, value] of Object.entries(snapshot)) {
    if (value.trim() && env[key] === undefined) env[key] = value.trim();
  }
  // The daemon's cwd is pinned below, so a source checkout can no longer find `dist/dashboard`
  // by walking up from it; resolve the bundle explicitly from this file's location instead.
  if (!env.TRENDPUBLISH_DASHBOARD_DIR) {
    const repoDashboard = resolveRepoDashboardDir();
    if (repoDashboard) env.TRENDPUBLISH_DASHBOARD_DIR = repoDashboard;
  }
  return env;
}

function resolveRepoDashboardDir(startDir = here): string | null {
  let dir = startDir;
  for (let depth = 0; depth < 6; depth += 1) {
    if (
      existsSync(path.join(dir, "pnpm-workspace.yaml")) &&
      existsSync(path.join(dir, "package.json"))
    ) {
      return path.join(dir, "dist", "dashboard");
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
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
    // Pin the working directory: pm2 would otherwise inherit the directory the user happened to
    // run the CLI from, which can disappear later and take the daemon down with it.
    cwd: stateDir(),
    autorestart: true,
    max_restarts: 10,
    // Give SIGTERM enough time for the server's graceful shutdown instead of pm2's 1.6s SIGKILL.
    kill_timeout: PM2_KILL_TIMEOUT_MS,
  };
}

/**
 * True when a registered process already runs exactly what this invocation would start. A process
 * from another state directory is stale too: `restart` would keep its old environment.
 */
function matchesEntry(
  proc: Pm2ProcessDescription,
  entry: { script: string; interpreter: string },
  env: Record<string, string>,
): boolean {
  const execPath = proc.pm2_env?.pm_exec_path;
  const execInterpreter = proc.pm2_env?.exec_interpreter;
  const registeredHome = proc.pm2_env?.TRENDPUBLISH_HOME;
  if (
    execPath !== entry.script ||
    (execInterpreter && execInterpreter !== entry.interpreter) ||
    (registeredHome && registeredHome !== env.TRENDPUBLISH_HOME)
  ) {
    return false;
  }
  // pm2 restarts keep the environment captured at start time; replace the process whenever
  // any forwarded variable differs so `daemon restart` picks up proxy/OTel/S3 changes.
  const registeredEnv = proc.pm2_env ?? {};
  return Object.entries(env).every(([key, value]) => registeredEnv[key] === value);
}

async function startOrReplaceProcess(
  client: Pm2Client,
  entry: { script: string; interpreter: string },
  env: Record<string, string>,
  existing: Pm2ProcessDescription[],
): Promise<void> {
  if (existing.length > 0) {
    if (matchesEntry(existing[0], entry, env)) {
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
  let stoppedPolls = 0;
  for (let i = 0; i < attempts; i += 1) {
    const described = await describeProcess(client);
    const status = readProcessStatus(described[0]);
    if (status === "errored") {
      return "errored";
    }
    if (status === "stopped") {
      // pm2 can still report "stopped" for a moment right after a restart; one poll is not proof
      // of failure, and escalating to a daemon restart on it would be destructive.
      stoppedPolls += 1;
      if (stoppedPolls >= 2) return "errored";
    } else if (status === "online" && (await deps.isReachable(config))) {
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
  delay: (ms: number) => Promise<void>,
): Promise<void> {
  // `killDaemon` deletes every app the daemon manages, so it is only safe when the list was read
  // successfully and holds nothing but our own process. Otherwise refresh in place.
  const running = await client.list().catch(() => null);
  const onlyOwnProcess =
    running !== null && !running.some((proc) => proc.name && proc.name !== CLI_PROCESS_NAME);
  if (onlyOwnProcess) {
    await client.killDaemon().catch(() => undefined);
    client.disconnect();
    await reconnect(client, delay);
  } else {
    await client.delete(CLI_PROCESS_NAME).catch(() => undefined);
    await client.update().catch(() => undefined);
  }
  await client.start(buildStartOptions(entry, env));
}

async function reconnect(client: Pm2Client, delay: (ms: number) => Promise<void>): Promise<void> {
  let lastError: unknown;
  for (let attempt = 0; attempt < RECONNECT_ATTEMPTS; attempt += 1) {
    try {
      await client.connect();
      return;
    } catch (error) {
      lastError = error;
      await delay(RECONNECT_DELAY_MS);
    }
  }
  throw new Error(`无法重新连接 PM2 守护进程：${messageOf(lastError)}`);
}

function describeStartupFailure(state: string, port: number, readyTimeoutMs: number): string {
  const reason =
    state === "errored"
      ? "PM2 进程启动失败"
      : `PM2 进程已上线，但端口 ${port} 的健康检查在 ${Math.round(readyTimeoutMs / 1000)} 秒内未通过`;
  return `后台服务未能正常就绪（${reason}）。请运行 trendpublish daemon logs 查看详情。`;
}

export type DaemonStartResult = "started" | "already-running";

export async function daemonStart(deps: DaemonControlDeps = {}): Promise<DaemonStartResult> {
  const config = initConfig();
  const client = deps.pm2 ?? defaultPm2Client;
  const entry = deps.entry ?? resolveDaemonEntry();
  const env = buildDaemonEnv();
  const isReachable = deps.isReachable ?? isServerReachable;
  const isPortInUse = deps.isPortInUse ?? detectPortInUse;
  const delay = deps.delay ?? defaultDelay;
  const pollIntervalMs = deps.pollIntervalMs ?? READY_POLL_INTERVAL_MS;
  const readyTimeoutMs = deps.readyTimeoutMs ?? READY_TIMEOUT_MS;
  const waitDeps = { isReachable, delay, pollIntervalMs, readyTimeoutMs };

  return withConnection(client, async () => {
    const registered = await describeProcess(client);

    // Already healthy and running from this very entry: starting again would only cause downtime.
    if (
      !deps.force &&
      registered.length > 0 &&
      matchesEntry(registered[0], entry, env) &&
      readProcessStatus(registered[0]) === "online" &&
      (await isReachable(config))
    ) {
      return "already-running";
    }

    // Fail fast instead of crash-looping pm2 when the port is already taken by something pm2 does
    // not run (a foreground `trendpublish start`, or an unrelated process). Without this the child
    // dies on EADDRINUSE while the other server keeps answering the health check.
    const registeredStatus = readProcessStatus(registered[0]);
    const oursIsRunning = registeredStatus === "online" || registeredStatus === "launching";
    if (!oursIsRunning && (await isPortInUse(config.port))) {
      const reachable = await isReachable(config);
      throw new Error(
        reachable
          ? `端口 ${config.port} 已有健康的 TrendPublish 服务在运行（可能是前台运行的 trendpublish start），` +
              "无需再启动后台服务；请先停止它。"
          : `端口 ${config.port} 已被其他进程占用，且无法使用当前 API key 访问。` +
              `请先释放该端口（trendpublish doctor 可查看详情），再重新启动后台服务。`,
      );
    }

    await startOrReplaceProcess(client, entry, env, registered);
    let state = await waitForDaemonReady(client, config, waitDeps);
    if (state === "ready") return "started";

    if (state === "errored") {
      await refreshStalePm2Daemon(client, entry, env, delay);
      state = await waitForDaemonReady(client, config, waitDeps);
      if (state === "ready") return "started";
    }

    throw new Error(describeStartupFailure(state, config.port, readyTimeoutMs));
  });
}

/** Stops the daemon. Resolves `false` (instead of throwing) when nothing is running. */
export async function daemonStop(deps: DaemonControlDeps = {}): Promise<boolean> {
  const client = deps.pm2 ?? defaultPm2Client;
  return withConnection(client, async () => {
    // pm2 treats "stop an already stopped process" as a success, so the state has to be read first.
    // A failed `describe` is not proof that nothing runs: fall through and let pm2 decide.
    const described = await client.describe(CLI_PROCESS_NAME).catch(() => null);
    if (described && (described.length === 0 || readProcessStatus(described[0]) === "stopped")) {
      return false;
    }
    try {
      await client.stop(CLI_PROCESS_NAME);
      return true;
    } catch (error) {
      if (isMissingProcessError(error)) return false;
      throw error;
    }
  });
}

export async function daemonRestart(deps: DaemonControlDeps = {}): Promise<DaemonStartResult> {
  // Reuse daemonStart so restarts reconcile changed script/interpreter paths and stale PM2 daemons.
  return daemonStart({ ...deps, force: true });
}

/** Removes the daemon from pm2. Resolves `false` when nothing is registered. */
export async function daemonDelete(deps: DaemonControlDeps = {}): Promise<boolean> {
  const client = deps.pm2 ?? defaultPm2Client;
  return withConnection(client, async () => {
    try {
      await client.delete(CLI_PROCESS_NAME);
      return true;
    } catch (error) {
      if (isMissingProcessError(error)) return false;
      throw error;
    }
  });
}

export async function daemonStatus(deps: DaemonControlDeps = {}): Promise<DaemonStatus | null> {
  const client = deps.pm2 ?? defaultPm2Client;
  return withConnection(client, async () => {
    const described = await describeProcess(client);
    if (described.length === 0) return null;
    const proc = described[0];
    const env = proc.pm2_env ?? {};
    const status = readProcessStatus(proc);
    // pm2 reports `pm_uptime` as the start timestamp in ms and keeps it after the process stops.
    const startedAt = typeof env.pm_uptime === "number" ? env.pm_uptime : Number.NaN;
    const uptime =
      status === "online" && Number.isFinite(startedAt)
        ? Math.max(0, Date.now() - startedAt)
        : undefined;
    return {
      name: CLI_PROCESS_NAME,
      status,
      pid: proc.pid,
      restarts: typeof env.restart_time === "number" ? env.restart_time : undefined,
      uptime,
    };
  });
}

/** Clamps a user-supplied line count to a sane range; anything unparseable falls back to the default. */
export function normalizeLogLines(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_LOG_LINES;
  return Math.min(MAX_LOG_LINES, Math.max(1, Math.floor(parsed)));
}

/**
 * Reads at most the last `lines` complete lines of a file without loading the whole (possibly
 * huge) log. The window grows when it holds fewer lines than requested (e.g. very long lines).
 */
function readLogTail(file: string, lines: number): string {
  if (!existsSync(file)) return "";
  let fd: number | undefined;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    let maxBytes = Math.min(lines * LOG_LINE_BYTES, MAX_LOG_TAIL_BYTES);
    for (;;) {
      // One extra byte before the window tells whether it starts in the middle of a line.
      const from = Math.max(0, size - maxBytes - 1);
      const buffer = Buffer.alloc(size - from);
      const read = readSync(fd, buffer, 0, buffer.length, from);
      const bytes = buffer.subarray(0, read);
      const startsMidLine = from > 0 && bytes[0] !== 0x0a;
      const parts = bytes
        .subarray(from > 0 ? 1 : 0)
        .toString("utf8")
        .split("\n");
      // Drop the partial first line (it may also end in a split UTF-8 sequence) and the empty
      // element a trailing newline produces.
      if (startsMidLine) parts.shift();
      if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
      if (from === 0 || parts.length >= lines || maxBytes >= MAX_LOG_TAIL_BYTES) {
        return parts.slice(-lines).join("\n").trimEnd();
      }
      maxBytes = Math.min(maxBytes * 4, MAX_LOG_TAIL_BYTES);
    }
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export async function daemonLogs(lines = DEFAULT_LOG_LINES): Promise<string> {
  // pm2 stores per-process log files under $PM2_HOME/logs (default ~/.pm2/logs); read the tail directly.
  const root = process.env.PM2_HOME?.trim() || path.join(homedir(), ".pm2");
  const logPath = path.join(root, "logs", `${CLI_PROCESS_NAME}-out.log`);
  const errPath = path.join(root, "logs", `${CLI_PROCESS_NAME}-error.log`);
  const sections = [readLogTail(logPath, lines), readLogTail(errPath, lines)].filter(
    (section) => section.length > 0,
  );
  if (sections.length > 0) return sections.join("\n");
  return existsSync(logPath) || existsSync(errPath)
    ? "日志为空（没有可显示的内容）。"
    : "暂无日志（PM2 日志文件尚未生成）。";
}
