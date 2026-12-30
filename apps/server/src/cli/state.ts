import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Fixed loopback port; must match the becomeopc trendpublish-cli OAuth redirect exactly. */
export const CLI_PORT = 53683;
export const CLI_PROCESS_NAME = "trendpublish";

export interface CliConfig {
  apiKey: string;
  port: number;
}

export function isValidPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535;
}

/** Per-user state directory; override with TRENDPUBLISH_HOME (tests / custom installs). */
export function stateDir(): string {
  const override = process.env.TRENDPUBLISH_HOME?.trim();
  // Always absolute: the daemon inherits this path and must not depend on a caller's cwd.
  return override ? path.resolve(override) : path.join(homedir(), ".trendpublish");
}

export function configPath(): string {
  return path.join(stateDir(), "config.json");
}

/** Default SQLite state database path inside the CLI state directory. */
export function sqlitePath(): string {
  return path.join(stateDir(), "trendpublish.sqlite3");
}

/** Default local object storage directory inside the CLI state directory. */
export function objectsPath(): string {
  return path.join(stateDir(), "objects");
}

/** Default directory for `trendpublish backup` output. */
export function backupsDir(): string {
  return path.join(stateDir(), "backups");
}

export function readConfig(): CliConfig | null {
  const file = configPath();
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<CliConfig>;
    if (typeof parsed.apiKey !== "string" || !parsed.apiKey.trim()) return null;
    // A hand-edited or truncated port must not break every command: fall back to the fixed port.
    return {
      apiKey: parsed.apiKey.trim(),
      port: isValidPort(parsed.port) ? parsed.port : CLI_PORT,
    };
  } catch {
    return null;
  }
}

/** Creates the state directory and a fresh config (generated API key, fixed port). Idempotent. */
export function initConfig(): CliConfig {
  const existing = readConfig();
  if (existing) return existing;
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  mkdirSync(objectsPath(), { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best-effort on platforms/filesystems that ignore POSIX modes.
  }
  const file = configPath();
  const config: CliConfig = { apiKey: crypto.randomUUID(), port: CLI_PORT };
  const payload = `${JSON.stringify(config, null, 2)}\n`;

  try {
    publishConfig(file, payload);
    return config;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }

  // Another invocation created the file first: adopt its config once its write is visible. The
  // generous window matters on filesystems without hard links, where the winner writes in place.
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const raced = readConfig();
    if (raced) return raced;
    sleepSync(50);
  }

  // Unreadable leftover (truncated write, hand edit): keep a copy instead of destroying the only one.
  const quarantined = quarantineCorruptConfig(file);
  if (quarantined) {
    process.stderr.write(
      `警告：${file} 内容无效，已备份为 ${quarantined}，并重新生成配置（旧 API key 将失效）。\n`,
    );
  }
  try {
    writeFileSync(file, payload, { flag: "wx", mode: 0o600 });
    return config;
  } catch (error) {
    // Someone published between the quarantine and this write: keep their key.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const raced = readConfig();
    if (raced) return raced;
    writeFileSync(file, payload, { mode: 0o600 });
  }
  try {
    chmodSync(file, 0o600);
  } catch {
    // Best-effort.
  }
  return config;
}

/**
 * Publishes a complete config file without ever exposing a partial one, failing with EEXIST when
 * another process got there first, so concurrent CLI invocations converge on a single key.
 */
function publishConfig(file: string, payload: string): void {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temp, payload, { mode: 0o600 });
    try {
      linkSync(temp, file);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      if (code === "EEXIST") throw error;
      if (!HARD_LINK_UNSUPPORTED.has(code)) throw error;
      // Filesystem without hard links: an exclusive create still prevents clobbering a winner.
      writeFileSync(file, payload, { flag: "wx", mode: 0o600 });
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

const HARD_LINK_UNSUPPORTED = new Set(["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"]);

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Moves an unparseable config aside so a regenerated key never destroys the only copy. */
function quarantineCorruptConfig(file: string): string | null {
  if (!existsSync(file)) return null;
  const backup = `${file}.corrupt-${process.pid}-${Date.now()}`;
  try {
    renameSync(file, backup);
    return backup;
  } catch {
    return null;
  }
}

/** Loads CLI config into process.env so the existing env-based app config picks it up. */
export function applyConfigToEnv(config: CliConfig): void {
  process.env.TRENDPUBLISH_API_KEY = config.apiKey;
  process.env.TRENDPUBLISH_PORT = String(config.port);
  process.env.TRENDPUBLISH_HOST ||= "127.0.0.1";
  process.env.TRENDPUBLISH_SQLITE_PATH = sqlitePath();
  // Object storage defaults to the state-dir local bucket, but an explicit env/.env choice
  // (e.g. TRENDPUBLISH_OBJECT_STORAGE=s3 with S3_* settings) must be able to win.
  process.env.TRENDPUBLISH_OBJECT_STORAGE ||= "local";
  process.env.TRENDPUBLISH_OBJECT_STORAGE_PATH ||= objectsPath();
}

/** Optional user-managed env file for foreground `trendpublish start` (proxy/OTel/S3/etc.). */
export function dotenvPath(): string {
  return path.join(stateDir(), ".env");
}

/** Per-user env snapshot written by `trendpublish service install` (mode 0600). */
export function serviceEnvPath(): string {
  return path.join(stateDir(), "service.env");
}

/**
 * Loads an env file into process.env without overriding variables already present in the
 * process environment. Returns false when the file does not exist or cannot be parsed.
 */
export function loadEnvFileIfExists(filePath: string): boolean {
  if (!existsSync(filePath)) return false;
  try {
    process.loadEnvFile(filePath);
    return true;
  } catch (error) {
    process.stderr.write(
      `警告：加载环境文件 ${filePath} 失败：${error instanceof Error ? error.message : String(error)}\n`,
    );
    return false;
  }
}

/**
 * Prepares the foreground server environment: loads `<stateDir>/.env` first so explicit
 * process env and CLI config values still take precedence, then applies CLI config overrides.
 */
export function prepareStartEnv(config: CliConfig): void {
  loadEnvFileIfExists(dotenvPath());
  applyConfigToEnv(config);
}

export function dashboardUrl(config: CliConfig): string {
  return `http://127.0.0.1:${config.port}/dashboard`;
}

export {
  readRelayCredential,
  relayCredentialPath,
  writeRelayCredential,
  type RelayCredential,
} from "../relay/credential.ts";
