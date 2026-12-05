import * as React from "react";

import { cn } from "#lib/utils.ts";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "min-h-10 w-full min-w-0 rounded-[var(--radius-sm)] border border-[rgba(17,24,39,0.12)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--ink)] shadow-[0_1px_1.5px_rgba(17,24,39,0.025)] outline-none transition-[border-color,box-shadow,background-color] duration-150 ease-[var(--ease-standard)] selection:bg-[var(--ink)] selection:text-[var(--paper)] hover:border-[rgba(17,24,39,0.22)] file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-[var(--ink)] placeholder:text-[var(--muted)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-[var(--surface-2)] disabled:text-[var(--muted)] disabled:opacity-70 md:text-sm",
        "focus-visible:border-[rgba(17,24,39,0.42)] focus-visible:ring-[3px] focus-visible:ring-[rgba(17,24,39,0.08)]",
        "aria-invalid:border-[var(--danger)] aria-invalid:ring-[3px] aria-invalid:ring-[color-mix(in_srgb,var(--danger)_18%,transparent)]",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
