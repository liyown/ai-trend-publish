import { useQuery } from "@tanstack/react-query";
import { api, parseJson } from "./client.ts";

export interface BecomeOpcUrls {
  home: string;
  subscribe: string;
  manage: string;
}

export interface BecomeOpcStatus {
  connected: boolean;
  entitled: boolean;
  expired: boolean;
  hasRefreshToken: boolean;
  product: string;
  plan: string | null;
  status: string | null;
  expiresAt: string | null;
  periodEnd: string | null;
  trialEnd: string | null;
  syncedRelayCount: number;
  canBrowserLogin: boolean;
  managedRelayUrl: string;
  urls: BecomeOpcUrls;
}

export interface BecomeOpcSyncResult {
  ok: boolean;
  refreshed: boolean;
  synced: number;
  subscription: BecomeOpcStatus;
}

export interface BecomeOpcOAuthStartResult {
  state: string;
  authorizeUrl: string;
}

export interface BecomeOpcOAuthStatusResult {
  status: "pending" | "completed" | "not_entitled" | "error" | "expired";
  error?: string;
  synced?: number;
}

export const becomeOpcKey = () => ["becomeopc", "status"] as const;

export const getBecomeOpcStatus = () => parseJson<BecomeOpcStatus>(api.api.becomeopc.status.$get());

export const syncBecomeOpcSubscription = () =>
  parseJson<BecomeOpcSyncResult>(api.api.becomeopc.sync.$post());

export const disconnectBecomeOpc = () =>
  parseJson<{ ok: boolean; cleared: boolean; subscription: BecomeOpcStatus }>(
    api.api.becomeopc.connection.$delete(),
  );

export const startBecomeOpcOAuth = () =>
  parseJson<BecomeOpcOAuthStartResult>(api.api.becomeopc.oauth.start.$post());

export const getBecomeOpcOAuthStatus = (state: string) =>
  parseJson<BecomeOpcOAuthStatusResult>(api.api.becomeopc.oauth.status.$get({ query: { state } }));

export function useBecomeOpcStatus() {
  return useQuery({
    queryKey: becomeOpcKey(),
    queryFn: getBecomeOpcStatus,
    staleTime: 30_000,
    retry: false,
  });
}

export function formatBecomeOpcPlan(plan: string | null): string {
  if (!plan) return "TrendPublish 托管订阅";
  const normalized = plan.toLowerCase();
  if (normalized.includes("bundle")) {
    if (normalized.includes("year") || normalized.includes("annual")) return "全家桶年付";
    if (normalized.includes("month")) return "全家桶月付";
    return "全家桶订阅";
  }
  if (normalized.includes("year") || normalized.includes("annual")) return "年付订阅";
  if (normalized.includes("month")) return "月付订阅";
  if (normalized.includes("trial")) return "试用版";
  if (normalized.includes("pro")) return "Pro 订阅";
  return plan;
}

export function isBecomeOpcTrial(
  data: Pick<BecomeOpcStatus, "status" | "trialEnd"> | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!data) return false;
  if (data.status === "trialing") return true;
  if (!data.trialEnd) return false;
  const trialEndMs = Date.parse(data.trialEnd);
  return Number.isFinite(trialEndMs) && trialEndMs > nowMs;
}

export function describeBecomeOpcStatus(
  data: BecomeOpcStatus | undefined,
  nowMs: number = Date.now(),
): {
  label: string;
  tone: "success" | "info" | "warning" | "danger" | "neutral" | "accent";
} {
  if (!data || !data.connected) return { label: "未连接", tone: "neutral" };
  if (data.expired) return { label: "已过期", tone: "danger" };
  if (isBecomeOpcTrial(data, nowMs)) {
    return { label: "试用中", tone: "info" };
  }
  switch (data.status) {
    case "active":
      return { label: "已订阅", tone: "success" };
    case "canceling":
      return { label: "到期后取消", tone: "warning" };
    case "past_due":
      return { label: "待续费", tone: "warning" };
    default:
      return data.entitled
        ? { label: "已连接", tone: "success" }
        : { label: "未生效", tone: "warning" };
  }
}

export function formatBecomeOpcDate(iso: string | null): string {
  if (!iso) return "—";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ts));
}
