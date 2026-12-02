import { afterEach, describe, expect, test, vi } from "vitest";
import { consumeUrlAuthToken } from "./auth.tsx";

const originalWindow = globalThis.window;

afterEach(() => {
  if (originalWindow === undefined) {
    Reflect.deleteProperty(globalThis, "window");
  } else {
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  }
});

describe("consumeUrlAuthToken", () => {
  test("extracts token from query string and removes it from address bar while keeping other params", () => {
    const replaceState = vi.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          href: "http://127.0.0.1:53683/dashboard/workspace?foo=1&token=secret-key&bar=2#section",
        },
        history: {
          state: { idx: 0 },
          replaceState,
        },
      },
    });

    expect(consumeUrlAuthToken()).toBe("secret-key");
    expect(replaceState).toHaveBeenCalledWith(
      { idx: 0 },
      "",
      "/dashboard/workspace?foo=1&bar=2#section",
    );
  });

  test("returns empty string and does not touch history when token is absent", () => {
    const replaceState = vi.fn();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: { href: "http://127.0.0.1:53683/dashboard" },
        history: { state: null, replaceState },
      },
    });

    expect(consumeUrlAuthToken()).toBe("");
    expect(replaceState).not.toHaveBeenCalled();
  });
});
