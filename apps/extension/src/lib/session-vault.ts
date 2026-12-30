import type {
  ExtensionAccountSlot,
  ExtensionPlatformId,
  ExtensionPlatformSession,
  ExtensionTargetAccount,
} from "@trendpublish/contracts";
import { PlatformDriverError, type PlatformDriver } from "../drivers/types.ts";
import { t } from "../i18n/index.ts";

export interface EncryptedPayload {
  v: 1;
  iv: string;
  ct: string;
}

export type SerializedCookieSameSite = "no_restriction" | "lax" | "strict" | "unspecified";

export interface SerializedCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: SerializedCookieSameSite;
  expirationDate?: number;
  hostOnly: boolean;
  storeId?: string;
}

export interface StoredVaultSlot extends ExtensionAccountSlot {
  encryptedCookies: EncryptedPayload;
  cookieCount: number;
}

export interface CookieStoreAdapter {
  getAll(details: { domain: string }): Promise<SerializedCookie[]>;
  set(cookie: SerializedCookie): Promise<void>;
  remove(cookie: SerializedCookie): Promise<void>;
}

export interface VaultStorageAdapter {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove?(key: string): Promise<void>;
}

export type VaultCipherKey = string | CryptoKey;

const VAULT_MASTER_KEY_STORAGE = "tp_vault_master_key_v1";
const VAULT_SLOTS_STORAGE = "tp_vault_slots_v1";
const VAULT_KEY_DB_NAME = "trendpublish-vault-keys";
const VAULT_KEY_STORE_NAME = "keys";
const VAULT_KEY_RECORD_ID = "master";

const platformMutexTail = new Map<string, Promise<unknown>>();
let vaultStorageTail: Promise<unknown> = Promise.resolve();

function withVaultStorageLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = vaultStorageTail.catch(() => undefined).then(fn);
  vaultStorageTail = next.catch(() => undefined);
  return next;
}

