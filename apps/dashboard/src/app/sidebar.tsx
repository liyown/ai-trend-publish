import { Link, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { motion } from "motion/react";
import { BrandMark } from "#components/ui/brand-mark.tsx";
import { IconButton } from "#components/ui/button.tsx";
import { cn } from "#lib/utils.ts";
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
  return (
    <aside
      aria-label="工作台导航"
      className={cn(
        "fixed inset-y-0 left-0 z-40 flex w-[268px] max-w-[calc(100vw-20px)] flex-none -translate-x-full flex-col overflow-hidden border-r border-[var(--border)] bg-[var(--surface-chrome)] shadow-xl transition-[transform,width] duration-[var(--duration-base)] ease-[var(--ease-out)]",
        "lg:static lg:z-auto lg:h-full lg:translate-x-0 lg:rounded-[var(--radius-lg)] lg:border lg:border-[var(--border)] lg:shadow-[var(--shadow-sm)]",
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
                        "relative flex h-[34px] items-center gap-2.5 rounded-[var(--radius-sm)] px-2 text-sm transition-colors duration-[var(--duration-fast)] ease-[var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]",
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
                          className="absolute inset-0 rounded-[var(--radius-sm)] bg-[var(--surface-3)]"
                          transition={{ type: "spring", stiffness: 420, damping: 34 }}
                        />
                      )}
                      {active && collapsed && (
                        <span className="absolute inset-0 rounded-[var(--radius-sm)] bg-[var(--surface-3)]" />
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
      </div>
    </aside>
  );
}
