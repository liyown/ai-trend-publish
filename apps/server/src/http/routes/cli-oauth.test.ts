import { describe, expect, test } from "vitest";
import { createHttpApp } from "../app.ts";
import { auth, buildTestDeps } from "../app-test-support.ts";

describe("CLI OAuth loopback handoff routes", () => {
  test("rejects unauthenticated register and wait calls", async () => {
    const app = createHttpApp(buildTestDeps());
    const res = await app.request("/api/cli/oauth-callback/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state: "s1" }),
    });
    expect(res.status).toBe(401);
  });

  test("delivers OAuth code when /callback arrives before /wait", async () => {
    const app = createHttpApp(buildTestDeps());
    const reg = await app.request("/api/cli/oauth-callback/register", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ state: "state-early", timeoutMs: 5_000 }),
    });
    expect(reg.status).toBe(200);

    const cb = await app.request("/callback?state=state-early&code=code-123");
    expect(cb.status).toBe(200);
    expect(await cb.text()).toContain("登录成功");

    const wait = await app.request("/api/cli/oauth-callback/wait?state=state-early", {
      headers: auth,
    });
    expect(wait.status).toBe(200);
    expect(await wait.json()).toEqual({ code: "code-123" });
  });

  test("delivers OAuth code when /wait starts before /callback", async () => {
    const app = createHttpApp(buildTestDeps());
    await app.request("/api/cli/oauth-callback/register", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ state: "state-async", timeoutMs: 5_000 }),
    });

    const waitPromise = app.request("/api/cli/oauth-callback/wait?state=state-async", {
      headers: auth,
    });
    const cb = await app.request("/callback?state=state-async&code=code-456");
    expect(cb.status).toBe(200);

    const wait = await waitPromise;
    expect(wait.status).toBe(200);
    expect(await wait.json()).toEqual({ code: "code-456" });
  });

  test("rejects unknown state on /callback and propagates OAuth error", async () => {
    const app = createHttpApp(buildTestDeps());
    const bad = await app.request("/callback?state=unknown&code=abc");
    expect(bad.status).toBe(400);

    await app.request("/api/cli/oauth-callback/register", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify({ state: "state-err", timeoutMs: 5_000 }),
    });
    const errCb = await app.request("/callback?state=state-err&error=access_denied");
    expect(errCb.status).toBe(400);

    const wait = await app.request("/api/cli/oauth-callback/wait?state=state-err", {
      headers: auth,
    });
    expect(wait.status).toBe(400);
    expect(await wait.json()).toEqual({ error: "OAuth 错误：access_denied" });
  });
});
