import { useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  History,
  KeyRound,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type { ExtensionAccountSlot, ExtensionDeliveryRecord } from "@trendpublish/contracts";
import {
  getPlatformMeta,
  PLATFORM_META_LIST,
  type PlatformCategory,
  type PlatformMeta,
} from "../../drivers/index.ts";
import { SettingsPanel } from "../../components/settings-panel.tsx";
import {
  Badge,
  BrandMark,
  Button,
  cn,
  EmptyBlock,
  formatRelativeTime,
} from "../../components/ui.tsx";
import { useExtensionState } from "../../hooks/use-extension-state.ts";

type PanelTab = "queue" | "platforms" | "history" | "settings";
type PlatformFilter = "all" | "ready" | PlatformCategory;

const PLATFORM_FILTER_TABS: ReadonlyArray<{ id: PlatformFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "ready", label: "已就绪" },
  { id: "content", label: "内容大站" },
  { id: "tech", label: "技术社区" },
  { id: "global", label: "垂类与海外" },
];

export function SidepanelApp() {
  const state = useExtensionState();
  const [tab, setTab] = useState<PanelTab>("queue");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [platformFilter, setPlatformFilter] = useState<PlatformFilter>("all");
  const [platformQuery, setPlatformQuery] = useState("");

  const slotsByPlatform = useMemo(() => {
    const map = new Map<string, ExtensionAccountSlot[]>();
    for (const slot of state.runtime.accountSlots) {
      const list = map.get(slot.platform) ?? [];
      list.push(slot);
      map.set(slot.platform, list);
    }
    return map;
  }, [state.runtime.accountSlots]);

  const readyPlatformCount = useMemo(
    () =>
      PLATFORM_META_LIST.filter(
        (platform) =>
          Boolean(state.runtime.platforms[platform.id]?.loggedIn) ||
          (slotsByPlatform.get(platform.id)?.length ?? 0) > 0,
      ).length,
    [state.runtime.platforms, slotsByPlatform],
  );

  const filteredPlatforms = useMemo(() => {
    const q = platformQuery.trim().toLowerCase();
    return PLATFORM_META_LIST.filter((platform) => {
      const hasPrimary = Boolean(state.runtime.platforms[platform.id]?.loggedIn);
      const hasSlots = (slotsByPlatform.get(platform.id)?.length ?? 0) > 0;
      if (platformFilter === "ready" && !hasPrimary && !hasSlots) return false;
      if (
        platformFilter !== "all" &&
        platformFilter !== "ready" &&
        platform.category !== platformFilter
      ) {
        return false;
      }
      if (q) {
        return (
          platform.name.toLowerCase().includes(q) ||
          platform.shortName.toLowerCase().includes(q) ||
          platform.id.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [platformFilter, platformQuery, state.runtime.platforms, slotsByPlatform]);

  const pendingCount = state.runtime.pendingDeliveries.length;
  const totalSlotsCount = state.runtime.accountSlots.length;
  const isConfigured = Boolean(state.settings.serverUrl && state.settings.pairingToken);
  const activeLoginMeta = state.runtime.activeLogin
    ? getPlatformMeta(state.runtime.activeLogin.platform)
    : undefined;

  const openExternal = (url: string) => {
    void chrome.tabs.create({ url });
  };

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--surface-chrome)] text-[var(--ink)]">
      {/* Sticky Header */}
      <header className="sticky top-0 z-10 border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandMark />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--ink)]">
                  TrendPublish
                </h1>
                {state.runtime.connected ? (
                  <Badge tone="success">
                    <Wifi className="size-3" />
                    已连接
                  </Badge>
                ) : (
                  <Badge tone={isConfigured ? "warning" : "neutral"}>
                    <WifiOff className="size-3" />
                    {isConfigured ? "离线" : "未配对"}
                  </Badge>
                )}
              </div>
              <p className="truncate text-[11px] text-[var(--muted)]">
                {state.runtime.nodeName
                  ? `${state.runtime.nodeName} · ${totalSlotsCount} 个隔离账号 · ${formatRelativeTime(state.runtime.lastSyncedAt)}`
                  : "官方多平台发布伴侣"}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isConfigured ? (
              <Button
                variant="ghost"
                size="sm"
                title="一键剪藏当前浏览网页推入 TrendPublish 数据源（供定时任务消费）"
                disabled={state.busyAction === "clip-page"}
                onClick={() => void state.clipCurrentPage({ target: "source" })}
              >
                <BookmarkPlus className="size-3.5" />
                剪藏入源
              </Button>
            ) : null}
            {state.settings.serverUrl ? (
              <Button
                variant="ghost"
                size="sm"
                title="打开 TrendPublish 控制台"
                onClick={() => openExternal(`${state.settings.serverUrl}/dashboard`)}
              >
                <ExternalLink className="size-3.5" />
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              disabled={!isConfigured || state.busyAction === "sync"}
              onClick={() => void state.syncNow()}
            >
              <RefreshCw
                className={cn("size-3.5", state.busyAction === "sync" && "animate-spin")}
              />
              同步
            </Button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav
          role="tablist"
          aria-label="发布伴侣导航"
          className="grid grid-cols-4 border-t border-[var(--border)] px-2"
        >
          {(
            [
              { id: "queue", label: "队列", count: pendingCount, icon: Send },
              {
                id: "platforms",
                label: "平台",
                count: `${readyPlatformCount}/${PLATFORM_META_LIST.length}`,
                icon: Layers,
              },
              { id: "history", label: "历史", count: state.history.length, icon: History },
              { id: "settings", label: "设置", icon: Settings },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(item.id)}
                className={cn(
                  "relative flex h-9 items-center justify-center gap-1 text-xs font-medium transition-colors",
                  active ? "text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink-2)]",
                )}
              >
                <Icon className="size-3.5" />
                <span>{item.label}</span>
                {"count" in item && item.count !== undefined ? (
                  <span className="text-[10px] font-normal text-[var(--muted)]">{item.count}</span>
                ) : null}
                {active ? (
                  <span className="absolute inset-x-2 bottom-0 h-0.5 bg-[var(--ink)]" />
                ) : null}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Active Guided Login Banner */}
      {state.runtime.activeLogin ? (
        <div className="border-b border-[var(--accent-border)] bg-[var(--accent-bg)] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--accent-strong)]">
              <KeyRound className="size-3.5 shrink-0 animate-pulse" />
              <span className="truncate">
                等待 {activeLoginMeta?.name ?? state.runtime.activeLogin.platform} 扫码登录…
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void state.cancelLogin()}>
              <X className="size-3" />
              取消
            </Button>
          </div>
          <p className="mt-0.5 text-[11px] leading-4 text-[var(--accent-strong)]">
            请在弹出的登录标签页中完成登录。成功后会自动加密存入本机保险库，并立即还原你原本的主浏览器会话。
          </p>
        </div>
      ) : null}

      {/* Active Execution Progress Bar */}
      {state.runtime.activeExecution ? (
        <div className="border-b border-[var(--accent-border)] bg-[var(--accent-bg)] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <strong className="truncate font-semibold text-[var(--accent-strong)]">
              正在同步：{state.runtime.activeExecution.title}
            </strong>
            <span className="shrink-0 font-mono text-[11px] text-[var(--accent-strong)]">
              {state.runtime.activeExecution.progress}%
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--accent-strong)]">
            {state.runtime.activeExecution.stepLabel}
          </p>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--accent-border)]">
            <div
              className="h-full bg-[var(--accent)] transition-all duration-300"
              style={{ width: `${state.runtime.activeExecution.progress}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* Notice Banner */}
      {state.bannerNotice ? (
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--success)]">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
            <span className="leading-5">{state.bannerNotice}</span>
          </div>
          <button
            type="button"
            className="text-[var(--muted)] hover:text-[var(--ink)]"
            onClick={() => state.setBannerNotice(null)}
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}

      {/* Error Banner */}
      {state.bannerError || (!state.runtime.connected && state.runtime.lastError) ? (
        <div className="flex items-start justify-between gap-2 border-b border-[var(--danger-border)] bg-[var(--danger-bg)] px-3.5 py-2 text-xs text-[var(--danger)]">
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
            <span className="leading-5">{state.bannerError ?? state.runtime.lastError}</span>
          </div>
          {state.bannerError ? (
            <button
              type="button"
              className="text-[var(--danger)]/70 hover:text-[var(--danger)]"
              onClick={() => state.setBannerError(null)}
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Main Content */}
      <main className="flex-1 p-3.5">
        {tab === "queue" ? (
          <div className="grid gap-3">
            {!isConfigured ? (
              <EmptyBlock
                title="先完成服务端配对"
                description="在 TrendPublish 后台「设置 → 连接 → 发布扩展与网关」新建官方浏览器扩展连接，然后到「设置」页填入服务地址与配对令牌。"
                action={
                  <Button variant="primary" size="sm" onClick={() => setTab("settings")}>
                    前往配对设置
                  </Button>
                }
              />
            ) : pendingCount === 0 ? (
              <EmptyBlock
                title="当前没有待同步任务"
                description="在 TrendPublish 中向知乎、掘金、小红书、B站、公众号网页版等 20 个扩展渠道发布后，任务会自动出现在这里。"
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={state.busyAction === "sync"}
                    onClick={() => void state.syncNow()}
                  >
                    <RefreshCw className="size-3.5" />
                    刷新队列
                  </Button>
                }
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--muted-strong)]">
                    待同步到草稿箱（{pendingCount}）
                  </span>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={
                      Boolean(state.runtime.activeExecution) || state.busyAction === "run-all"
                    }
                    onClick={() => void state.runAllPending()}
                  >
                    <Play className="size-3.5" />
                    全部推入草稿箱
                  </Button>
                </div>
                <div className="grid gap-2.5">
                  {state.runtime.pendingDeliveries.map((delivery) => (
                    <DeliveryCard
                      key={delivery.id}
                      delivery={delivery}
                      expanded={expandedId === delivery.id}
                      busy={
                        Boolean(state.runtime.activeExecution) ||
                        state.busyAction === `run:${delivery.id}`
                      }
                      onToggleExpand={() =>
                        setExpandedId((current) => (current === delivery.id ? null : delivery.id))
                      }
                      onRun={() => void state.runDelivery(delivery.id)}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : null}

        {tab === "platforms" ? (
          <div className="grid gap-3">
            {/* Security & Vault Summary Bar */}
            <div className="flex items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <ShieldCheck className="size-4 shrink-0 text-[var(--success)]" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--ink)]">
                    本地加密账号保险库 · {totalSlotsCount} 个隔离账号
                  </div>
                  <p className="text-[10px] text-[var(--muted)]">
                    Cookie 仅以 AES-GCM 加密存在本机，绝不上传服务端；发布前强制校验账号身份防串号。
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={state.busyAction === "check-all"}
                onClick={() => void state.checkPlatforms()}
              >
                <RefreshCw
                  className={cn("size-3.5", state.busyAction === "check-all" && "animate-spin")}
                />
                检测全部
              </Button>
            </div>

            {/* Search & Category Filter */}
            <div className="grid gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  type="search"
                  value={platformQuery}
                  onChange={(e) => setPlatformQuery(e.target.value)}
                  placeholder="搜索 20 个平台（如：知乎、B站、公众号、Medium）"
                  className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface)] pr-3 pl-8 text-xs text-[var(--ink)] outline-none placeholder:text-[var(--muted)] focus:border-[var(--ink)]"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {PLATFORM_FILTER_TABS.map((filter) => {
                  const active = platformFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      onClick={() => setPlatformFilter(filter.id)}
                      className={cn(
                        "rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                        active
                          ? "bg-[var(--ink)] text-white"
                          : "border border-[var(--border)] bg-[var(--surface)] text-[var(--muted-strong)] hover:text-[var(--ink)]",
                      )}
                    >
                      {filter.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Platform List */}
            {filteredPlatforms.length === 0 ? (
              <EmptyBlock
                title="没有匹配的平台"
                description="换个关键词，或切回「全部」查看全部 20 个已支持的发布平台。"
              />
            ) : (
              <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                {filteredPlatforms.map((platform) => (
                  <PlatformVaultCard
                    key={platform.id}
                    platform={platform}
                    session={state.runtime.platforms[platform.id]}
                    slots={slotsByPlatform.get(platform.id) ?? []}
                    busyAction={state.busyAction}
                    loginActive={Boolean(state.runtime.activeLogin)}
                    onCheck={() => void state.checkPlatforms(platform.id)}
                    onCaptureCurrent={() => void state.captureCurrentAccount(platform.id)}
                    onStartAdd={() => void state.startAddAccount(platform.id)}
                    onReloginSlot={(slotId) => void state.startReloginAccount(platform.id, slotId)}
                    onVerifySlot={(slotId) => void state.verifyAccountSlot(platform.id, slotId)}
                    onDeleteSlot={(slotId) => void state.deleteAccountSlot(slotId)}
                    onOpenExternal={openExternal}
                  />
                ))}
              </div>
            )}
          </div>
        ) : null}

        {tab === "history" ? (
          <div className="grid gap-3">
            {state.history.length === 0 ? (
              <EmptyBlock
                title="暂无同步历史"
                description="完成草稿同步后，这里会保留最近 100 条执行记录与直达草稿箱链接。"
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--muted-strong)]">
                    最近记录（{state.history.length}）
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => void state.clearHistory()}>
                    <Trash2 className="size-3.5" />
                    清空
                  </Button>
                </div>
                <div className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
                  {state.history.map((item) => {
                    const meta = getPlatformMeta(item.channel);
                    return (
                      <div key={item.id} className="grid gap-1.5 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              {item.status === "succeeded" ? (
                                <CheckCircle2 className="size-3.5 shrink-0 text-[var(--success)]" />
                              ) : (
                                <AlertCircle className="size-3.5 shrink-0 text-[var(--danger)]" />
                              )}
                              <strong className="truncate text-xs font-semibold text-[var(--ink)]">
                                {item.title}
                              </strong>
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              <Badge>{meta?.shortName ?? item.channel}</Badge>
                              <Badge tone={item.status === "succeeded" ? "success" : "danger"}>
                                {item.status === "succeeded" ? "草稿已写入" : "同步失败"}
                              </Badge>
                              {item.errorCode === "ACCOUNT_MISMATCH" ? (
                                <Badge tone="warning">防串号拦截</Badge>
                              ) : null}
                              <span className="flex items-center gap-0.5 text-[10px] text-[var(--muted)]">
                                <Clock className="size-2.5" />
                                {(item.durationMs / 1000).toFixed(1)}s ·{" "}
                                {formatRelativeTime(item.completedAt)}
                              </span>
                            </div>
                          </div>
                          {item.url ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openExternal(item.url!)}
                            >
                              <ExternalLink className="size-3" />
                              打开
                            </Button>
                          ) : null}
                        </div>
                        {item.message ? (
                          <p
                            className={cn(
                              "text-[11px] leading-4",
                              item.status === "failed"
                                ? "text-[var(--danger)]"
                                : "text-[var(--muted)]",
                            )}
                          >
                            {item.message}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        ) : null}

        {tab === "settings" ? (
          <SettingsPanel
            settings={state.settings}
            runtime={state.runtime}
            history={state.history}
            busyAction={state.busyAction}
            onSave={state.saveConfig}
            onTest={state.testConnection}
          />
        ) : null}
      </main>
    </div>
  );
}

function PlatformVaultCard({
  platform,
  session,
  slots,
  busyAction,
  loginActive,
  onCheck,
  onCaptureCurrent,
  onStartAdd,
  onReloginSlot,
  onVerifySlot,
  onDeleteSlot,
  onOpenExternal,
}: {
  platform: PlatformMeta;
  session?: { loggedIn: boolean; username?: string; checkedAt?: string };
  slots: ExtensionAccountSlot[];
  busyAction: string | null;
  loginActive: boolean;
  onCheck(): void;
  onCaptureCurrent(): void;
  onStartAdd(): void;
  onReloginSlot(slotId: string): void;
  onVerifySlot(slotId: string): void;
  onDeleteSlot(slotId: string): void;
  onOpenExternal(url: string): void;
}) {
  const checking = busyAction === `check:${platform.id}`;
  const capturing = busyAction === `capture:${platform.id}`;
  const adding = busyAction === `login:${platform.id}`;

  return (
    <div className="grid gap-2 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: platform.accentColor }}
            />
            <strong className="text-xs font-semibold text-[var(--ink)]">{platform.name}</strong>
            <Badge tone={session?.loggedIn ? "success" : "neutral"}>
              {session?.loggedIn ? `主会话 · ${session.username}` : "主会话未登录"}
            </Badge>
            {slots.length > 0 ? <Badge tone="accent">{slots.length} 隔离账号</Badge> : null}
          </div>
          <p className="mt-1 text-[11px] leading-4 text-[var(--muted)]">
            {platform.engineLabel} · {platform.description}
          </p>
        </div>
      </div>

      {/* Vault Account Slots */}
      {slots.length > 0 ? (
        <div className="grid gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-2">
          {slots.map((slot) => {
            const verifying = busyAction === `verify:${slot.slotId}`;
            const relogging = busyAction === `relogin:${slot.slotId}`;
            return (
              <div
                key={slot.slotId}
                className="flex items-center justify-between gap-2 rounded bg-[var(--surface)] px-2 py-1.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <UserCheck className="size-3 shrink-0 text-[var(--muted-strong)]" />
                    <span className="truncate text-[11px] font-medium text-[var(--ink)]">
                      {slot.label ?? slot.username}
                    </span>
                    <Badge tone={slot.status === "active" ? "success" : "warning"}>
                      {slot.status === "active" ? "有效" : "已过期"}
                    </Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-[var(--muted)]">
                    {slot.username}
                    {slot.platformUserId ? ` · ID:${slot.platformUserId.slice(0, 12)}` : ""}
                    {" · "}校验于 {formatRelativeTime(slot.lastVerifiedAt)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={verifying || loginActive}
                    onClick={() => onVerifySlot(slot.slotId)}
                  >
                    <RefreshCw className={cn("size-3", verifying && "animate-spin")} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={relogging || loginActive}
                    onClick={() => onReloginSlot(slot.slotId)}
                  >
                    重登
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title="移除槽位"
                    onClick={() => onDeleteSlot(slot.slotId)}
                  >
                    <Trash2 className="size-3" />
                  </Button>
                </div>
              </div>
            );
          })}

          {platform.highRiskMultiAccount && slots.length > 1 ? (
            <div className="flex items-start gap-1.5 rounded bg-[var(--warning-bg)] px-2 py-1.5 text-[10px] leading-4 text-[var(--warning)]">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" />
              <span>
                {platform.shortName}
                属于高风控平台：已启用发前账号 ID 防串号校验；若进行大规模矩阵运营，建议配合独立
                Chrome Profile 配对多扩展节点以彻底隔离浏览器指纹。
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[10px] text-[var(--muted)]">
          检测于 {formatRelativeTime(session?.checkedAt)}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" disabled={checking} onClick={onCheck}>
            <RefreshCw className={cn("size-3", checking && "animate-spin")} />
            检测
          </Button>
          {session?.loggedIn ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={capturing || loginActive}
              onClick={onCaptureCurrent}
            >
              <UserPlus className="size-3" />
              导入当前
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            disabled={adding || loginActive}
            onClick={onStartAdd}
          >
            <Plus className="size-3" />
            添加账号
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              onOpenExternal(session?.loggedIn ? platform.draftBoxUrl : platform.loginUrl)
            }
          >
            <ExternalLink className="size-3" />
            {session?.loggedIn ? "草稿箱" : "官网"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function DeliveryCard({
  delivery,
  expanded,
  busy,
  onToggleExpand,
  onRun,
}: {
  delivery: ExtensionDeliveryRecord;
  expanded: boolean;
  busy: boolean;
  onToggleExpand(): void;
  onRun(): void;
}) {
  const meta = getPlatformMeta(delivery.channel);
  const targetAccount = delivery.payload.targetAccount;
  return (
    <article className="grid gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className="size-2 shrink-0 rounded-full"
              style={{ backgroundColor: meta?.accentColor ?? "#111827" }}
            />
            <Badge>{meta?.name ?? delivery.channel}</Badge>
            <Badge tone="accent">{delivery.payload.draftOnly ? "草稿优先" : "发布"}</Badge>
            {targetAccount?.username || targetAccount?.slotId ? (
              <Badge tone="success">
                <UserCheck className="size-2.5" />
                {targetAccount.username ?? targetAccount.slotId}
              </Badge>
            ) : null}
            {delivery.payload.assets.length > 0 ? (
              <Badge tone="neutral">{delivery.payload.assets.length} 张图</Badge>
            ) : null}
          </div>
          <h3 className="mt-1.5 text-xs font-semibold leading-5 text-[var(--ink)]">
            {delivery.payload.title}
          </h3>
          {delivery.payload.digest ? (
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-[var(--muted)]">
              {delivery.payload.digest}
            </p>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--surface-2)] p-2.5 font-mono text-[11px] leading-5 text-[var(--ink-2)]">
          {delivery.payload.content}
        </pre>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] pt-2">
        <Button variant="ghost" size="sm" onClick={onToggleExpand}>
          {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          {expanded ? "收起预览" : "预览正文"}
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={onRun}>
          <Send className="size-3" />
          同步到草稿箱
        </Button>
      </div>
    </article>
  );
}
