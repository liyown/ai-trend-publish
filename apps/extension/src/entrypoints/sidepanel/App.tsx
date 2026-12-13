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
  Sparkles,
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
import { t, type MessageKey } from "../../i18n/index.ts";
import { ensureActiveTabOriginPermission } from "../../lib/permissions.ts";

type PanelTab = "queue" | "platforms" | "history" | "settings";
type PlatformFilter = "all" | "ready" | PlatformCategory;

const PLATFORM_FILTER_TABS: ReadonlyArray<{ id: PlatformFilter; labelKey: MessageKey }> = [
  { id: "all", labelKey: "sp.filter.all" },
  { id: "ready", labelKey: "sp.filter.ready" },
  { id: "content", labelKey: "sp.filter.content" },
  { id: "tech", labelKey: "sp.filter.tech" },
  { id: "global", labelKey: "sp.filter.global" },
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

  const handleClipCurrentPage = async () => {
    state.setBannerError(null);
    state.setBannerNotice(null);
    const permission = await ensureActiveTabOriginPermission();
    if (!permission.ok) {
      state.setBannerError(permission.error ?? t("sp.clip.noPermission"));
      return;
    }
    await state.clipCurrentPage({ target: "source" });
  };

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--surface-chrome)] text-[var(--ink)]">
      {/* Sticky Frosted Header */}
      <header className="sticky top-0 z-10 border-b border-[rgba(17,24,39,0.08)] bg-[rgba(255,255,255,0.88)] backdrop-blur-md">
        <div className="flex items-center justify-between gap-2 px-3 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <BrandMark />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="shrink-0 text-[13.5px] font-semibold tracking-tight text-[var(--ink)]">
                  TrendPublish
                </h1>
                {state.runtime.connected ? (
                  <Badge tone="success">
                    <Wifi className="size-3" />
                    {t("sp.connected")}
                  </Badge>
                ) : (
                  <Badge tone={isConfigured ? "warning" : "neutral"}>
                    <WifiOff className="size-3" />
                    {isConfigured ? t("sp.offline") : t("sp.notPaired")}
                  </Badge>
                )}
              </div>
              <p className="truncate text-[11px] tabular-nums text-[var(--muted)]">
                {state.runtime.nodeName
                  ? t(totalSlotsCount === 1 ? "sp.subtitle.node.one" : "sp.subtitle.node.other", {
                      node: state.runtime.nodeName,
                      count: totalSlotsCount,
                      time: formatRelativeTime(state.runtime.lastSyncedAt),
                    })
                  : t("sp.subtitle.default")}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {isConfigured ? (
              <Button
                variant="ghost"
                size="sm"
                className="w-7 px-0"
                aria-label={t("sp.clip.aria")}
                title={t("sp.clip.title")}
                disabled={state.busyAction === "clip-page"}
                onClick={() => void handleClipCurrentPage()}
              >
                <BookmarkPlus className="size-3.5" />
              </Button>
            ) : null}
            {state.settings.serverUrl ? (
              <Button
                variant="ghost"
                size="sm"
                className="w-7 px-0"
                aria-label={t("sp.dashboard.aria")}
                title={t("sp.dashboard.title")}
                onClick={() => openExternal(`${state.settings.serverUrl}/dashboard`)}
              >
                <ExternalLink className="size-3.5" />
              </Button>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              className="px-2"
              disabled={!isConfigured || state.busyAction === "sync"}
              onClick={() => void state.syncNow()}
            >
              <RefreshCw
                className={cn("size-3.5", state.busyAction === "sync" && "animate-spin")}
              />
              {t("sp.sync")}
            </Button>
          </div>
        </div>

        {/* Navigation Segmented Tabs */}
        <div className="px-3 pb-2.5">
          <nav
            role="tablist"
            aria-label={t("sp.nav")}
            className="grid grid-cols-4 gap-0.5 rounded-[9px] bg-[rgba(17,24,39,0.055)] p-[3px] shadow-[inset_0_0.5px_1.5px_rgba(17,24,39,0.06)]"
          >
            {(
              [
                { id: "queue", label: t("sp.tab.queue"), count: pendingCount, icon: Send },
                {
                  id: "platforms",
                  label: t("sp.tab.platforms"),
                  count: `${readyPlatformCount}/${PLATFORM_META_LIST.length}`,
                  icon: Layers,
                },
                {
                  id: "history",
                  label: t("sp.tab.history"),
                  count: state.history.length,
                  icon: History,
                },
                { id: "settings", label: t("sp.tab.settings"), icon: Settings },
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
                    "relative flex h-[30px] min-w-0 cursor-pointer items-center justify-center gap-1 rounded-[6.5px] px-1 text-[11px] font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.975]",
                    active
                      ? "bg-[var(--surface)] font-semibold text-[var(--ink)] shadow-[0_1px_2.5px_rgba(17,24,39,0.10),0_0.5px_1px_rgba(17,24,39,0.06)]"
                      : "text-[var(--muted-strong)] hover:text-[var(--ink)]",
                  )}
                >
                  <Icon className="size-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {"count" in item && item.count !== undefined ? (
                    <span className="text-[10px] font-normal tabular-nums text-[var(--muted)]">
                      {item.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Active Guided Login Banner */}
      {state.runtime.activeLogin ? (
        <div className="border-b border-[var(--accent-border)] bg-[var(--accent-bg)] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-[var(--accent-strong)]">
              <KeyRound className="size-3.5 shrink-0 animate-pulse" />
              <span className="truncate">
                {t("sp.login.waiting", {
                  name: activeLoginMeta?.name ?? state.runtime.activeLogin.platform,
                })}
              </span>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void state.cancelLogin()}>
              <X className="size-3" />
              {t("sp.login.cancel")}
            </Button>
          </div>
          <p className="mt-0.5 text-[11px] leading-4 text-[var(--accent-strong)]">
            {t("sp.login.hint")}
          </p>
        </div>
      ) : null}

      {/* Active Execution Progress Bar */}
      {state.runtime.activeExecution ? (
        <div className="border-b border-[var(--accent-border)] bg-[var(--accent-bg)] px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <strong className="truncate font-semibold text-[var(--accent-strong)]">
              {t("sp.exec.syncing", { title: state.runtime.activeExecution.title })}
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
                title={t("sp.queue.pair.title")}
                description={t("sp.queue.pair.desc")}
                action={
                  <Button variant="primary" size="sm" onClick={() => setTab("settings")}>
                    {t("sp.queue.pair.action")}
                  </Button>
                }
              />
            ) : pendingCount === 0 && totalSlotsCount === 0 ? (
              <EmptyBlock
                title={t("sp.queue.import.title")}
                description={t("sp.queue.import.desc")}
                action={
                  <div className="flex flex-wrap justify-center gap-1.5">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={state.busyAction === "scan-import"}
                      onClick={() => void state.scanAndImportLoggedIn()}
                    >
                      <Sparkles className="size-3.5" />
                      {state.busyAction === "scan-import"
                        ? t("sp.queue.import.scanning")
                        : t("sp.queue.import.action")}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setTab("platforms")}>
                      {t("sp.queue.import.viewAll")}
                    </Button>
                  </div>
                }
              />
            ) : pendingCount === 0 ? (
              <EmptyBlock
                title={t("sp.queue.empty.title")}
                description={t("sp.queue.empty.desc")}
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={state.busyAction === "sync"}
                    onClick={() => void state.syncNow()}
                  >
                    <RefreshCw className="size-3.5" />
                    {t("sp.queue.empty.refresh")}
                  </Button>
                }
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--muted-strong)]">
                    {t("sp.queue.pendingTitle", { count: pendingCount })}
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
                    {t("sp.queue.runAll")}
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
            <div className="grid gap-2.5 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] p-3.5 shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
              <div className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[var(--success)]" />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-[var(--ink)]">
                    {t(totalSlotsCount === 1 ? "sp.vault.title.one" : "sp.vault.title.other", {
                      count: totalSlotsCount,
                    })}
                  </div>
                  <p className="mt-0.5 text-[10px] leading-4 text-[var(--muted)]">
                    {t("sp.vault.desc")}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  variant="primary"
                  size="sm"
                  disabled={
                    state.busyAction === "scan-import" ||
                    state.busyAction === "check-all" ||
                    Boolean(state.runtime.activeLogin)
                  }
                  onClick={() => void state.scanAndImportLoggedIn()}
                >
                  <Sparkles className="size-3.5" />
                  {state.busyAction === "scan-import"
                    ? t("sp.vault.scanning")
                    : t("sp.vault.importAll")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={state.busyAction === "check-all" || state.busyAction === "scan-import"}
                  onClick={() => void state.checkPlatforms()}
                >
                  <RefreshCw
                    className={cn("size-3.5", state.busyAction === "check-all" && "animate-spin")}
                  />
                  {t("sp.vault.checkOnly")}
                </Button>
              </div>
            </div>

            {/* Search & Category Filter */}
            <div className="grid gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--muted)]" />
                <input
                  type="search"
                  value={platformQuery}
                  onChange={(e) => setPlatformQuery(e.target.value)}
                  placeholder={t("sp.search.placeholder")}
                  className="h-8.5 w-full rounded-[8px] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] pr-3 pl-8 text-xs text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-[var(--muted)] hover:border-[rgba(17,24,39,0.22)] focus:border-[rgba(17,24,39,0.42)] focus:ring-[3px] focus:ring-[rgba(17,24,39,0.07)]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PLATFORM_FILTER_TABS.map((filter) => {
                  const active = platformFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      onClick={() => setPlatformFilter(filter.id)}
                      className={cn(
                        "cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 active:scale-[0.96]",
                        active
                          ? "bg-[var(--ink)] text-white shadow-[0_1px_2px_rgba(17,24,39,0.20)]"
                          : "border border-[rgba(17,24,39,0.10)] bg-[var(--surface)] text-[var(--muted-strong)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] hover:border-[rgba(17,24,39,0.18)] hover:text-[var(--ink)]",
                      )}
                    >
                      {t(filter.labelKey)}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Platform List */}
            {filteredPlatforms.length === 0 ? (
              <EmptyBlock
                title={t("sp.search.empty.title")}
                description={t("sp.search.empty.desc")}
              />
            ) : (
              <div className="divide-y divide-[rgba(17,24,39,0.065)] overflow-hidden rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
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
                title={t("sp.history.empty.title")}
                description={t("sp.history.empty.desc")}
              />
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[var(--muted-strong)]">
                    {t("sp.history.recent", { count: state.history.length })}
                  </span>
                  <Button variant="ghost" size="sm" onClick={() => void state.clearHistory()}>
                    <Trash2 className="size-3.5" />
                    {t("sp.history.clear")}
                  </Button>
                </div>
                <div className="divide-y divide-[rgba(17,24,39,0.065)] overflow-hidden rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-[var(--surface)] shadow-[0_1px_2px_rgba(17,24,39,0.04)]">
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
                                {item.status === "succeeded"
                                  ? t("sp.history.written")
                                  : t("sp.history.failed")}
                              </Badge>
                              {item.errorCode === "ACCOUNT_MISMATCH" ? (
                                <Badge tone="warning">{t("sp.history.mismatch")}</Badge>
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
                              {t("sp.history.open")}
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
            onPairWithTicket={state.exchangePairingTicket}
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
            {platform.tier === "experimental" ? (
              <Badge tone="warning">{t("sp.platform.tier.experimental")}</Badge>
            ) : null}
            <Badge tone={session?.loggedIn ? "success" : "neutral"}>
              {session?.loggedIn
                ? t("sp.platform.sessionOn", { username: session.username ?? "" })
                : t("sp.platform.sessionOff")}
            </Badge>
            {slots.length > 0 ? (
              <Badge tone="accent">
                {t(slots.length === 1 ? "sp.platform.slots.one" : "sp.platform.slots.other", {
                  count: slots.length,
                })}
              </Badge>
            ) : null}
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
                      {slot.status === "active" ? t("sp.slot.active") : t("sp.slot.expired")}
                    </Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-[var(--muted)]">
                    {slot.username}
                    {slot.platformUserId ? ` · ID:${slot.platformUserId.slice(0, 12)}` : ""}
                    {" · "}
                    {t("sp.slot.verifiedAt", { time: formatRelativeTime(slot.lastVerifiedAt) })}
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
                    {t("sp.slot.relogin")}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    title={t("sp.slot.remove")}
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
              <span>{t("sp.platform.highRisk", { name: platform.shortName })}</span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[10px] text-[var(--muted)]">
          {t("sp.platform.checkedAt", { time: formatRelativeTime(session?.checkedAt) })}
        </span>
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="ghost" size="sm" disabled={checking} onClick={onCheck}>
            <RefreshCw className={cn("size-3", checking && "animate-spin")} />
            {t("sp.platform.check")}
          </Button>
          {session?.loggedIn ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={capturing || loginActive}
              onClick={onCaptureCurrent}
            >
              <UserPlus className="size-3" />
              {t("sp.platform.importCurrent")}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            disabled={adding || loginActive}
            onClick={onStartAdd}
          >
            <Plus className="size-3" />
            {t("sp.platform.addAccount")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              onOpenExternal(session?.loggedIn ? platform.draftBoxUrl : platform.loginUrl)
            }
          >
            <ExternalLink className="size-3" />
            {session?.loggedIn ? t("sp.platform.draftBox") : t("sp.platform.website")}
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
            <Badge tone="accent">
              {delivery.payload.draftOnly ? t("sp.delivery.draftFirst") : t("sp.delivery.publish")}
            </Badge>
            {targetAccount?.username || targetAccount?.slotId ? (
              <Badge tone="success">
                <UserCheck className="size-2.5" />
                {targetAccount.username ?? targetAccount.slotId}
              </Badge>
            ) : null}
            {delivery.payload.assets.length > 0 ? (
              <Badge tone="neutral">
                {t(
                  delivery.payload.assets.length === 1
                    ? "sp.delivery.images.one"
                    : "sp.delivery.images.other",
                  { count: delivery.payload.assets.length },
                )}
              </Badge>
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
          {expanded ? t("sp.delivery.hidePreview") : t("sp.delivery.showPreview")}
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={onRun}>
          <Send className="size-3" />
          {t("sp.delivery.sync")}
        </Button>
      </div>
    </article>
  );
}
