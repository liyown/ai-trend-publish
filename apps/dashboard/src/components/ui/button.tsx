import type React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "#lib/utils.ts";

export const buttonVariants = cva(
  "inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-sm)] px-3 text-sm font-medium transition-[background-color,border-color,color,transform,box-shadow] duration-[var(--duration-fast)] ease-[var(--ease-out)] active:scale-[0.975] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(17,24,39,0.12)] focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        default:
          "border border-[rgba(17,24,39,0.11)] bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.04),inset_0_1px_0_rgba(255,255,255,0.85)] hover:border-[rgba(17,24,39,0.18)] hover:bg-[var(--surface-2)]",
        destructive:
          "bg-[var(--danger)] text-white shadow-[0_1px_2px_rgba(197,48,48,0.22),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-[var(--danger-strong)] focus-visible:ring-[color-mix(in_srgb,var(--danger)_24%,transparent)]",
        outline:
          "border border-[rgba(17,24,39,0.11)] bg-transparent text-[var(--ink)] hover:border-[rgba(17,24,39,0.18)] hover:bg-[var(--overlay)]",
        primary:
          "bg-[var(--ink)] text-white shadow-[0_1px_2px_rgba(17,24,39,0.20),inset_0_1px_0_rgba(255,255,255,0.14)] hover:bg-[var(--ink-2)]",
        secondary:
          "border border-[rgba(17,24,39,0.11)] bg-[var(--surface)] text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.04),inset_0_1px_0_rgba(255,255,255,0.85)] hover:border-[rgba(17,24,39,0.18)] hover:bg-[var(--surface-2)]",
        ghost: "text-[var(--muted-strong)] hover:bg-[var(--overlay)] hover:text-[var(--ink)]",
        danger:
          "bg-[var(--danger)] text-white shadow-[0_1px_2px_rgba(197,48,48,0.22),inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-[var(--danger-strong)]",
        accent:
          "bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_1px_2px_rgba(232,95,53,0.28),inset_0_1px_0_rgba(255,255,255,0.22)] hover:bg-[var(--accent-strong)] focus-visible:ring-[rgba(232,95,53,0.28)]",
        link: "text-[var(--ink)] underline-offset-4 hover:underline",
      },
      size: {
        sm: "min-h-8 px-2.5 text-xs",
        md: "min-h-9 px-3 text-sm",
        lg: "min-h-10 px-4 text-sm",
        icon: "size-9 min-h-0 px-0",
      },
    },
    defaultVariants: {
      variant: "secondary",
      size: "md",
    },
  },
);

export function Button({
  className,
  variant,
  size,
  loading,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & { loading?: boolean }) {
  return (
    <button
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={loading || props.disabled}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  loading,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "size" | "children"> & {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <Button
      size="icon"
      aria-label={label}
      title={label}
      disabled={loading || props.disabled}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden /> : children}
    </Button>
  );
}
