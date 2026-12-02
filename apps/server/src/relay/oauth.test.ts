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
