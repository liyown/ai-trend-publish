import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  Command,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "./auth.tsx";
import { CommandMenu } from "./command-menu.tsx";
import { ProductSidebar } from "./sidebar.tsx";
import { notifications } from "#components/product/notifications.ts";
import { PublishingChannelHeader } from "#components/product/publishing-channel-header.tsx";
import { Button, IconButton } from "#components/ui/button.tsx";
import { SheetHost } from "#components/ui/sheet-host.tsx";
import { Skeleton } from "#components/ui/skeleton.tsx";
import { cn } from "../lib/utils.ts";
import type { ContentIdentity } from "#platform/api/types.ts";
import { useWorkspaceSnapshot } from "#platform/api/use-workspace-snapshot.ts";
import { formatErrorMessage, isUnauthorizedError } from "#platform/api/errors.ts";
import {
  activeNavigation,
  type DashboardRoute,
  type NavDomain,
  type NavItem,
} from "./navigation.ts";
import { OnboardingWizard } from "./onboarding/onboarding-wizard.tsx";
import { useOnboarding } from "./onboarding/use-onboarding.ts";

const SIDEBAR_COLLAPSED_KEY = "trendpublish.sidebar.collapsed";
const MIN_REFRESH_SPIN_MS = 420;

export function WorkspaceShell() {
  const { logout } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const [refreshing, setRefreshing] = useState(false);
  const [justRefreshed, setJustRefreshed] = useState(false);
  const refreshedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const navigate = useNavigate();
  const location = useRouterState({
    select: (state) => state.location,
  });
  const pathname = location.pathname;
  const { domain: activeDomain, item: activeItem } = activeNavigation(pathname);
  const snapshot = useWorkspaceSnapshot();
  const onboarding = useOnboarding();
  const queryClient = useQueryClient();
  const header = workspaceHeaderModel({
    activeDomain,
    activeItem,
    pathname,
    identities: snapshot.data?.identities ?? [],
  });
  const snapshotError = snapshot.error;
  const unauthorized = isUnauthorizedError(snapshotError);
  const publishingChannels = snapshot.data?.channelDefinitions ?? [];
  const locationSearch = location.search as Record<string, unknown>;
  const selectedPublishingChannel =
    publishingChannels.find((item) => item.id === locationSearch["channel"]) ??
    publishingChannels[0];
  const showPublishingChannels =
    pathname.startsWith("/publishing") && publishingChannels.length > 0;

  useEffect(() => {
    return () => {
      if (refreshedTimerRef.current) clearTimeout(refreshedTimerRef.current);
    };
  }, []);

  const selectPublishingChannel = (channel: string) => {
    if (activeItem.to === "/publishing/styles") {
      void navigate({ to: "/publishing/styles", search: { channel, page: 1 } });
      return;
    }
    if (activeItem.to === "/publishing/templates") {
      const definition = publishingChannels.find((item) => item.id === channel);
      const profiles = (snapshot.data?.publicationTypeProfiles ?? []).filter(
        (item) => item.channel === channel && item.layout,
      );
      const publicationType =
        profiles.find((item) => item.type === definition?.defaultPublicationType)?.type ??
        profiles[0]?.type;
      void navigate({
        to: "/publishing/templates",
        search: { channel, publicationType, page: 1 },
      });
      return;
    }
    void navigate({ to: "/publishing", search: { channel, page: 1 } });
  };

  const refreshWorkspace = useCallback(async () => {
    if (refreshing) return;
    if (refreshedTimerRef.current) clearTimeout(refreshedTimerRef.current);
    setJustRefreshed(false);
    setRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries(),
        new Promise((resolve) => setTimeout(resolve, MIN_REFRESH_SPIN_MS)),
      ]);
      setJustRefreshed(true);
      notifications.success("数据已刷新");
      refreshedTimerRef.current = setTimeout(() => setJustRefreshed(false), 1200);
    } catch (error) {
      notifications.error("刷新失败", error);
    } finally {
      setRefreshing(false);
    }
  }, [queryClient, refreshing]);

  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      writeSidebarCollapsed(next);
      return next;
    });
  };

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden text-[var(--ink)] lg:flex-row lg:gap-3 lg:p-3">
      <ProductSidebar
        activeItem={activeItem}
        collapsed={collapsed}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        onSelect={() => setNavOpen(false)}
      />

      {navOpen && (
        <button
          type="button"
          aria-label="关闭导航遮罩"
          className="fixed inset-0 z-30 bg-black/36 backdrop-blur-[2px] lg:hidden"
          onClick={() => setNavOpen(false)}
        />
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-2 lg:gap-3 lg:p-0">
        <WorkspaceTopBar
          header={header}
          collapsed={collapsed}
          refreshing={refreshing}
          justRefreshed={justRefreshed}
          onOpenNavigation={() => setNavOpen(true)}
          onToggleCollapsed={toggleCollapsed}
          onOpenCommand={() => setCommandOpen(true)}
          onRefresh={() => void refreshWorkspace()}
          onLogout={logout}
          channelNavigation={
            showPublishingChannels ? (
              <PublishingChannelHeader
                channels={publishingChannels}
                accounts={snapshot.data?.channelAccounts ?? []}
                value={selectedPublishingChannel?.id}
                onChange={selectPublishingChannel}
              />
            ) : undefined
          }
        />

        <SheetHost ariaLabel="主工作区内容" outletClassName="p-3 sm:p-5">
          <main className="mx-auto grid w-full min-w-0 gap-3">
            {snapshotError && (
              <WorkspaceStatusBanner
                error={snapshotError}
                unauthorized={unauthorized}
                refreshing={refreshing}
                onRefresh={() => void refreshWorkspace()}
                onLogout={logout}
              />
            )}
            <div className="motion-page">
              <Suspense fallback={<DashboardContentFallback activeItem={activeItem} />}>
                <Outlet />
              </Suspense>
            </div>
          </main>
          {onboarding.showWizard && (pathname === "/workspace" || pathname === "/") ? (
            <OnboardingWizard />
          ) : null}
        </SheetHost>
      </div>
      <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
    </div>
  );
}

