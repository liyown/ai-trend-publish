import { createHash, randomBytes } from "node:crypto";

export const DEFAULT_ISSUER = "https://becomeopc.com/auth";
export const DEFAULT_MANAGED_RELAY_URL = "https://weixin.liuyaowen.cn";
export const CLI_CLIENT_ID = "trendpublish-cli";
export const RELAY_PRODUCT = "trendpublish";

export interface BecomeOpcUrls {
  home: string;
  subscribe: string;
  manage: string;
}

export function resolveBecomeOpcUrls(issuer: string = DEFAULT_ISSUER): BecomeOpcUrls {
  let origin = "https://becomeopc.com";
  try {
    origin = new URL(issuer).origin;
  } catch {
    origin = "https://becomeopc.com";
  }
  return {
    home: origin,
    subscribe: `${origin}/trendpublish/zh#pricing`,
    manage: `${origin}/account?product=${RELAY_PRODUCT}&lang=zh`,
  };
}

export function resolveManagedRelayUrl(): string {
  return process.env.TRENDPUBLISH_MANAGED_RELAY_URL?.trim() || DEFAULT_MANAGED_RELAY_URL;
}

export class NotEntitledError extends Error {
  constructor(message = "当前账户没有 TrendPublish 订阅，请先在 becomeopc.com 订阅或开始试用") {
    super(message);
    this.name = "NotEntitledError";
  }
}

export interface PkcePair {
  verifier: string;
  challenge: string;
}

export function createPkce(): PkcePair {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function createState(): string {
  return randomBytes(24).toString("base64url");
}

export function buildAuthorizeUrl(options: {
  issuer: string;
  redirectUri: string;
  challenge: string;
  state: string;
  clientId?: string;
}): string {
  const url = new URL(`${options.issuer}/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", options.clientId ?? CLI_CLIENT_ID);
  url.searchParams.set("redirect_uri", options.redirectUri);
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", options.state);
  url.searchParams.set("code_challenge", options.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
}

export async function exchangeCode(
  options: {
    issuer: string;
    redirectUri: string;
    code: string;
    verifier: string;
    clientId?: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: options.code,
    redirect_uri: options.redirectUri,
    client_id: options.clientId ?? CLI_CLIENT_ID,
    code_verifier: options.verifier,
  });
  const response = await fetchImpl(`${options.issuer}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await response.json()) as TokenResponse & { error?: string };
  if (!response.ok || !data.access_token) {
    throw new Error(`令牌交换失败：${data.error ?? `HTTP ${response.status}`}`);
  }
  return data;
}

export async function refreshTokens(
  options: { issuer: string; refreshToken: string; clientId?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: options.refreshToken,
    client_id: options.clientId ?? CLI_CLIENT_ID,
  });
  const response = await fetchImpl(`${options.issuer}/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await response.json()) as TokenResponse & { error?: string };
  if (!response.ok || !data.access_token) {
    throw new Error(`刷新令牌失败：${data.error ?? `HTTP ${response.status}`}`);
  }
  return data;
}

export interface EntitlementResponse {
  token: string;
  expires_at: string;
  product: string;
  plan: string;
  status: string;
  period_end: string | null;
  trial_end: string | null;
}

export async function fetchEntitlement(
  options: { issuer: string; accessToken: string; product?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<EntitlementResponse> {
  const url = new URL(`${options.issuer}/entitlement`);
  url.searchParams.set("product", options.product ?? RELAY_PRODUCT);
  const response = await fetchImpl(url, {
    headers: { authorization: `Bearer ${options.accessToken}` },
  });
  const data = (await response.json()) as EntitlementResponse & { error?: string };
  if (!response.ok || !data.token) {
    if (data.error === "not_entitled") {
      throw new NotEntitledError();
    }
    throw new Error(`获取 entitlement 失败：${data.error ?? `HTTP ${response.status}`}`);
  }
  return data;
}
