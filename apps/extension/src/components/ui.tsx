import type { ButtonHTMLAttributes, ReactNode } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { getIntlLocale, t } from "../i18n/index.ts";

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
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] font-medium transition-[background-color,border-color,color,transform,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.975] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(17,24,39,0.12)] focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-45",
        size === "sm" ? "h-7 px-2.5 text-xs" : "h-9 px-3 text-xs",
        variant === "primary" &&
          "bg-[var(--ink)] text-white shadow-[0_1px_2px_rgba(17,24,39,0.20),inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-[var(--ink-2)]",
        variant === "secondary" &&
          "border border-[rgba(17,24,39,0.11)] bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.04),inset_0_1px_0_rgba(255,255,255,0.85)] hover:border-[rgba(17,24,39,0.18)] hover:bg-[var(--surface-2)]",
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
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[var(--radius-xs)] border px-1.5 py-0.5 text-[11px] font-medium leading-4",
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

export function Switch({
  id,
  checked,
  onCheckedChange,
  disabled,
  ariaLabel,
  className,
}: {
  id?: string;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        "group relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-[background-color,box-shadow] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(232,95,53,0.24)] focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-45",
        checked
          ? "bg-[var(--accent)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.08),inset_0_1px_1.5px_rgba(0,0,0,0.08)] hover:bg-[color-mix(in_srgb,var(--accent)_93%,#000)]"
          : "bg-[rgba(120,120,128,0.22)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.06),inset_0_1px_1.5px_rgba(0,0,0,0.06)] hover:bg-[rgba(120,120,128,0.28)]",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none block h-[18px] w-[18px] rounded-full bg-white shadow-[0_2px_5px_rgba(17,24,39,0.20),0_0.5px_1px_rgba(17,24,39,0.12),inset_0_0.5px_0_rgba(255,255,255,0.95)] transition-[transform,width] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] group-active:w-[22px]",
          checked ? "translate-x-[16px] group-active:translate-x-[12px]" : "translate-x-0",
        )}
      />
    </button>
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
    <div className="grid justify-items-center gap-2 rounded-[12px] border border-dashed border-[rgba(17,24,39,0.14)] bg-[var(--surface)] px-5 py-9 text-center shadow-[0_1px_2px_rgba(17,24,39,0.03)]">
      <p className="text-sm font-medium text-[var(--ink)]">{title}</p>
      <p className="max-w-xs text-xs leading-5 text-[var(--muted)]">{description}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function BrandMark() {
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-[var(--ink)] text-white shadow-[0_1px_3px_rgba(17,24,39,0.22),inset_0_1px_0_rgba(255,255,255,0.16)]">
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="3" y="3.5" width="10" height="2.2" rx="1" fill="currentColor" />
        <rect x="6.9" y="5.2" width="2.2" height="7.3" rx="1" fill="currentColor" />
        <circle cx="11.6" cy="11.1" r="1.6" fill="#e85f35" />
      </svg>
    </span>
  );
}

export function formatRelativeTime(iso?: string): string {
  if (!iso) return t("ui.time.never");
  const diffSec = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 10) return t("ui.time.justNow");
  const rtf = new Intl.RelativeTimeFormat(getIntlLocale(), { numeric: "always", style: "short" });
  if (diffSec < 60) return rtf.format(-diffSec, "second");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return rtf.format(-diffMin, "minute");
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return rtf.format(-diffHour, "hour");
  return new Date(iso).toLocaleString(getIntlLocale());
}
