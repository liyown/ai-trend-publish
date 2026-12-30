import { describe, expect, test } from "vitest";
import {
  validateDashboardPage,
  validateLoopbackServerUrl,
  validatePairingTarget,
} from "./dashboard-origin.ts";
import { verifyBackgroundMessageSender } from "./message-security.ts";

const runtimeId = "ext-runtime-id";
const dashboardPage = "http://127.0.0.1:53683/dashboard/workspace?token=abc";

describe("dashboard origin validation", () => {
  test("accepts loopback dashboard pages on default and configured ports", () => {
    expect(validateDashboardPage(dashboardPage).ok).toBe(true);
    expect(validateDashboardPage("http://localhost:53683/dashboard").ok).toBe(true);
    expect(validateDashboardPage("http://127.0.0.1:8000/dashboard/sources").ok).toBe(true);
    expect(
      validateDashboardPage("http://127.0.0.1:9123/dashboard", "http://127.0.0.1:9123").ok,
    ).toBe(true);
  });

  test("rejects other localhost ports, other paths, non-loopback hosts and non-http schemes", () => {
    expect(validateDashboardPage("http://127.0.0.1:9999/dashboard").ok).toBe(false);
    expect(validateDashboardPage("http://localhost:3000/dashboard").ok).toBe(false);
    expect(validateDashboardPage("http://127.0.0.1:53683/").ok).toBe(false);
    expect(validateDashboardPage("http://127.0.0.1:53683/dashboard-evil").ok).toBe(false);
    expect(validateDashboardPage("http://127.0.0.1:53683/not-dashboard").ok).toBe(false);
    expect(validateDashboardPage("https://evil.example/dashboard").ok).toBe(false);
    expect(validateDashboardPage("https://127.0.0.1:53683/dashboard").ok).toBe(false);
  });

  test("validates pairing target origin and loopback server URL", () => {
    expect(
      validatePairingTarget({ serverUrl: "http://127.0.0.1:53683", pageUrl: dashboardPage }),
    ).toEqual({ ok: true, serverUrl: "http://127.0.0.1:53683", origin: "http://127.0.0.1:53683" });
    expect(
      validatePairingTarget({
        serverUrl: "http://127.0.0.1:9999",
        pageUrl: dashboardPage,
      }).ok,
    ).toBe(false);
    expect(
      validatePairingTarget({
        serverUrl: "http://127.0.0.1:53684",
        pageUrl: dashboardPage,
      }).ok,
    ).toBe(false);
    expect(
      validatePairingTarget({
        serverUrl: "https://becomeopc.com",
        pageUrl: dashboardPage,
      }).ok,
    ).toBe(false);
    expect(
      validatePairingTarget({ serverUrl: "http://127.0.0.1:53683/evil", pageUrl: dashboardPage })
        .ok,
    ).toBe(false);
    expect(validateLoopbackServerUrl("http://127.0.0.1:53683", "http://127.0.0.1:9123").ok).toBe(
      true,
    );
    expect(validateLoopbackServerUrl("http://127.0.0.1:9124", "http://127.0.0.1:9123").ok).toBe(
      false,
    );
  });
});

describe("background message sender verification", () => {
  const settings = { serverUrl: "http://127.0.0.1:53683" };

  test("allows extension pages for any command but requires the runtime id", () => {
    const sender = { id: runtimeId, url: `chrome-extension://${runtimeId}/popup.html` };
    expect(
      verifyBackgroundMessageSender({ type: "SAVE_SETTINGS", patch: {} }, sender, runtimeId),
    ).toEqual({ ok: true });
    expect(
      verifyBackgroundMessageSender({ type: "GET_SNAPSHOT" }, { ...sender, id: "other" }, runtimeId)
        .ok,
    ).toBe(false);
    expect(
      verifyBackgroundMessageSender(
        { type: "SAVE_SETTINGS", patch: {} },
        { ...sender, url: `chrome-extension://other/popup.html` },
        runtimeId,
      ).ok,
    ).toBe(false);
  });

  test("restricts dashboard content scripts to sanctioned commands and origins", () => {
    const sender = {
      id: runtimeId,
      url: dashboardPage,
      origin: "http://127.0.0.1:53683",
      frameId: 0,
    };
    expect(
      verifyBackgroundMessageSender({ type: "GET_SNAPSHOT" }, sender, runtimeId, settings),
    ).toEqual({ ok: true, origin: "http://127.0.0.1:53683" });
    expect(
      verifyBackgroundMessageSender(
        { type: "SAVE_SETTINGS", patch: {} },
        sender,
        runtimeId,
        settings,
      ).ok,
    ).toBe(false);
    expect(
      verifyBackgroundMessageSender(
        {
          type: "EXCHANGE_PAIRING_TICKET",
          serverUrl: "http://127.0.0.1:53683",
          ticket: "tp_pair_1",
        },
        sender,
        runtimeId,
        settings,
      ),
    ).toEqual({ ok: true, origin: "http://127.0.0.1:53683" });
  });

  test("rejects pairing from another localhost port, subframes, mismatched origins and wrong serverUrl", () => {
    const pairing = {
      type: "EXCHANGE_PAIRING_TICKET" as const,
      serverUrl: "http://127.0.0.1:9999",
      ticket: "tp_pair_1",
    };
    expect(
      verifyBackgroundMessageSender(
        pairing,
        {
          id: runtimeId,
          url: "http://127.0.0.1:9999/dashboard",
          origin: "http://127.0.0.1:9999",
          frameId: 0,
        },
        runtimeId,
        settings,
      ).ok,
    ).toBe(false);
    // Page on an allowed port but pairing attempts to save a different origin.
    expect(
      verifyBackgroundMessageSender(
        pairing,
        {
          id: runtimeId,
          url: dashboardPage,
          origin: "http://127.0.0.1:53683",
          frameId: 0,
        },
        runtimeId,
        settings,
      ).ok,
    ).toBe(false);
    expect(
      verifyBackgroundMessageSender(
        { type: "GET_SNAPSHOT" },
        { id: runtimeId, url: dashboardPage, frameId: 2 },
        runtimeId,
        settings,
      ).ok,
    ).toBe(false);
    expect(
      verifyBackgroundMessageSender(
        { type: "GET_SNAPSHOT" },
        {
          id: runtimeId,
          url: dashboardPage,
          origin: "http://127.0.0.1:9999",
          frameId: 0,
        },
        runtimeId,
        settings,
      ).ok,
    ).toBe(false);
    expect(
      verifyBackgroundMessageSender(
        { type: "GET_SNAPSHOT" },
        { id: runtimeId, url: "http://127.0.0.1:53683/other", frameId: 0 },
        runtimeId,
        settings,
      ).ok,
    ).toBe(false);
  });
});
