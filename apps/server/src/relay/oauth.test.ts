import { expect, test } from "vitest";
import { createHash } from "node:crypto";
import { buildAuthorizeUrl, createPkce, exchangeCode, fetchEntitlement } from "./oauth.ts";

test("createPkce produces an S256 challenge bound to the verifier", () => {
  const { verifier, challenge } = createPkce();
  expect(verifier.length).toBeGreaterThan(40);
  expect(challenge).toBe(createHash("sha256").update(verifier).digest("base64url"));
});

test("buildAuthorizeUrl carries the PKCE + loopback parameters", () => {
  const url = new URL(
    buildAuthorizeUrl({
      issuer: "https://becomeopc.com/auth",
      redirectUri: "http://127.0.0.1:53683/callback",
      challenge: "chal",
      state: "st",
    }),
  );
  expect(url.origin + url.pathname).toBe("https://becomeopc.com/auth/authorize");
  expect(url.searchParams.get("client_id")).toBe("trendpublish-cli");
  expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  expect(url.searchParams.get("code_challenge")).toBe("chal");
  expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:53683/callback");
  expect(url.searchParams.get("state")).toBe("st");
});

test("exchangeCode posts the authorization code + verifier and returns tokens", async () => {
  let captured: URLSearchParams | null = null;
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    captured = new URLSearchParams(init.body as string);
    return new Response(JSON.stringify({ access_token: "acc", refresh_token: "ref" }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  const tokens = await exchangeCode(
    {
      issuer: "https://becomeopc.com/auth",
      redirectUri: "http://127.0.0.1:53683/callback",
      code: "code-1",
      verifier: "ver-1",
    },
    fetchImpl,
  );
  expect(tokens.access_token).toBe("acc");
  expect(captured!.get("grant_type")).toBe("authorization_code");
  expect(captured!.get("code_verifier")).toBe("ver-1");
  expect(captured!.get("code")).toBe("code-1");
});

test("fetchEntitlement returns the signed grant and surfaces not_entitled", async () => {
  const okFetch = (async () =>
    new Response(
      JSON.stringify({
        token: "jwt",
        expires_at: "2026-12-08T00:00:00.000Z",
        product: "trendpublish",
        plan: "trendpublish-monthly",
        status: "active",
        period_end: null,
        trial_end: null,
      }),
      { headers: { "content-type": "application/json" } },
    )) as typeof fetch;
  const entitlement = await fetchEntitlement(
    { issuer: "https://becomeopc.com/auth", accessToken: "acc" },
    okFetch,
  );
  expect(entitlement.token).toBe("jwt");
  expect(entitlement.product).toBe("trendpublish");

  const deniedFetch = (async () =>
    new Response(JSON.stringify({ error: "not_entitled" }), {
      status: 404,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  await expect(
    fetchEntitlement({ issuer: "https://becomeopc.com/auth", accessToken: "acc" }, deniedFetch),
  ).rejects.toThrow(/订阅/);
});

test("token and entitlement calls surface non-JSON error bodies and network failures", async () => {
  const htmlFetch = (async () =>
    new Response("<html>502 Bad Gateway</html>", {
      status: 502,
      headers: { "content-type": "text/html" },
    })) as typeof fetch;
  await expect(
    exchangeCode(
      {
        issuer: "https://becomeopc.com/auth",
        redirectUri: "http://127.0.0.1:53683/callback",
        code: "code-1",
        verifier: "ver-1",
      },
      htmlFetch,
    ),
  ).rejects.toThrow("令牌交换失败：HTTP 502");

  const offlineFetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  await expect(
    fetchEntitlement({ issuer: "https://becomeopc.com/auth", accessToken: "acc" }, offlineFetch),
  ).rejects.toThrow(/网络请求失败/);
});

test("malformed success payloads are rejected instead of being trusted", async () => {
  const wrongTypeFetch = (async () =>
    new Response(JSON.stringify({ access_token: 42 }), {
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  await expect(
    exchangeCode(
      {
        issuer: "https://becomeopc.com/auth",
        redirectUri: "http://127.0.0.1:53683/callback",
        code: "code-1",
        verifier: "ver-1",
      },
      wrongTypeFetch,
    ),
  ).rejects.toThrow("令牌交换失败");

  const partialFetch = (async () =>
    new Response(JSON.stringify({ token: "jwt" }), {
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  await expect(
    fetchEntitlement({ issuer: "https://becomeopc.com/auth", accessToken: "acc" }, partialFetch),
  ).resolves.toMatchObject({ token: "jwt", product: "trendpublish", period_end: null });
});

test("every OAuth request carries a timeout signal", async () => {
  let signal: AbortSignal | null | undefined;
  const capturingFetch = (async (_url: string, init: RequestInit) => {
    signal = init.signal;
    return new Response(JSON.stringify({ token: "jwt" }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  await fetchEntitlement(
    { issuer: "https://becomeopc.com/auth", accessToken: "acc" },
    capturingFetch,
  );
  expect(signal).toBeInstanceOf(AbortSignal);
});

test("a JSON null body is reported as a failed request, not as a TypeError", async () => {
  const nullFetch = ((url: string | URL) =>
    new Response("null", {
      status: String(url).includes("/entitlement") ? 500 : 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
  const options = {
    issuer: "https://becomeopc.com/auth",
    redirectUri: "http://127.0.0.1:53683/callback",
    code: "code-1",
    verifier: "ver-1",
  };

  await expect(exchangeCode(options, nullFetch)).rejects.toThrow("令牌交换失败：HTTP 200");
  await expect(
    fetchEntitlement({ issuer: options.issuer, accessToken: "acc" }, nullFetch),
  ).rejects.toThrow("获取 entitlement 失败：HTTP 500");
});
