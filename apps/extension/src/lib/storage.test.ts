import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  appendSyncHistory,
  clearSyncHistory,
  getRuntimeState,
  getSettings,
  getSyncHistory,
  saveSettings,
  updateRuntimeState,
  type SyncHistoryEntry,
} from "./storage.ts";

const delay = (ms = 3) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let store: Record<string, unknown>;
let originalChrome: unknown;

beforeEach(() => {
  store = {};
  originalChrome = (globalThis as { chrome?: unknown }).chrome;
  (globalThis as { chrome?: unknown }).chrome = {
    storage: {
      local: {
        async get(key: string) {
          await delay();
          return {
            [key]: store[key] === undefined ? undefined : structuredClone(store[key]),
          };
        },
        async set(values: Record<string, unknown>) {
          await delay();
          for (const [key, value] of Object.entries(values)) {
            store[key] = structuredClone(value);
          }
        },
        async remove(key: string) {
          await delay();
          delete store[key];
        },
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
  };
});

afterEach(() => {
  if (originalChrome === undefined) {
    delete (globalThis as { chrome?: unknown }).chrome;
  } else {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
  }
});

describe("serialized extension storage mutations", () => {
  test("concurrent runtime state updates are not lost", async () => {
    await Promise.all([
      updateRuntimeState((current) => ({ ...current, nodeName: "node-a" })),
      updateRuntimeState((current) => ({ ...current, connectionId: "conn-b" })),
      updateRuntimeState((current) => ({ ...current, serverVersion: "4.0.1" })),
      updateRuntimeState((current) => ({ ...current, connected: true })),
    ]);
    await expect(getRuntimeState()).resolves.toMatchObject({
      nodeName: "node-a",
      connectionId: "conn-b",
      serverVersion: "4.0.1",
      connected: true,
    });
  });

  test("concurrent sync history appends preserve every entry", async () => {
    const entry = (id: string): SyncHistoryEntry => ({
      id,
      deliveryId: id,
      channel: "zhihu",
      title: id,
      status: "succeeded",
      durationMs: 1,
      completedAt: "2026-12-04T00:00:00.000Z",
    });
    await Promise.all([
      appendSyncHistory(entry("a")),
      appendSyncHistory(entry("b")),
      appendSyncHistory(entry("c")),
    ]);
    const ids = (await getSyncHistory()).map((item) => item.id).sort();
    expect(ids).toEqual(["a", "b", "c"]);

    await Promise.all([clearSyncHistory(), appendSyncHistory(entry("d"))]);
    // Both operations ran; the queue must not corrupt storage and history remains a valid array.
    expect(Array.isArray(await getSyncHistory())).toBe(true);
  });

  test("concurrent settings patches merge instead of overwriting each other", async () => {
    await Promise.all([
      saveSettings({ serverUrl: "http://127.0.0.1:53683" }),
      saveSettings({ pairingToken: "tp_ext_abcdef" }),
      saveSettings({ autoSync: false }),
      saveSettings({ pollIntervalSec: 45 }),
    ]);
    await expect(getSettings()).resolves.toMatchObject({
      serverUrl: "http://127.0.0.1:53683",
      pairingToken: "tp_ext_abcdef",
      autoSync: false,
      pollIntervalSec: 45,
    });
  });
});
