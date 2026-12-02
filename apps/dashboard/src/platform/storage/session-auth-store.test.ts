import { afterEach, describe, expect, test } from "vitest";
import { sessionAuthStore } from "./session-auth-store.ts";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

const origLocal = globalThis.localStorage;
const origSession = globalThis.sessionStorage;

afterEach(() => {
  sessionAuthStore.clear();
  Object.defineProperty(globalThis, "localStorage", { value: origLocal, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: origSession, configurable: true });
});

describe("sessionAuthStore", () => {
  test("persists API key in localStorage and clears both storages on logout", () => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();
    Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true });

    sessionAuthStore.write("my-local-key");
    expect(local.getItem("trendpublish.dashboard.apiKey")).toBe("my-local-key");
    expect(sessionAuthStore.read()).toBe("my-local-key");

    sessionAuthStore.clear();
    expect(sessionAuthStore.read()).toBe("");
    expect(local.getItem("trendpublish.dashboard.apiKey")).toBeNull();
  });

  test("migrates legacy sessionStorage token into localStorage on read", () => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();
    session.setItem("trendpublish.dashboard.apiKey", "legacy-key");
    Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true });
    Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true });

    expect(sessionAuthStore.read()).toBe("legacy-key");
    expect(local.getItem("trendpublish.dashboard.apiKey")).toBe("legacy-key");
  });
});
