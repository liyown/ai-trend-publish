const API_KEY_STORAGE = "trendpublish.dashboard.apiKey";
let memoryApiKey = "";

export interface AuthStore {
  read(): string;
  write(apiKey: string): void;
  clear(): void;
}

function safeRead(storage: Storage | undefined): string {
  if (!storage) return "";
  try {
    return storage.getItem(API_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

function safeWrite(storage: Storage | undefined, value: string): void {
  if (!storage) return;
  try {
    storage.setItem(API_KEY_STORAGE, value);
  } catch {
    // Storage unavailable (private mode / quota exceeded); fall back to in-memory key.
  }
}

function safeRemove(storage: Storage | undefined): void {
  if (!storage) return;
  try {
    storage.removeItem(API_KEY_STORAGE);
  } catch {
    // Ignore storage removal errors.
  }
}

export const sessionAuthStore: AuthStore = {
  read() {
    const local = typeof localStorage !== "undefined" ? safeRead(localStorage) : "";
    if (local) return local;
    const legacy = typeof sessionStorage !== "undefined" ? safeRead(sessionStorage) : "";
    if (legacy) {
      if (typeof localStorage !== "undefined") safeWrite(localStorage, legacy);
      return legacy;
    }
    return memoryApiKey;
  },
  write(apiKey: string) {
    memoryApiKey = apiKey;
    if (typeof localStorage !== "undefined") safeWrite(localStorage, apiKey);
    if (typeof sessionStorage !== "undefined") safeRemove(sessionStorage);
  },
  clear() {
    memoryApiKey = "";
    if (typeof localStorage !== "undefined") safeRemove(localStorage);
    if (typeof sessionStorage !== "undefined") safeRemove(sessionStorage);
  },
};
