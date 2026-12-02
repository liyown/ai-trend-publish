import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** Fixed loopback port; must match the becomeopc trendpublish-cli OAuth redirect exactly. */
export const CLI_PORT = 53683;
export const CLI_PROCESS_NAME = "trendpublish";

export interface CliConfig {
  apiKey: string;
  port: number;
}

/** Per-user state directory; override with TRENDPUBLISH_HOME (tests / custom installs). */
export function stateDir(): string {
  return process.env.TRENDPUBLISH_HOME?.trim() || path.join(homedir(), ".trendpublish");
}

export function configPath(): string {
  return path.join(stateDir(), "config.json");
}

export function readConfig(): CliConfig | null {
  const file = configPath();
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<CliConfig>;
    if (typeof parsed.apiKey !== "string" || !parsed.apiKey) return null;
    return { apiKey: parsed.apiKey, port: parsed.port ?? CLI_PORT };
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
  mkdirSync(path.join(dir, "objects"), { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    // Best-effort on platforms/filesystems that ignore POSIX modes.
  }
  const config: CliConfig = { apiKey: crypto.randomUUID(), port: CLI_PORT };
  writeFileSync(configPath(), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  return config;
}

/** Loads CLI config into process.env so the existing env-based app config picks it up. */
export function applyConfigToEnv(config: CliConfig): void {
  const dir = stateDir();
  process.env.TRENDPUBLISH_API_KEY = config.apiKey;
  process.env.TRENDPUBLISH_PORT = String(config.port);
  process.env.TRENDPUBLISH_SQLITE_PATH = path.join(dir, "trendpublish.sqlite3");
  process.env.TRENDPUBLISH_OBJECT_STORAGE = "local";
  process.env.TRENDPUBLISH_OBJECT_STORAGE_PATH = path.join(dir, "objects");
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
