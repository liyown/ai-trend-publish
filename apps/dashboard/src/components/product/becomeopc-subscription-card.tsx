import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, Link2, RefreshCw, Sparkles, Unlink } from "lucide-react";
import {
  becomeOpcKey,
  describeBecomeOpcStatus,
  disconnectBecomeOpc,
  formatBecomeOpcDate,
  formatBecomeOpcPlan,
  getBecomeOpcOAuthStatus,
  isBecomeOpcTrial,
  startBecomeOpcOAuth,
  syncBecomeOpcSubscription,
  useBecomeOpcStatus,
} from "#platform/api/becomeopc.ts";
import { Badge } from "#components/ui/badge.tsx";
import { Button, buttonVariants } from "#components/ui/button.tsx";
import { notifications } from "#components/product/notifications.ts";
import { cn } from "#lib/utils.ts";

const OAUTH_POLL_INTERVAL_MS = 1200;

export function BecomeOpcSubscriptionCard() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useBecomeOpcStatus();
  const [oauthState, setOauthState] = useState<string | null>(null);
  const [oauthAuthorizeUrl, setOauthAuthorizeUrl] = useState<string | null>(null);
  const [notEntitledMessage, setNotEntitledMessage] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setOauthState(null);
    setOauthAuthorizeUrl(null);
  };

  useEffect(() => stopPolling, []);

  useEffect(() => {
    if (!oauthState) return;
    const poll = async () => {
      try {
        const result = await getBecomeOpcOAuthStatus(oauthState);
        if (result.status === "pending") return;
        stopPolling();
        if (result.status === "completed") {
          setNotEntitledMessage(null);
          await queryClient.invalidateQueries({ queryKey: becomeOpcKey() });
          await queryClient.invalidateQueries({ queryKey: ["connections"] });
          notifications.success(
            result.synced
              ? `已连接 BecomeOPC，并同步 ${result.synced} 个微信 Relay 连接`
              : "已连接 BecomeOPC 订阅",
          );
          return;
        }
        if (result.status === "not_entitled") {
          setNotEntitledMessage(
            result.error ?? "当前 BecomeOPC 账户尚未订阅 TrendPublish，请先前往订阅或开始试用。",
          );
          notifications.info("已登录 BecomeOPC，当前账户尚未订阅 TrendPublish");
          return;
        }
        notifications.error("连接 BecomeOPC 失败", result.error ?? "登录会话已结束");
      } catch (error) {
        stopPolling();
        notifications.error("检查 BecomeOPC 登录状态失败", error);
      }
    };
    pollTimerRef.current = setInterval(() => void poll(), OAUTH_POLL_INTERVAL_MS);
    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [oauthState, queryClient]);

  const startLogin = useMutation({
    mutationFn: startBecomeOpcOAuth,
    onSuccess: ({ state, authorizeUrl }) => {
      setNotEntitledMessage(null);
      setOauthState(state);
      setOauthAuthorizeUrl(authorizeUrl);
      const popup = window.open(authorizeUrl, "_blank");
      if (popup) {
        popup.opener = null;
        notifications.info("已打开 BecomeOPC 授权页面，完成登录后将自动同步");
      } else {
        notifications.info("浏览器拦截了弹窗，请点击「打开授权页」手动完成登录");
      }
    },
    onError: (error) => notifications.error("发起 BecomeOPC 连接失败", error),
  });

  const syncMutation = useMutation({
    mutationFn: syncBecomeOpcSubscription,
    onSuccess: async (result) => {
      setNotEntitledMessage(null);
      await queryClient.invalidateQueries({ queryKey: becomeOpcKey() });
      notifications.success(
        result.synced
          ? `订阅状态已刷新，并同步 ${result.synced} 个微信 Relay 连接`
          : "BecomeOPC 订阅状态已刷新",
      );
    },
    onError: (error) => notifications.error("刷新 BecomeOPC 订阅失败", error),
  });

  const disconnectMutation = useMutation({
    mutationFn: disconnectBecomeOpc,
    onSuccess: async () => {
      setConfirmDisconnect(false);
      setNotEntitledMessage(null);
      await queryClient.invalidateQueries({ queryKey: becomeOpcKey() });
      notifications.success("已断开本地 BecomeOPC 订阅凭证");
    },
    onError: (error) => notifications.error("断开 BecomeOPC 连接失败", error),
  });

  const statusMeta = describeBecomeOpcStatus(data);
  const subscribeUrl = data?.urls.subscribe ?? "https://becomeopc.com/trendpublish/zh#pricing";
  const manageUrl =
    data?.urls.manage ?? "https://becomeopc.com/dashboard?product=trendpublish&lang=zh";
  const waitingOAuth = Boolean(oauthState);
  const inTrial = isBecomeOpcTrial(data);
  const renewalTarget =
    (inTrial ? data?.trialEnd : null) ?? data?.periodEnd ?? data?.expiresAt ?? null;

  return (
    <section
      aria-label="BecomeOPC 订阅与托管 Relay"
      className="grid gap-3.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--accent-border)] bg-[var(--accent-bg)] text-[var(--accent)]">
            <Sparkles className="size-4" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-[var(--ink)]">
                BecomeOPC 订阅 · 托管微信 Relay
              </h2>
              <Badge tone={statusMeta.tone}>{isLoading ? "检查中…" : statusMeta.label}</Badge>
            </div>
            <p className="mt-1 text-xs leading-5 text-[var(--muted-strong)]">
              无需自备国内固定 IP 服务器，订阅后自动同步微信公众号托管 Relay 凭证并每 6
              小时自动续期。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {data?.connected ? (
            <>
              <a
                href={data.expired ? subscribeUrl : manageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({
                    variant: data.expired ? "primary" : "secondary",
                    size: "sm",
                  }),
                )}
              >
                {data.expired ? "前往 BecomeOPC 续费" : "管理订阅"}
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={syncMutation.isPending}
                onClick={() => syncMutation.mutate()}
              >
                {!syncMutation.isPending && <RefreshCw className="size-3.5" aria-hidden />}
                刷新同步
              </Button>
              {data.expired && data.canBrowserLogin ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  loading={startLogin.isPending || waitingOAuth}
                  onClick={() => startLogin.mutate()}
                >
                  {!startLogin.isPending && !waitingOAuth && (
                    <Link2 className="size-3.5" aria-hidden />
                  )}
                  {waitingOAuth ? "等待授权…" : "重新连接"}
                </Button>
              ) : null}
              {confirmDisconnect ? (
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="danger"
                    loading={disconnectMutation.isPending}
                    onClick={() => disconnectMutation.mutate()}
                  >
                    确认断开
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={disconnectMutation.isPending}
                    onClick={() => setConfirmDisconnect(false)}
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmDisconnect(true)}
                >
                  <Unlink className="size-3.5" aria-hidden />
                  断开
                </Button>
              )}
            </>
          ) : (
            <>
              <a
                href={subscribeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: "primary", size: "sm" }))}
              >
                前往 BecomeOPC 订阅
                <ExternalLink className="size-3.5" aria-hidden />
              </a>
              {data?.canBrowserLogin ? (
                waitingOAuth ? (
                  <div className="flex items-center gap-1.5">
                    {oauthAuthorizeUrl ? (
                      <a
                        href={oauthAuthorizeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
                      >
                        打开授权页
                        <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    ) : (
                      <Button type="button" size="sm" variant="secondary" loading>
                        等待浏览器授权…
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="ghost" onClick={stopPolling}>
                      取消
                    </Button>
                  </div>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    loading={startLogin.isPending}
                    onClick={() => startLogin.mutate()}
                  >
                    {!startLogin.isPending && <Link2 className="size-3.5" aria-hidden />}
                    连接 BecomeOPC 账号
                  </Button>
                )
              ) : (
                <span className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--muted-strong)]">
                  CLI 执行 trendpublish login 绑定
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {data?.connected ? (
        <div className="grid gap-2.5 sm:grid-cols-3">
          <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">当前套餐</div>
            <div className="mt-0.5 text-sm font-medium text-[var(--ink)]">
              {formatBecomeOpcPlan(data.plan)}
            </div>
          </div>
          <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">
              {inTrial ? "试用到期" : data.periodEnd ? "当前周期截止" : "本地凭证有效至"}
            </div>
            <div className="mt-0.5 text-sm font-medium tabular-nums text-[var(--ink)]">
              {formatBecomeOpcDate(renewalTarget)}
            </div>
          </div>
          <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2">
            <div className="text-[11px] text-[var(--muted)]">托管 Relay 地址</div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-xs font-medium text-[var(--ink)]">
              <span className="truncate font-mono">{data.managedRelayUrl}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-[var(--muted)]">
                已同步 {data.syncedRelayCount} 个
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {notEntitledMessage ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-3.5 py-2.5"
        >
          <div className="flex min-w-0 items-start gap-2.5 text-xs leading-5 text-[var(--ink)]">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[var(--warning)]" aria-hidden />
            <span>{notEntitledMessage}</span>
          </div>
          <a
            href={subscribeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "secondary", size: "sm" }))}
          >
            去购买 / 开始试用
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
      ) : null}
    </section>
  );
}
