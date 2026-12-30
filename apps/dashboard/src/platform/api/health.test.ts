import { expect, test } from "vitest";
import { sessionAuthStore } from "../storage/session-auth-store.ts";
import { getHealthReport, healthReportQueryKey } from "./health.ts";

test("health report API client calls the authenticated report endpoint", async () => {
  const originalFetch = globalThis.fetch;
  const originalRead = sessionAuthStore.read;
  let capturedUrl = "";
  let capturedAuth: string | null = null;
  const payload = {
    ok: true,
    generatedAt: "2026-08-04T12:00:00.000Z",
    checks: [
      {
        id: "runtime",
        severity: "ok",
        title: "应用运行时",
        detail: "ready",
      },
    ],
    summary: { total: 1, ok: 1, warning: 0, error: 0 },
  };
  sessionAuthStore.read = () => "secret-api-key";
  globalThis.fetch = async (input, init) => {
    capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    capturedAuth = new Headers(init?.headers).get("Authorization");
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const report = await getHealthReport();
    expect(capturedUrl).toBe("/api/health/report");
    expect(capturedAuth).toBe("Bearer secret-api-key");
    expect(report).toEqual(payload);
    expect(healthReportQueryKey()).toEqual(["health", "report"]);
  } finally {
    globalThis.fetch = originalFetch;
    sessionAuthStore.read = originalRead;
  }
});
