import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { AppDialog } from "#components/product/app-dialog.tsx";
import { Input } from "#components/ui/input.tsx";
import { navItems } from "./navigation.ts";

export function CommandMenu({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase();
    return value
      ? navItems.filter((item) =>
          `${item.label}${item.description}${item.detail}`.toLowerCase().includes(value),
        )
      : navItems;
  }, [query]);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    globalThis.addEventListener("keydown", handler);
    return () => globalThis.removeEventListener("keydown", handler);
  }, [open, onOpenChange]);
  return (
    <AppDialog
      open={open}
      onOpenChange={onOpenChange}
      variant="dialog"
      title="快速跳转"
      description="搜索页面和配置入口。"
    >
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--muted)]" />
        <Input
          autoFocus
          className="pl-9"
          placeholder="搜索页面"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="mt-3 grid gap-1">
        {filtered.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.to}
              type="button"
              className="group flex min-h-12 cursor-pointer items-center gap-3 rounded-[9px] px-2.5 py-2 text-left transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-[rgba(17,24,39,0.048)] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)]"
              onClick={() => {
                onOpenChange(false);
                void navigate({ to: item.to });
              }}
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-[rgba(17,24,39,0.05)] text-[var(--muted-strong)] transition-[background-color,color,box-shadow] duration-150 group-hover:bg-[var(--surface)] group-hover:text-[var(--ink)] group-hover:shadow-[0_1px_2.5px_rgba(17,24,39,0.08)]">
                <Icon className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <strong className="block truncate text-sm font-medium text-[var(--ink)]">
                  {item.label}
                </strong>
                <span className="block truncate text-xs text-[var(--muted)]">{item.detail}</span>
              </span>
            </button>
          );
        })}
      </div>
    </AppDialog>
  );
}
