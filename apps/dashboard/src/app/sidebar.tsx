import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Sparkles, X } from "lucide-react";
import { motion } from "motion/react";
import { Badge } from "#components/ui/badge.tsx";
import { BrandMark } from "#components/ui/brand-mark.tsx";
import { IconButton } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";
import {
  describeBecomeOpcStatus,
  formatBecomeOpcPlan,
  useBecomeOpcStatus,
} from "#platform/api/becomeopc.ts";
import { navDomains, type NavItem } from "./navigation.ts";

export function ProductSidebar({
  activeItem,
  collapsed,
  open,
  onClose,
  onSelect,
}: {
  activeItem: NavItem;
  collapsed: boolean;
  open: boolean;
  onClose(): void;
  onSelect(): void;
}) {
  const navigate = useNavigate();
  const { data: becomeOpc } = useBecomeOpcStatus();
  const becomeOpcStatus = describeBecomeOpcStatus(becomeOpc);
  return (
    <aside
      aria-label="工作台导航"
      className={cn(
        "fixed inset-y-0 left-0 z-40 flex w-[268px] max-w-[calc(100vw-20px)] flex-none -translate-x-full flex-col overflow-hidden border-r border-[rgba(17,24,39,0.085)] bg-[var(--surface)] shadow-xl transition-[transform,width] duration-[var(--duration-base)] ease-[var(--ease-out)]",
        "lg:static lg:z-auto lg:h-full lg:translate-x-0 lg:rounded-[var(--radius-lg)] lg:border lg:border-[rgba(17,24,39,0.085)] lg:shadow-[0_1px_2px_rgba(17,24,39,0.045),0_3px_10px_-2px_rgba(17,24,39,0.04)]",
        collapsed ? "lg:w-[72px]" : "lg:w-[228px]",
        open && "translate-x-0",
      )}
    >
      <div className="flex h-full min-h-0 flex-col">
        <div
          className={cn(
            "flex h-[56px] shrink-0 items-center gap-2 border-b border-[color-mix(in_srgb,var(--border)_75%,transparent)] px-3",
            collapsed && "lg:justify-center lg:px-2",
          )}
        >
          <button
            type="button"
            className={cn(
              "flex min-w-0 flex-1 items-center gap-2.5 rounded-[var(--radius-sm)] px-1.5 py-1 text-left transition-colors duration-[var(--duration-fast)] hover:bg-[var(--overlay)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
              collapsed && "lg:flex-none lg:px-1",
            )}
            onClick={() => {
              onSelect();
              void navigate({ to: "/workspace" });
            }}
          >
            <BrandMark className="size-8 shrink-0" />
            <span className={cn("min-w-0", collapsed && "lg:hidden")}>
              <span className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--muted)]">
                TrendPublish
              </span>
              <span className="mt-0.5 block truncate text-sm font-semibold leading-tight tracking-[var(--tracking-heading)] text-[var(--ink)]">
                内容工作台
              </span>
            </span>
          </button>
          <IconButton
            label="关闭导航"
            variant="ghost"
            className="size-8 min-h-0 lg:hidden"
            onClick={onClose}
          >
            <X className="size-4" />
          </IconButton>
        </div>

        <nav
          aria-label="工作台入口"
          className={cn(
            "scrollbar-stable min-h-0 flex-1 overflow-y-auto px-2.5 py-3",
            collapsed && "lg:px-2",
          )}
        >
          <div className="grid gap-3.5">
            {navDomains.map((domain) => (
              <section key={domain.id} className="grid gap-0.5">
                <div
                  className={cn(
                    "mb-1 px-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--muted)]",
                    collapsed && "lg:sr-only",
                  )}
                >
                  {domain.label}
                </div>
                {domain.items.map((item) => {
                  const Icon = item.icon;
                  const active = item.to === activeItem.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={onSelect}
                      aria-current={active ? "page" : undefined}
                      title={collapsed ? item.label : undefined}
                      className={cn(
                        "relative flex h-[34px] items-center gap-2.5 rounded-[8px] px-2.5 text-sm transition-[color,background-color,transform] duration-[var(--duration-fast)] ease-[var(--ease-out)] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
                        collapsed && "lg:mx-auto lg:size-9 lg:justify-center lg:px-0",
                        active
                          ? "font-medium text-[var(--ink)]"
                          : "text-[var(--muted-strong)] hover:bg-[var(--overlay)] hover:text-[var(--ink)]",
                      )}
                    >
                      {active && !collapsed && (
                        <motion.span
                          layoutId="nav-active-bg"
                          aria-hidden
                          className="absolute inset-0 rounded-[8px] bg-[rgba(17,24,39,0.06)] shadow-[inset_0_0_0_0.5px_rgba(17,24,39,0.05)]"
                          transition={{ type: "spring", stiffness: 440, damping: 36 }}
                        />
                      )}
                      {active && collapsed && (
                        <span className="absolute inset-0 rounded-[8px] bg-[rgba(17,24,39,0.06)] shadow-[inset_0_0_0_0.5px_rgba(17,24,39,0.05)]" />
                      )}
                      <Icon className="relative z-[1] size-4 shrink-0" />
                      <span className={cn("relative z-[1] truncate", collapsed && "lg:hidden")}>
                        {item.label}
                      </span>
                    </Link>
                  );
                })}
              </section>
            ))}
          </div>
        </nav>

        <div
          className={cn(
            "shrink-0 border-t border-[color-mix(in_srgb,var(--border)_75%,transparent)] p-2.5",
            collapsed && "lg:p-2",
          )}
        >
          <Link
            to="/connections"
            search={{ page: 1 }}
            onClick={onSelect}
            title={collapsed ? `BecomeOPC 订阅（${becomeOpcStatus.label}）` : undefined}
            className={cn(
              "group relative flex items-center gap-2.5 rounded-[var(--radius-sm)] border transition-colors duration-[var(--duration-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
              becomeOpc?.entitled
                ? "border-[var(--border)] bg-[var(--surface-2)] hover:bg-[var(--surface-3)]"
                : "border-[var(--accent-border)] bg-[var(--accent-bg)] hover:bg-[color-mix(in_srgb,var(--accent-bg)_80%,var(--surface))]",
              collapsed ? "lg:mx-auto lg:size-9 lg:justify-center lg:px-0" : "px-2.5 py-2",
            )}
          >
            <span className="relative flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-[var(--surface)] text-[var(--accent)] shadow-[var(--shadow-xs)]">
              <Sparkles className="size-3.5" aria-hidden />
              {collapsed ? (
                <span
                  aria-hidden
                  className={cn(
                    "absolute -top-0.5 -right-0.5 size-2 rounded-full ring-2 ring-[var(--surface-chrome)]",
                    becomeOpc?.entitled
                      ? "bg-[var(--success)]"
                      : becomeOpc?.expired
                        ? "bg-[var(--danger)]"
                        : "bg-[var(--accent)]",
                  )}
                />
              ) : null}
            </span>
            <span className={cn("min-w-0 flex-1", collapsed && "lg:hidden")}>
              <span className="flex items-center gap-1.5">
                <span className="truncate text-xs font-semibold text-[var(--ink)]">BecomeOPC</span>
                <Badge
                  tone={becomeOpc?.connected ? becomeOpcStatus.tone : "accent"}
                  className="min-h-4 px-1 text-[10px]"
                >
                  {becomeOpc?.connected ? becomeOpcStatus.label : "去订阅"}
                </Badge>
              </span>
              <span className="mt-0.5 block truncate text-[11px] text-[var(--muted-strong)]">
                {becomeOpc?.entitled
                  ? `${formatBecomeOpcPlan(becomeOpc.plan)} · 托管 Relay`
                  : becomeOpc?.expired
                    ? "订阅已过期 · 点击续费"
                    : "订阅托管微信 Relay"}
              </span>
            </span>
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 text-[var(--muted)] transition-transform duration-[var(--duration-fast)] group-hover:translate-x-0.5",
                collapsed && "lg:hidden",
              )}
              aria-hidden
            />
          </Link>
        </div>
      </div>
    </aside>
  );
}
