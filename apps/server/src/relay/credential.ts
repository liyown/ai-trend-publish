import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

/** becomeopc relay credential obtained via OAuth loopback login (shared by CLI and server). */
export interface RelayCredential {
  token: string;
  refreshToken?: string;
  expiresAt: string;
  product: string;
}

function stateDir(): string {
  return process.env.TRENDPUBLISH_HOME?.trim() || path.join(homedir(), ".trendpublish");
}

export function relayCredentialPath(): string {
  return path.join(stateDir(), "relay.json");
}

export function readRelayCredential(): RelayCredential | null {
  const file = relayCredentialPath();
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<RelayCredential>;
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    return {
      token: parsed.token,
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt ?? "",
      product: parsed.product ?? "trendpublish",
    };
  } catch {
    return null;
  }
}

export function writeRelayCredential(credential: RelayCredential): void {
  mkdirSync(stateDir(), { recursive: true });
  writeFileSync(relayCredentialPath(), `${JSON.stringify(credential, null, 2)}\n`, {
    mode: 0o600,
  });
}
