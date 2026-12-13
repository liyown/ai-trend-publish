import { createRemoteJWKSet, jwtVerify } from "jose";

/** Live subscription statuses that grant relay access (matches becomeopc LIVE_STATUSES). */
const LIVE_STATUSES = new Set(["active", "canceling", "past_due"]);

export interface RelayEntitlement {
  sub: string;
  product: string;
  plan: string;
  status: string;
  billingPeriod?: string | null;
  periodEnd: string | null;
  trialEnd: string | null;
}

export interface EntitlementVerifierOptions {
  /** becomeopc issuer, e.g. https://becomeopc.com/auth */
  issuer: string;
  /** Expected audience / product, e.g. "trendpublish". */
  audience: string;
  /** Override the JWKS URL; defaults to `${issuer}/jwks.json`. */
  jwksUrl?: string;
}

export class EntitlementError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EntitlementError";
  }
}

/**
 * Verifies a becomeopc-issued entitlement JWT offline against its JWKS. The relay
 * never implements sign-in/checkout; it only checks a signed grant for this product.
 */
export function createEntitlementVerifier(options: EntitlementVerifierOptions) {
  const issuer = options.issuer.replace(/\/+$/, "");
  const jwks = createRemoteJWKSet(new URL(options.jwksUrl ?? `${issuer}/jwks.json`));
  return async function verify(token: string): Promise<RelayEntitlement> {
    let payload: Record<string, unknown>;
    try {
      const result = await jwtVerify(token, jwks, {
        issuer,
        audience: options.audience,
        algorithms: ["RS256"],
        clockTolerance: 60,
      });
      payload = result.payload as Record<string, unknown>;
    } catch (error) {
      throw new EntitlementError(
        `entitlement 验签失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const product = typeof payload.product === "string" ? payload.product : "";
    if (product !== options.audience) {
      throw new EntitlementError(`entitlement 产品不匹配：${product || "缺失"}`);
    }
    const status = typeof payload.status === "string" ? payload.status : "";
    if (!LIVE_STATUSES.has(status)) {
      throw new EntitlementError(`订阅状态不授予访问：${status || "缺失"}`);
    }
    if (typeof payload.sub !== "string" || !payload.sub) {
      throw new EntitlementError("entitlement 缺少 subject");
    }
    return {
      sub: payload.sub,
      product,
      plan: typeof payload.plan === "string" ? payload.plan : "",
      status,
      billingPeriod: typeof payload.billing_period === "string" ? payload.billing_period : null,
      periodEnd: typeof payload.period_end === "string" ? payload.period_end : null,
      trialEnd: typeof payload.trial_end === "string" ? payload.trial_end : null,
    };
  };
}
