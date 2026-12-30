import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { decodeJwt } from "jose";

/** becomeopc relay credential obtained via OAuth loopback login (shared by CLI and server). */
export interface RelayCredential {
  token: string;
  refreshToken?: string;
  expiresAt: string;
  product: string;
  plan?: string;
  status?: string;
  periodEnd?: string | null;
  trialEnd?: string | null;
}

export interface RelayCredentialSummary {
  product: string;
  plan: string | null;
  status: string | null;
  expiresAt: string | null;
  periodEnd: string | null;
  trialEnd: string | null;
  expired: boolean;
  entitled: boolean;
  hasRefreshToken: boolean;
}

/** Shared live subscription statuses (must stay aligned with the relay verifier and UI). */
export const LIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing", "canceling", "past_due"]);

function stateDir(): string {
  const override = process.env.TRENDPUBLISH_HOME?.trim();
  // Absolute, like the CLI's own state directory, so the CLI and the server never disagree.
  return override ? path.resolve(override) : path.join(homedir(), ".trendpublish");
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
      refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : undefined,
      expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : "",
      product: parsed.product ?? "trendpublish",
      plan: typeof parsed.plan === "string" ? parsed.plan : undefined,
      status: typeof parsed.status === "string" ? parsed.status : undefined,
      periodEnd:
        typeof parsed.periodEnd === "string" || parsed.periodEnd === null
          ? parsed.periodEnd
          : undefined,
      trialEnd:
        typeof parsed.trialEnd === "string" || parsed.trialEnd === null
          ? parsed.trialEnd
          : undefined,
    };
  } catch {
    return null;
  }
}

export function writeRelayCredential(credential: RelayCredential): void {
  const dir = stateDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Write-then-rename so a crash mid-write can never leave a truncated credential behind.
  const file = relayCredentialPath();
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, `${JSON.stringify(credential, null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, file);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

export function clearRelayCredential(): boolean {
  const file = relayCredentialPath();
  if (!existsSync(file)) return false;
  rmSync(file, { force: true });
  return true;
}

/** Extracts safe, non-secret display metadata from a stored relay credential (falling back to JWT claims). */
export function inspectRelayCredential(
  credential: RelayCredential,
  nowMs: number = Date.now(),
): RelayCredentialSummary {
  let claims: Record<string, unknown> = {};
  try {
    claims = decodeJwt(credential.token) as Record<string, unknown>;
  } catch {
    claims = {};
  }
  const claimStr = (key: string): string | null =>
    typeof claims[key] === "string" && (claims[key] as string).trim()
      ? (claims[key] as string).trim()
      : null;

  const product = credential.product || claimStr("product") || "trendpublish";
  const plan = credential.plan ?? claimStr("plan");
  const status = credential.status ?? claimStr("status");
  const periodEnd = credential.periodEnd ?? claimStr("period_end");
  const trialEnd = credential.trialEnd ?? claimStr("trial_end");
  const expFromClaim =
    typeof claims.exp === "number" && Number.isFinite(claims.exp)
      ? new Date(claims.exp * 1000).toISOString()
      : null;
  const expiresAt = credential.expiresAt?.trim() || expFromClaim;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
  const expired = Number.isFinite(expiresMs) ? expiresMs <= nowMs : false;
  const statusAllows = status ? LIVE_SUBSCRIPTION_STATUSES.has(status) : true;

  return {
    product,
    plan,
    status,
    expiresAt,
    periodEnd,
    trialEnd,
    expired,
    entitled: !expired && statusAllows,
    hasRefreshToken: Boolean(credential.refreshToken),
  };
}