function DashboardContentFallback({ activeItem }: { activeItem: NavItem }) {
  return (
    <section aria-busy="true" aria-label={`${activeItem.label}加载中`} className="grid gap-5">
      <div className="grid gap-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-8 w-[min(420px,70%)]" />
        <Skeleton className="h-4 w-[min(560px,82%)]" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)]">
        <Skeleton className="min-h-[260px]" />
        <div className="grid gap-4">
          <Skeleton className="h-32" />
          <Skeleton className="h-32" />
        </div>
      </div>
    </section>
  );
}

function WorkspaceTopBar({
  header,
  collapsed,
  refreshing,
  justRefreshed,
  onOpenNavigation,
  onToggleCollapsed,
  onOpenCommand,
  onRefresh,
  onLogout,
  channelNavigation,
}: {
  header: WorkspaceHeaderModel;
  collapsed: boolean;
  refreshing: boolean;
  justRefreshed: boolean;
  onOpenNavigation: () => void;
  onToggleCollapsed: () => void;
  onOpenCommand: () => void;
  onRefresh: () => void;
  onLogout: () => void;
  channelNavigation?: ReactNode;
}) {
  return (
    <header className="flex-none overflow-hidden rounded-[var(--radius)] border border-[rgba(17,24,39,0.085)] bg-[rgba(255,255,255,0.92)] shadow-[0_1px_2px_rgba(17,24,39,0.045),0_3px_10px_-2px_rgba(17,24,39,0.04)] backdrop-blur-md">
      <div className="flex min-h-[54px] items-center justify-between gap-3 px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconButton
            label="打开导航"
            variant="ghost"
            className="size-8 min-h-0 lg:hidden"
            onClick={onOpenNavigation}
          >
            <Menu className="size-4" />
          </IconButton>
          <IconButton
            label={collapsed ? "展开侧栏" : "收起侧栏"}
            variant="ghost"
            className="hidden size-8 min-h-0 lg:inline-flex"
            onClick={onToggleCollapsed}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" />
            ) : (
              <PanelLeftClose className="size-4" />
            )}
          </IconButton>
          <span className="hidden h-4 w-px shrink-0 bg-[var(--border)] lg:block" aria-hidden />
          <div className="min-w-0">
            <WorkspaceBreadcrumbs breadcrumbs={header.breadcrumbs} />
            <div className="mt-0.5 flex min-w-0 items-baseline gap-2.5">
              <h1 className="truncate text-[15px] font-semibold leading-5 tracking-[var(--tracking-heading)] text-[var(--ink)]">
                {header.title}
              </h1>
              <p className="hidden truncate text-xs text-[var(--muted)] md:block">
                {header.detail}
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="sm"
            variant="secondary"
            className="hidden min-w-[144px] justify-start border-[rgba(17,24,39,0.08)] bg-[rgba(17,24,39,0.035)] text-[var(--muted-strong)] shadow-none hover:border-[rgba(17,24,39,0.13)] hover:bg-[rgba(17,24,39,0.06)] md:inline-flex"
            onClick={onOpenCommand}
          >
            <Command className="size-3.5" />
            快速跳转
            <span className="ml-auto rounded-[5px] border border-[rgba(17,24,39,0.10)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] leading-none text-[var(--muted)] shadow-[0_1px_0_rgba(17,24,39,0.07)]">
              ⌘K
            </span>
          </Button>
          <IconButton
            label={refreshing ? "正在刷新数据" : "刷新数据"}
            variant="ghost"
            className="size-8 min-h-0"
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            onClick={onRefresh}
          >
            {justRefreshed && !refreshing ? (
              <Check className="size-4 text-[var(--success)]" />
            ) : (
              <RefreshCw className={cn("size-4", refreshing && "animate-spin text-[var(--ink)]")} />
            )}
          </IconButton>
          <IconButton
            label="退出工作台"
            variant="ghost"
            className="size-8 min-h-0"
            onClick={onLogout}
          >
            <LogOut className="size-4" />
          </IconButton>
        </div>
      </div>
      {channelNavigation}
    </header>
  );
}

