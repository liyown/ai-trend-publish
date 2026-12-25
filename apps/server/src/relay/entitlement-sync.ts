import type { ConnectorManager } from "#connectors";
import { Logger } from "#shared/logging";
import { readRelayCredential, writeRelayCredential, type RelayCredential } from "./credential.ts";
import {
  DEFAULT_ISSUER,
  fetchEntitlement,
  refreshTokens,
  resolveManagedRelayUrl,
} from "./oauth.ts";

const logger = new Logger("relay-entitlement");

/** Refresh the entitlement when less than this remains (entitlement lives ~7 days offline). */
const REFRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000;
const WEIXIN_RELAY_CONNECTOR = "weixin-relay";

function normalizeRelayUrl(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/\/+$/, "").toLowerCase() : "";
}

export function isManagedRelayConnection(connection: {
  connectorId: string;
  settings: Record<string, unknown>;
}): boolean {
  if (connection.connectorId !== WEIXIN_RELAY_CONNECTOR) return false;
  return (
    normalizeRelayUrl(connection.settings.relayUrl) === normalizeRelayUrl(resolveManagedRelayUrl())
  );
}

/** Returns a fresh credential, refreshing via the refresh-token grant when near expiry or forced. */
export async function refreshEntitlementCredential(
  issuer: string,
  credential: RelayCredential,
  fetchImpl: typeof fetch = fetch,
  nowMs: number = Date.now(),
  forceRefresh = false,
): Promise<RelayCredential> {
  const expiresMs = Date.parse(credential.expiresAt);
  if (!forceRefresh && Number.isFinite(expiresMs) && expiresMs - nowMs > REFRESH_THRESHOLD_MS) {
    return credential;
  }
  if (!credential.refreshToken) return credential;
  const tokens = await refreshTokens({ issuer, refreshToken: credential.refreshToken }, fetchImpl);
  const entitlement = await fetchEntitlement(
    { issuer, accessToken: tokens.access_token },
    fetchImpl,
  );
  return {
    token: entitlement.token,
    refreshToken: tokens.refresh_token ?? credential.refreshToken,
    expiresAt: entitlement.expires_at,
    product: entitlement.product,
    plan: entitlement.plan,
    status: entitlement.status,
    periodEnd: entitlement.period_end,
    trialEnd: entitlement.trial_end,
  };
}

/** Pushes the entitlement token into managed weixin-relay connections' relayToken credential. */
export async function syncRelayConnections(
  connections: ConnectorManager,
  token: string,
): Promise<number> {
  const all = await connections.list();
  let updated = 0;
  for (const connection of all.filter((item) => isManagedRelayConnection(item))) {
    await connections.save({
      id: connection.id,
      revision: connection.revision,
      connectorId: connection.connectorId,
      name: connection.name,
      enabled: connection.enabled,
      settings: connection.settings,
      credentials: { relayToken: token },
      overrides: connection.overrides,
      metadata: connection.metadata,
    });
    updated += 1;
  }
  return updated;
}

export interface EntitlementSyncResult {
  refreshed: boolean;
  synced: number;
}

/** Reads the stored relay credential, refreshes if needed, persists it, and syncs connections. */
export async function runEntitlementSync(options: {
  issuer: string;
  connections: ConnectorManager;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  forceRefresh?: boolean;
}): Promise<EntitlementSyncResult | null> {
  const credential = readRelayCredential();
  if (!credential) return null;
  const refreshed = await refreshEntitlementCredential(
    options.issuer,
    credential,
    options.fetchImpl,
    options.nowMs,
    options.forceRefresh,
  );
  const didRefresh =
    refreshed.token !== credential.token ||
    refreshed.plan !== credential.plan ||
    refreshed.status !== credential.status ||
    refreshed.expiresAt !== credential.expiresAt;
  if (didRefresh) writeRelayCredential(refreshed);
  const synced = await syncRelayConnections(options.connections, refreshed.token);
  return { refreshed: didRefresh, synced };
}

/** Runs a sync now and on an interval so credentials added after startup also auto-renew. Returns a stop function. */
export function startEntitlementSync(
  connections: ConnectorManager,
  intervalMs = 6 * 60 * 60 * 1000,
): () => void {
  const sync = (): void => {
    const configuredIssuer = process.env.TRENDPUBLISH_BECOMEOPC_ISSUER?.trim();
    const issuer = configuredIssuer || (readRelayCredential() ? DEFAULT_ISSUER : "");
    if (!issuer) return;
    void runEntitlementSync({ issuer, connections }).catch((error) => {
      logger.warn("entitlement 同步失败:", error instanceof Error ? error.message : String(error));
    });
  };
  sync();
  const timer = setInterval(sync, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
