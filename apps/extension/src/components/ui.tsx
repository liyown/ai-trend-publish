import type { ButtonHTMLAttributes, ReactNode } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: Array<string | false | null | undefined>): string {
  return twMerge(clsx(inputs));
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
}) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus)] disabled:pointer-events-none disabled:opacity-50",
        size === "sm" ? "h-7 px-2.5 text-xs" : "h-9 px-3 text-xs",
        variant === "primary" && "bg-[var(--ink)] text-white hover:bg-[var(--ink-2)]",
        variant === "secondary" &&
          "border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:bg-[var(--surface-2)]",
        variant === "ghost" &&
          "text-[var(--muted-strong)] hover:bg-[var(--overlay)] hover:text-[var(--ink)]",
        variant === "danger" &&
          "border border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)] hover:opacity-90",
        className,
      )}
      {...props}
    />
  );
}

export function Badge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "neutral" | "success" | "warning" | "danger" | "accent" | "info";
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[var(--radius-xs)] border px-1.5 py-0.5 text-[11px] font-medium leading-4",
        tone === "neutral" &&
          "border-[var(--border)] bg-[var(--surface-2)] text-[var(--muted-strong)]",
        tone === "success" &&
          "border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success)]",
        tone === "warning" &&
          "border-[var(--warning-border)] bg-[var(--warning-bg)] text-[var(--warning)]",
        tone === "danger" &&
          "border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger)]",
        tone === "accent" &&
          "border-[var(--accent-border)] bg-[var(--accent-bg)] text-[var(--accent-strong)]",
        tone === "info" && "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info)]",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function EmptyBlock({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-2 rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] bg-[var(--surface)] px-5 py-9 text-center">
      <p className="text-sm font-medium text-[var(--ink)]">{title}</p>
      <p className="max-w-xs text-xs leading-5 text-[var(--muted)]">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function BrandMark() {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-[var(--ink)] text-white shadow-xs">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="3" y="3.5" width="10" height="2.2" rx="1" fill="currentColor" />
        <rect x="6.9" y="5.2" width="2.2" height="7.3" rx="1" fill="currentColor" />
        <circle cx="11.6" cy="11.1" r="1.6" fill="#e85f35" />
      </svg>
    </span>
  );
}

export function formatRelativeTime(iso?: string): string {
  if (!iso) return "从未";
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 10) return "刚刚";
  if (diffSec < 60) return `${diffSec} 秒前`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  return new Date(iso).toLocaleString();
}
