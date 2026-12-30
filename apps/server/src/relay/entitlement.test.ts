import { afterAll, expect, test } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { createEntitlementVerifier, EntitlementError } from "./entitlement.ts";

const { publicKey, privateKey } = await generateKeyPair("RS256");
const publicJwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
const originalFetch = globalThis.fetch;
globalThis.fetch = (async () =>
  new Response(JSON.stringify({ keys: [publicJwk] }), {
    headers: { "content-type": "application/json" },
  })) as typeof fetch;
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const ISSUER = "https://becomeopc.com/auth";

async function sign(
  claims: Record<string, unknown> = {},
  options: { issuer?: string; audience?: string } = {},
): Promise<string> {
  return new SignJWT({
    product: "trendpublish",
    plan: "trendpublish-monthly",
    status: "active",
    period_end: "2026-12-31T00:00:00.000Z",
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "test-key", typ: "entitlement+jwt" })
    .setIssuer(options.issuer ?? ISSUER)
    .setSubject("user-1")
    .setAudience(options.audience ?? "trendpublish")
    .setExpirationTime("2h")
    .sign(privateKey);
}

test("verifies a valid becomeopc entitlement offline against JWKS", async () => {
  const verify = createEntitlementVerifier({ issuer: ISSUER, audience: "trendpublish" });
  const entitlement = await verify(
    await sign({ billing_period: "yearly", trial_end: "2026-12-08T00:00:00.000Z" }),
  );
  expect(entitlement.sub).toBe("user-1");
  expect(entitlement.product).toBe("trendpublish");
  expect(entitlement.plan).toBe("trendpublish-monthly");
  expect(entitlement.billingPeriod).toBe("yearly");
  expect(entitlement.periodEnd).toBe("2026-12-31T00:00:00.000Z");
  expect(entitlement.trialEnd).toBe("2026-12-08T00:00:00.000Z");

  const withoutBillingPeriod = await verify(await sign());
  expect(withoutBillingPeriod.billingPeriod).toBeNull();
});

test("rejects an entitlement for a different product", async () => {
  const verify = createEntitlementVerifier({ issuer: ISSUER, audience: "trendpublish" });
  await expect(
    verify(await sign({ product: "shima" }, { audience: "shima" })),
  ).rejects.toBeInstanceOf(EntitlementError);
});

test("accepts a trialing subscription status", async () => {
  const verify = createEntitlementVerifier({ issuer: ISSUER, audience: "trendpublish" });
  const entitlement = await verify(await sign({ status: "trialing" }));
  expect(entitlement.status).toBe("trialing");
});

test("rejects a non-live subscription status", async () => {
  const verify = createEntitlementVerifier({ issuer: ISSUER, audience: "trendpublish" });
  await expect(verify(await sign({ status: "refunded" }))).rejects.toThrow(/状态/);
});

test("rejects a wrong issuer", async () => {
  const verify = createEntitlementVerifier({ issuer: ISSUER, audience: "trendpublish" });
  await expect(verify(await sign({}, { issuer: "https://evil.example" }))).rejects.toBeInstanceOf(
    EntitlementError,
  );
});
