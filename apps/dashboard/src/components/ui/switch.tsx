import { useId } from "react";
import { cn } from "#lib/utils.ts";

export interface SwitchProps {
  id?: string;
  checked: boolean;
  onCheckedChange(checked: boolean): void;
  disabled?: boolean;
  size?: "sm" | "md";
  ariaLabel?: string;
  className?: string;
}

/**
 * Apple-style sliding toggle switch with authentic iOS/macOS press-stretch thumb
 * physics and TrendPublish primary brand accent (`--accent`).
 */
export function Switch({
  id,
  checked,
  onCheckedChange,
  disabled,
  size = "md",
  ariaLabel,
  className,
}: SwitchProps) {
  const isSmall = size === "sm";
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
        "group relative inline-flex shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-[background-color,box-shadow] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(232,95,53,0.24)] focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-45",
        isSmall ? "h-[18px] w-[32px]" : "h-[22px] w-[38px]",
        checked
          ? "bg-[var(--accent)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.08),inset_0_1px_1.5px_rgba(0,0,0,0.08)] hover:bg-[color-mix(in_srgb,var(--accent)_93%,#000)]"
          : "bg-[rgba(120,120,128,0.22)] shadow-[inset_0_0_0_0.5px_rgba(0,0,0,0.06),inset_0_1px_1.5px_rgba(0,0,0,0.06)] hover:bg-[rgba(120,120,128,0.28)]",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none block rounded-full bg-white shadow-[0_2px_5px_rgba(17,24,39,0.20),0_0.5px_1px_rgba(17,24,39,0.12),inset_0_0.5px_0_rgba(255,255,255,0.95)] transition-[transform,width] duration-[220ms] ease-[cubic-bezier(0.32,0.72,0,1)]",
          isSmall
            ? cn(
                "h-[14px] w-[14px] group-active:w-[17px]",
                checked ? "translate-x-[14px] group-active:translate-x-[11px]" : "translate-x-0",
              )
            : cn(
                "h-[18px] w-[18px] group-active:w-[22px]",
                checked ? "translate-x-[16px] group-active:translate-x-[12px]" : "translate-x-0",
              ),
        )}
      />
    </button>
  );
}

export function SwitchLabel({
  checked,
  onCheckedChange,
  disabled,
  size = "md",
  label,
  className,
}: {
  checked: boolean;
  onCheckedChange(checked: boolean): void;
  disabled?: boolean;
  size?: "sm" | "md";
  label: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("inline-flex items-center gap-2.5", className)}>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={disabled}
        size={size}
        ariaLabel={label}
      />
      <label
        htmlFor={id}
        className={cn(
          "cursor-pointer select-none text-sm text-[var(--ink)]",
          disabled && "cursor-not-allowed opacity-50",
        )}
      >
        {label}
      </label>
    </div>
  );
}