export function withPlatformLock<T>(
  platform: ExtensionPlatformId,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = platformMutexTail.get(platform) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(fn);
  const cleanup = next
    .catch(() => undefined)
    .finally(() => {
      if (platformMutexTail.get(platform) === cleanup) {
        platformMutexTail.delete(platform);
      }
    });
  platformMutexTail.set(platform, cleanup);
  return next;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(encoded: string): Uint8Array<ArrayBuffer> {
  const binary = atob(encoded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateMasterKeyBase64(): string {
  const raw = new Uint8Array(32);
  globalThis.crypto.getRandomValues(raw);
  return bytesToBase64(raw);
}

async function importAesKey(keyBase64: string): Promise<CryptoKey> {
  return await globalThis.crypto.subtle.importKey(
    "raw",
    base64ToBytes(keyBase64),
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

async function toCryptoKey(key: VaultCipherKey): Promise<CryptoKey> {
  return typeof key === "string" ? await importAesKey(key) : key;
}

export async function encryptJson<T>(
  value: T,
  keyInput: VaultCipherKey,
): Promise<EncryptedPayload> {
  const key = await toCryptoKey(keyInput);
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const encrypted = await globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  return {
    v: 1,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptJson<T>(
  payload: EncryptedPayload,
  keyInput: VaultCipherKey,
): Promise<T> {
  const key = await toCryptoKey(keyInput);
  const iv = base64ToBytes(payload.iv);
  const cipher = base64ToBytes(payload.ct);
  const plain = await globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipher);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

const chromeVaultStorage: VaultStorageAdapter = {
  async get(key) {
    const result = await chrome.storage.local.get(key);
    return result[key];
  },
  async set(key, value) {
    await chrome.storage.local.set({ [key]: value });
  },
  async remove(key) {
    await chrome.storage.local.remove?.(key);
  },
};

const COOKIE_HOST_PERMISSION_ALIAS: Readonly<Record<string, string>> = {
  "weixin.qq.com": "mp.weixin.qq.com",
  "qq.com": "mp.weixin.qq.com",
};

/**
 * Builds an HTTPS URL matching the extension's `https://` host_permissions for
 * `chrome.cookies.set` / `remove`. Chrome honors `details.secure = false` independently
 * of the URL scheme, whereas passing `http://` fails `HasHostPermission` when only
 * `https://` host permissions are declared.
 */
export function buildCookieUrl(
  cookie: Pick<SerializedCookie, "domain" | "path" | "secure"> & { hostOnly?: boolean },
): string {
  const rawHost = cookie.domain.replace(/^\./, "").toLowerCase();
  const host = cookie.hostOnly ? rawHost : (COOKIE_HOST_PERMISSION_ALIAS[rawHost] ?? rawHost);
  const path = cookie.path.startsWith("/") ? cookie.path : `/${cookie.path}`;
  return `https://${host}${path}`;
}

export const chromeCookieAdapter: CookieStoreAdapter = {
  async getAll({ domain }) {
    if (!chrome.cookies?.getAll) return [];
    const cookies = await chrome.cookies.getAll({ domain });
    return cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      secure: cookie.secure,
      httpOnly: cookie.httpOnly,
      sameSite: cookie.sameSite,
      ...(cookie.expirationDate !== undefined ? { expirationDate: cookie.expirationDate } : {}),
      hostOnly: cookie.hostOnly,
      storeId: cookie.storeId,
    }));
  },

  async set(cookie) {
    if (!chrome.cookies?.set) return;
    const nowSec = Math.floor(Date.now() / 1000);
    if (cookie.expirationDate !== undefined && cookie.expirationDate <= nowSec) {
      return;
    }
    const isHostPrefix = cookie.name.startsWith("__Host-");
    const isSecurePrefix = isHostPrefix || cookie.name.startsWith("__Secure-");
    const secure = isSecurePrefix ? true : cookie.secure;
    const sameSite = cookie.sameSite === "no_restriction" && !secure ? "lax" : cookie.sameSite;
    const details: chrome.cookies.SetDetails = {
      url: buildCookieUrl({ ...cookie, secure }),
      name: cookie.name,
      value: cookie.value,
      path: isHostPrefix ? "/" : cookie.path,
      secure,
      httpOnly: cookie.httpOnly,
      sameSite: sameSite as chrome.cookies.SameSiteStatus,
      ...(cookie.expirationDate !== undefined ? { expirationDate: cookie.expirationDate } : {}),
      ...(cookie.storeId ? { storeId: cookie.storeId } : {}),
    };
    if (!cookie.hostOnly && !isHostPrefix) {
      details.domain = cookie.domain;
    }
    try {
      await chrome.cookies.set(details);
    } catch {
      // Some browser-reserved or partitioned cookies cannot be re-set; continue restoring the rest.
    }
  },

  async remove(cookie) {
    if (!chrome.cookies?.remove) return;
    try {
      await chrome.cookies.remove({
        url: buildCookieUrl(cookie),
        name: cookie.name,
        ...(cookie.storeId ? { storeId: cookie.storeId } : {}),
      });
    } catch {
      // Ignore already-expired or unremovable cookies.
    }
  },
};

async function ensureVaultMasterKeyUnlocked(
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<string> {
  const existing = await storage.get(VAULT_MASTER_KEY_STORAGE);
  if (typeof existing === "string" && existing.length > 0) {
    return existing;
  }
  const generated = generateMasterKeyBase64();
  await storage.set(VAULT_MASTER_KEY_STORAGE, generated);
  return generated;
}

export async function ensureVaultMasterKey(
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<string> {
  return withVaultStorageLock(() => ensureVaultMasterKeyUnlocked(storage));
}

function openVaultKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(VAULT_KEY_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(VAULT_KEY_STORE_NAME)) {
        db.createObjectStore(VAULT_KEY_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开保险库密钥库"));
    request.onblocked = () => reject(new Error("保险库密钥库被占用"));
  });
}

async function readIndexedDbVaultKey(): Promise<CryptoKey | null> {
  const db = await openVaultKeyDatabase();
  try {
    return await new Promise<CryptoKey | null>((resolve, reject) => {
      const tx = db.transaction(VAULT_KEY_STORE_NAME, "readonly");
      const request = tx.objectStore(VAULT_KEY_STORE_NAME).get(VAULT_KEY_RECORD_ID);
      request.onsuccess = () => {
        const value = request.result as unknown;
        resolve(typeof CryptoKey !== "undefined" && value instanceof CryptoKey ? value : null);
      };
      request.onerror = () => reject(request.error ?? new Error("读取保险库密钥失败"));
    });
  } finally {
    db.close();
  }
}

async function writeIndexedDbVaultKey(key: CryptoKey): Promise<void> {
  const db = await openVaultKeyDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(VAULT_KEY_STORE_NAME, "readwrite");
      tx.objectStore(VAULT_KEY_STORE_NAME).put(key, VAULT_KEY_RECORD_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("写入保险库密钥失败"));
      tx.onabort = () => reject(tx.error ?? new Error("写入保险库密钥被中止"));
    });
  } finally {
    db.close();
  }
}

async function generateNonextractableVaultKey(): Promise<CryptoKey> {
  const raw = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(raw);
  return await globalThis.crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Real extension storage keeps the AES-GCM key as a non-extractable CryptoKey in IndexedDB so no
 * raw key material sits next to the ciphertext in chrome.storage.local. Legacy base64 keys are
 * imported once and removed; if IndexedDB is unavailable we fall back to the legacy base64 path.
 */
let memoryFallbackVaultKey: CryptoKey | null = null;

async function resolveChromeVaultCipherKeyUnlocked(): Promise<VaultCipherKey> {
  try {
    const existing = await readIndexedDbVaultKey();
    if (existing) return existing;
    const legacy = await chromeVaultStorage.get(VAULT_MASTER_KEY_STORAGE);
    if (typeof legacy === "string" && legacy.length > 0) {
      const migrated = await importAesKey(legacy);
      // Persist the non-extractable key before deleting the legacy copy so a failed IDB write
      // never loses the only key that can decrypt existing slots.
      await writeIndexedDbVaultKey(migrated);
      try {
        await chromeVaultStorage.remove?.(VAULT_MASTER_KEY_STORAGE);
      } catch {
        // Best-effort cleanup of the legacy key; the IDB key now takes precedence.
      }
      return migrated;
    }
    const key = await generateNonextractableVaultKey();
    await writeIndexedDbVaultKey(key);
    return key;
  } catch {
    // IndexedDB unavailable: keep the CryptoKey in memory for this service worker lifetime so
    // no raw key material is ever written next to the ciphertext in chrome.storage.local.
    if (memoryFallbackVaultKey) return memoryFallbackVaultKey;
    const legacy = await chromeVaultStorage.get(VAULT_MASTER_KEY_STORAGE);
    if (typeof legacy === "string" && legacy.length > 0) {
      memoryFallbackVaultKey = await importAesKey(legacy);
      return memoryFallbackVaultKey;
    }
    memoryFallbackVaultKey = await generateNonextractableVaultKey();
    return memoryFallbackVaultKey;
  }
}

async function resolveVaultCipherKeyUnlocked(
  storage: VaultStorageAdapter,
): Promise<VaultCipherKey> {
  if (storage === chromeVaultStorage) {
    return await resolveChromeVaultCipherKeyUnlocked();
  }
  return await ensureVaultMasterKeyUnlocked(storage);
}

async function resolveVaultCipherKey(storage: VaultStorageAdapter): Promise<VaultCipherKey> {
  return withVaultStorageLock(() => resolveVaultCipherKeyUnlocked(storage));
}

export function toPublicAccountSlot(slot: StoredVaultSlot): ExtensionAccountSlot {
  return {
    slotId: slot.slotId,
    platform: slot.platform,
    ...(slot.label ? { label: slot.label } : {}),
    platformUserId: slot.platformUserId,
    username: slot.username,
    ...(slot.avatarUrl ? { avatarUrl: slot.avatarUrl } : {}),
    ...(slot.profileUrl ? { profileUrl: slot.profileUrl } : {}),
    status: slot.status,
    lastVerifiedAt: slot.lastVerifiedAt,
    createdAt: slot.createdAt,
  };
}

export async function listVaultSlots(
  platform?: ExtensionPlatformId,
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<StoredVaultSlot[]> {
  const raw = await storage.get(VAULT_SLOTS_STORAGE);
  const all = Array.isArray(raw) ? (raw as StoredVaultSlot[]) : [];
  return platform ? all.filter((slot) => slot.platform === platform) : all;
}

export async function listPublicAccountSlots(
  platform?: ExtensionPlatformId,
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<ExtensionAccountSlot[]> {
  const slots = await listVaultSlots(platform, storage);
  return slots.map(toPublicAccountSlot);
}

export async function getVaultSlot(
  slotId: string,
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<StoredVaultSlot | undefined> {
  const all = await listVaultSlots(undefined, storage);
  return all.find((slot) => slot.slotId === slotId);
}

export async function saveVaultSlotCookies(input: {
  slotId?: string;
  platform: ExtensionPlatformId;
  session: ExtensionPlatformSession;
  label?: string;
  cookies: SerializedCookie[];
  storage?: VaultStorageAdapter;
}): Promise<StoredVaultSlot> {
  const storage = input.storage ?? chromeVaultStorage;
  return withVaultStorageLock(async () => {
    const masterKey = await resolveVaultCipherKeyUnlocked(storage);
    const encryptedCookies = await encryptJson(input.cookies, masterKey);
    const now = new Date().toISOString();
    const all = await listVaultSlots(undefined, storage);

    const existingIndex = all.findIndex((item) => {
      if (input.slotId && item.slotId === input.slotId) return true;
      if (
        !input.slotId &&
        item.platform === input.platform &&
        input.session.platformUserId &&
        item.platformUserId === input.session.platformUserId
      ) {
        return true;
      }
      return false;
    });

    const existing = existingIndex >= 0 ? all[existingIndex] : undefined;
    const username = input.session.username || existing?.username || t("lib.vaultLoggedInFallback");
    const slotId =
      existing?.slotId ??
      input.slotId ??
      `slot_${input.platform}_${Math.random().toString(36).slice(2, 10)}`;
    const platformUserId =
      input.session.platformUserId || existing?.platformUserId || username || slotId;

    const nextSlot: StoredVaultSlot = {
      slotId,
      platform: input.platform,
      label: input.label?.trim() || existing?.label || username,
      platformUserId,
      username,
      ...((input.session.avatarUrl ?? existing?.avatarUrl)
        ? { avatarUrl: input.session.avatarUrl ?? existing?.avatarUrl }
        : {}),
      ...((input.session.profileUrl ?? existing?.profileUrl)
        ? { profileUrl: input.session.profileUrl ?? existing?.profileUrl }
        : {}),
      status: "active",
      lastVerifiedAt: now,
      createdAt: existing?.createdAt ?? now,
      encryptedCookies,
      cookieCount: input.cookies.length,
    };

    if (existingIndex >= 0) {
      all[existingIndex] = nextSlot;
    } else {
      all.push(nextSlot);
    }
    await storage.set(VAULT_SLOTS_STORAGE, all);
    return nextSlot;
  });
}

export async function updateVaultSlotMeta(
  slotId: string,
  patch: Partial<
    Pick<
      StoredVaultSlot,
      | "label"
      | "status"
      | "username"
      | "avatarUrl"
      | "profileUrl"
      | "platformUserId"
      | "lastVerifiedAt"
    >
  >,
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<StoredVaultSlot | undefined> {
  return withVaultStorageLock(async () => {
    const all = await listVaultSlots(undefined, storage);
    const idx = all.findIndex((item) => item.slotId === slotId);
    if (idx < 0) return undefined;
    const updated: StoredVaultSlot = {
      ...all[idx]!,
      ...patch,
      lastVerifiedAt: patch.lastVerifiedAt ?? all[idx]!.lastVerifiedAt,
    };
    all[idx] = updated;
    await storage.set(VAULT_SLOTS_STORAGE, all);
    return updated;
  });
}

export async function deleteVaultSlot(
  slotId: string,
  storage: VaultStorageAdapter = chromeVaultStorage,
): Promise<boolean> {
  return withVaultStorageLock(async () => {
    const all = await listVaultSlots(undefined, storage);
    const filtered = all.filter((item) => item.slotId !== slotId);
    if (filtered.length === all.length) return false;
    await storage.set(VAULT_SLOTS_STORAGE, filtered);
    return true;
  });
}

export async function captureCookiesForDomains(
  domains: readonly string[],
  adapter: CookieStoreAdapter = chromeCookieAdapter,
): Promise<SerializedCookie[]> {
  const map = new Map<string, SerializedCookie>();
  for (const domain of domains) {
    const list = await adapter.getAll({ domain });
    for (const cookie of list) {
      const key = `${cookie.storeId ?? "0"}|${cookie.domain}|${cookie.path}|${cookie.name}`;
      map.set(key, cookie);
    }
  }
  return [...map.values()];
}

export async function clearCookiesForDomains(
  domains: readonly string[],
  adapter: CookieStoreAdapter = chromeCookieAdapter,
): Promise<void> {
  const cookies = await captureCookiesForDomains(domains, adapter);
  for (const cookie of cookies) {
    await adapter.remove(cookie);
  }
}

export async function restoreCookies(
  cookies: readonly SerializedCookie[],
  adapter: CookieStoreAdapter = chromeCookieAdapter,
): Promise<void> {
  for (const cookie of cookies) {
    await adapter.set(cookie);
  }
}

export interface IsolatedExecutionOptions<T> {
  driver: PlatformDriver;
  targetAccount?: ExtensionTargetAccount;
  onProgress?: (label: string, progress: number) => void;
  run: (verifiedSession: ExtensionPlatformSession) => Promise<T>;
  cookieAdapter?: CookieStoreAdapter;
  vaultStorage?: VaultStorageAdapter;
  fetcher?: typeof fetch;
}

/**
 * Executes a platform operation under per-platform serial lock with optional
 * encrypted Session Vault context switching and mandatory platformUserId guard.
 *
 * Security invariants:
 * - Cookies never leave chrome.storage.local and are encrypted with AES-GCM-256.
 * - Switching to a vault slot always snapshots the user's primary browser cookies
 *   beforehand and restores them in `finally`, keeping the primary session intact.
 * - Before executing `run`, verifies live login state and rejects mismatches with
 *   `PlatformDriverError("ACCOUNT_MISMATCH")` so content can never be published
 *   to the wrong account.
 */
export async function withIsolatedAccountSlot<T>(options: IsolatedExecutionOptions<T>): Promise<T> {
  const {
    driver,
    targetAccount,
    onProgress,
    run,
    cookieAdapter = chromeCookieAdapter,
    vaultStorage = chromeVaultStorage,
    fetcher,
  } = options;

  return await withPlatformLock(driver.meta.id, async () => {
    const slotId = targetAccount?.slotId?.trim();

    if (!slotId) {
      const session = await driver.checkSession(fetcher);
      if (!session.loggedIn) {
        throw new PlatformDriverError(
          "NOT_LOGGED_IN",
          t("lib.vaultNotLoggedIn", { platform: driver.meta.name }),
        );
      }
      if (
        targetAccount?.platformUserId &&
        session.platformUserId &&
        session.platformUserId !== targetAccount.platformUserId
      ) {
        throw new PlatformDriverError(
          "ACCOUNT_MISMATCH",
          t("lib.vaultAccountMismatch", {
            platform: driver.meta.name,
            expectedId: targetAccount.platformUserId,
            expectedName: targetAccount.username ?? t("lib.vaultUnnamed"),
            actual: session.username ?? session.platformUserId,
          }),
        );
      }
      return await run(session);
    }

    const slot = await getVaultSlot(slotId, vaultStorage);
    if (!slot || slot.platform !== driver.meta.id) {
      throw new PlatformDriverError(
        "ACCOUNT_MISMATCH",
        t("lib.vaultSlotNotFound", { platform: driver.meta.name, slotId }),
      );
    }

    const masterKey = await resolveVaultCipherKey(vaultStorage);
    const slotCookies = await decryptJson<SerializedCookie[]>(slot.encryptedCookies, masterKey);

    onProgress?.(
      t("lib.vaultSwitchingSlot", {
        platform: driver.meta.shortName,
        label: slot.label ?? slot.username,
      }),
      8,
    );
    const mainBackup = await captureCookiesForDomains(driver.meta.cookieDomains, cookieAdapter);
    let slotVerifiedSession: ExtensionPlatformSession | undefined;

    try {
      await clearCookiesForDomains(driver.meta.cookieDomains, cookieAdapter);
      await restoreCookies(slotCookies, cookieAdapter);

      onProgress?.(t("lib.vaultVerifyingIdentity", { label: slot.label ?? slot.username }), 14);
      const liveSession = await driver.checkSession(fetcher);
      if (!liveSession.loggedIn) {
        await updateVaultSlotMeta(slot.slotId, { status: "expired" }, vaultStorage);
        throw new PlatformDriverError(
          "NOT_LOGGED_IN",
          t("lib.vaultSlotExpired", {
            platform: driver.meta.name,
            label: slot.label ?? slot.username,
          }),
        );
      }

      const expectedUid = targetAccount?.platformUserId || slot.platformUserId;
      if (expectedUid && liveSession.platformUserId && liveSession.platformUserId !== expectedUid) {
        await updateVaultSlotMeta(slot.slotId, { status: "expired" }, vaultStorage);
        throw new PlatformDriverError(
          "ACCOUNT_MISMATCH",
          t("lib.vaultSlotMismatch", {
            platform: driver.meta.name,
            label: slot.label ?? slot.username,
            expectedUid,
            actual: liveSession.username ?? liveSession.platformUserId,
          }),
        );
      }

      slotVerifiedSession = liveSession;
      await updateVaultSlotMeta(
        slot.slotId,
        {
          status: "active",
          lastVerifiedAt: new Date().toISOString(),
          ...(liveSession.username ? { username: liveSession.username } : {}),
          ...(liveSession.avatarUrl ? { avatarUrl: liveSession.avatarUrl } : {}),
          ...(liveSession.profileUrl ? { profileUrl: liveSession.profileUrl } : {}),
          ...(liveSession.platformUserId ? { platformUserId: liveSession.platformUserId } : {}),
        },
        vaultStorage,
      );

      try {
        return await run(liveSession);
      } catch (error) {
        if (
          error instanceof PlatformDriverError &&
          (error.code === "NOT_LOGGED_IN" || error.code === "ACCOUNT_MISMATCH")
        ) {
          slotVerifiedSession = undefined;
          await updateVaultSlotMeta(slot.slotId, { status: "expired" }, vaultStorage);
        }
        throw error;
      }
    } finally {
      try {
        if (slotVerifiedSession?.loggedIn) {
          const refreshedCookies = await captureCookiesForDomains(
            driver.meta.cookieDomains,
            cookieAdapter,
          );
          if (refreshedCookies.length > 0) {
            await saveVaultSlotCookies({
              slotId: slot.slotId,
              platform: driver.meta.id,
              session: slotVerifiedSession,
              label: slot.label,
              cookies: refreshedCookies,
              storage: vaultStorage,
            });
          }
        }
      } catch {
        // Never prevent main session restoration if cookie refresh fails.
      } finally {
        await clearCookiesForDomains(driver.meta.cookieDomains, cookieAdapter);
        await restoreCookies(mainBackup, cookieAdapter);
      }
    }
  });
}
