import { expect, test } from "vitest";
import { sessionAuthStore } from "../storage/session-auth-store.ts";
import { api, parseJson } from "./client.ts";
import { ApiError } from "./errors.ts";

test("Hono RPC client attaches Bearer auth and parses JSON responses", async () => {
  const originalFetch = globalThis.fetch;
  const originalRead = sessionAuthStore.read;
  let capturedUrl = "";
  let capturedAuth: string | null = null;

  sessionAuthStore.read = () => "secret-api-key";
  globalThis.fetch = async (input, init) => {
    capturedUrl = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    capturedAuth = new Headers(init?.headers).get("Authorization");
    return new Response(JSON.stringify({ ok: true, mode: "local" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const result = await parseJson<{ ok: boolean; mode: string }>(api.api.health.$get());
    expect(capturedUrl).toBe("/api/health");
    expect(capturedAuth).toBe("Bearer secret-api-key");
    expect(result).toEqual({ ok: true, mode: "local" });
  } finally {
    globalThis.fetch = originalFetch;
    sessionAuthStore.read = originalRead;
  }
});

test("Hono RPC client converts error responses into ApiError with validation issues", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        error: "请求参数无效",
        issues: [{ path: "name", message: "不能为空" }],
      }),
      { status: 400, statusText: "Bad Request", headers: { "Content-Type": "application/json" } },
    );

  try {
    await expect(parseJson(api.api.identities.$get({ query: { page: "1" } }))).rejects.toThrow(
      ApiError,
    );
    await expect(parseJson(api.api.identities.$get({ query: { page: "1" } }))).rejects.toThrow(
      "请求参数无效：name: 不能为空",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