type WorkspaceHeaderCrumb = {
  label: string;
  to?: DashboardRoute;
};

type WorkspaceHeaderModel = {
  breadcrumbs: WorkspaceHeaderCrumb[];
  title: string;
  detail: string;
};

function WorkspaceBreadcrumbs({ breadcrumbs }: { breadcrumbs: WorkspaceHeaderCrumb[] }) {
  return (
    <nav
      aria-label="当前位置"
      className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium text-[var(--muted)]"
    >
      {breadcrumbs.map((crumb, index) => {
        const isLast = index === breadcrumbs.length - 1;
        return (
          <span key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1.5">
            {crumb.to && !isLast ? (
              <Link
                to={crumb.to}
                className="truncate rounded-[6px] transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              >
                {crumb.label}
              </Link>
            ) : (
              <span
                aria-current={isLast ? "page" : undefined}
                className={cn("truncate", isLast && "text-[var(--muted-strong)]")}
              >
                {crumb.label}
              </span>
            )}
            {!isLast && <ChevronRight className="size-3.5 shrink-0" />}
          </span>
        );
      })}
    </nav>
  );
}

function workspaceHeaderModel({
  activeDomain,
  activeItem,
  pathname,
  identities,
}: {
  activeDomain: NavDomain;
  activeItem: NavItem;
  pathname: string;
  identities: ContentIdentity[];
}): WorkspaceHeaderModel {
  const breadcrumbs: WorkspaceHeaderCrumb[] = [
    { label: activeDomain.label, to: activeDomain.items[0]?.to },
    { label: activeItem.label },
  ];
  const identityId = identityIdFromPath(pathname);

  if (pathname === "/content-plans/new" || /^\/content-plans\/[^/]+\/edit$/.test(pathname)) {
    const creating = pathname === "/content-plans/new";
    return {
      breadcrumbs: [
        { label: activeDomain.label, to: activeDomain.items[0]?.to },
        { label: activeItem.label, to: activeItem.to },
        { label: creating ? "新建" : "编辑" },
      ],
      title: creating ? "新建内容方案" : "编辑内容方案",
      detail: "配置 ReAct 策略、身份、授权工具与发布账号。",
    };
  }

  if (/^\/publishing\/templates\/sessions\/[^/]+$/.test(pathname)) {
    return {
      breadcrumbs: [
        { label: activeDomain.label, to: activeDomain.items[0]?.to },
        { label: activeItem.label, to: activeItem.to },
        { label: "制作会话" },
      ],
      title: "模板制作",
      detail: "左侧持续对话，右侧比较候选并生成真实内容预览。",
    };
  }

  if (activeItem.to === "/identities" && identityId) {
    const identity = identities.find((item) => item.id === identityId);
    const identityName = identity?.name || "身份详情";
    return {
      breadcrumbs: [
        { label: activeDomain.label, to: activeDomain.items[0]?.to },
        { label: activeItem.label, to: activeItem.to },
        { label: identityName },
      ],
      title: identityName,
      detail: "内容身份详情",
    };
  }

  return {
    breadcrumbs,
    title: activeItem.label,
    detail: activeItem.detail,
  };
}

function identityIdFromPath(pathname: string) {
  const match = pathname.match(/^\/identities\/([^/?#]+)/);
  if (!match?.[1]) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function WorkspaceStatusBanner({
  error,
  unauthorized,
  refreshing,
  onRefresh,
  onLogout,
}: {
  error: unknown;
  unauthorized: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onLogout: () => void;
}) {
  return (
    <section className="rounded-[var(--radius)] border border-[var(--warning-border)] bg-[var(--warning-bg)] px-4 py-3">
      <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-7 shrink-0 place-items-center text-[var(--warning)]">
            <AlertTriangle className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm text-[var(--ink)]">
              <strong className="font-semibold">
                {unauthorized ? "访问凭证需要更新" : "工作台数据暂时不可用"}
              </strong>
              <span className="ml-2 text-[var(--muted-strong)]">
                {unauthorized
                  ? "当前访问凭证已失效或权限不足。请重新进入工作台。"
                  : formatErrorMessage(error)}
              </span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
          <Button type="button" variant="secondary" loading={refreshing} onClick={onRefresh}>
            {!refreshing && <RefreshCw className="size-4" />}
            重试
          </Button>
          {unauthorized && (
            <Button type="button" variant="primary" onClick={onLogout}>
              <LogOut className="size-4" />
              重新进入
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

function readSidebarCollapsed() {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
}

function writeSidebarCollapsed(value: boolean) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(value));
}
