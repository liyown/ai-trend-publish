import type { ConnectorManager } from "#connectors";
import { Logger } from "#shared/logging";
import {
  clearRelayCredential,
  readRelayCredential,
  writeRelayCredential,
  type RelayCredential,
} from "./credential.ts";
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
/**
 * Placeholder written only when a connector schema still requires a non-empty relayToken and
 * therefore rejects a true clear. It is never a valid relay credential.
 */
const DISCONNECTED_RELAY_TOKEN = "trendpublish-disconnected";

let syncGeneration = 0;
let syncTail: Promise<unknown> = Promise.resolve();

function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = syncTail.catch(() => undefined).then(fn);
  syncTail = next.catch(() => undefined);
  return next;
}

/** Invalidates any in-flight entitlement sync so it cannot resurrect a cleared credential. */
export function invalidateEntitlementSync(): void {
  syncGeneration += 1;
}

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
  isCurrent: () => boolean = () => true,
): Promise<number> {
  const all = await connections.list();
  let updated = 0;
  for (const connection of all.filter((item) => isManagedRelayConnection(item))) {
    if (!isCurrent()) break;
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

/** Removes relayToken from all managed weixin-relay connections (used on disconnect). */
export async function clearManagedRelayConnections(connections: ConnectorManager): Promise<number> {
  const all = await connections.list();
  let updated = 0;
  for (const connection of all.filter((item) => isManagedRelayConnection(item))) {
    const base = {
      id: connection.id,
      revision: connection.revision,
      connectorId: connection.connectorId,
      name: connection.name,
      enabled: connection.enabled,
      settings: connection.settings,
      overrides: connection.overrides,
      metadata: connection.metadata,
    };
    try {
      await connections.save({ ...base, clearCredentials: ["relayToken"] });
    } catch {
      // Fallback for connectors whose credentials schema still declares relayToken required:
      // overwrite the real token with an invalid placeholder so it can no longer authenticate.
      await connections.save({ ...base, credentials: { relayToken: DISCONNECTED_RELAY_TOKEN } });
    }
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
  return await withSyncLock(async () => {
    const generation = syncGeneration;
    const credential = readRelayCredential();
    if (!credential) return null;
    const refreshed = await refreshEntitlementCredential(
      options.issuer,
      credential,
      options.fetchImpl,
      options.nowMs,
      options.forceRefresh,
    );
    // A disconnect (or another invalidation) happened while the refresh request was in flight:
    // abort without persisting the token or writing it back into connections.
    if (generation !== syncGeneration || !readRelayCredential()) return null;
    const didRefresh =
      refreshed.token !== credential.token ||
      refreshed.plan !== credential.plan ||
      refreshed.status !== credential.status ||
      refreshed.expiresAt !== credential.expiresAt;
    if (didRefresh) writeRelayCredential(refreshed);
    if (generation !== syncGeneration) return null;
    const synced = await syncRelayConnections(
      options.connections,
      refreshed.token,
      () => generation === syncGeneration,
    );
    return { refreshed: didRefresh, synced };
  });
}

export interface DisconnectRelayResult {
  cleared: boolean;
  clearedConnections: number;
}

/**
 * Disconnects the BecomeOPC relay credential: invalidates in-flight syncs, waits for any active
 * sync to settle, clears relayToken from managed relay connections, then deletes relay.json.
 */
export async function disconnectRelayCredential(
  connections: ConnectorManager | null,
): Promise<DisconnectRelayResult> {
  invalidateEntitlementSync();
  return await withSyncLock(async () => {
    // Bump again after acquiring the lock so any sync queued before us skips its writes.
    invalidateEntitlementSync();
    const cleared = clearRelayCredential();
    const clearedConnections = connections ? await clearManagedRelayConnections(connections) : 0;
    return { cleared, clearedConnections };
  });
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
